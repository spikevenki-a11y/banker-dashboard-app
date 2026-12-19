import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { ALL_BRANCHES, deny, isBranchId, lockDayEndBalances, resolveScope, type Scope } from "@/lib/porting/branch-scope"
import { parseAmountInput, sub, sum, toPaise, toRupees, toSql, ZERO_PAISE, type Paise } from "@/lib/money"
import {
  financialYearLabel,
  financialYearStartDate,
  isValidFinancialYear,
  openingBalanceDate,
} from "@/lib/financial-year"

// Settings → Porting Utilities → Update Openings
//
// Opening balances are stored in day_end_balances, one row per
// (branch_id, accountcode, business_date), using the same sign convention as
// chart_of_accounts.accountbalance and seal_day_end():
//     closing_balance = debit − credit   (positive = Dr, negative = Cr)
//
// The user picks a financial year; the balances are stored against the closing date of
// the previous financial year:
//     Opening Balance Date = Financial Year Start Date − 1 day   (FY 2024–2025 → 2024-03-31)
// The server derives that date itself from the year, so a raw date (e.g. the FY start
// 2024-04-01) can never be written.
//
// Branch scope (enforced here, not only in the UI) comes from lib/porting/branch-scope:
//   admin       → "ALL" (every branch) or any single branch
//   other roles → only their own session branch; any other branch is refused with 403
//
// GET  ?branch=ALL|<branchId>&fy=2024
//        → every GL account in the branch scope, each tagged with its branch, with the
//          balance already stored for the opening date (if any), split into Dr / Cr.
// POST { branch: "ALL"|<branchId>, financialYear: 2024,
//        entries: [{ branchId, accountCode, debit, credit }] }
//        → upserts one row per (branch, GL account) for the opening date inside a single
//          transaction. Rows for other dates, accounts and branches are untouched.
//
// Each branch keeps its own books, so Debit must equal Credit within every branch.
//
// Group heads (accounts that are the parent of another account in the same branch) carry
// no balance of their own; vouchers post to the accounts under them. They are always
// stored as 0 so a group total is never counted twice alongside its children.

const TYPE_LABELS: Record<number, string> = {
  1: "Liabilities",
  2: "Assets",
  3: "Income",
  4: "Expenses",
  5: "Profit & Loss",
}

// Financial year start year from a query string or JSON value ("2024" or 2024).
function parseFinancialYear(value: unknown): number | null {
  const n = typeof value === "string" && /^\d{4}$/.test(value.trim()) ? Number(value.trim()) : value
  return isValidFinancialYear(n) ? n : null
}

function fyDates(startYear: number) {
  return {
    financialYear: startYear,
    financialYearLabel: financialYearLabel(startYear),
    financialYearStartDate: financialYearStartDate(startYear),
    openingBalanceDate: openingBalanceDate(startYear),
  }
}

type AccountRow = {
  branch_id: string
  branch_name: string | null
  accountcode: string
  accountname: string
  accounttypecode: number
  is_group: boolean
}

// GL accounts in scope, from each branch's chart of accounts (the table voucher postings
// and the day-end seal work against).
async function loadAccounts(client: { query: typeof pool.query }, scope: Scope): Promise<AccountRow[]> {
  const { rows } = await client.query(
    `SELECT c.branch_id, b.branch_name, c.accountcode, c.accountname, c.accounttypecode,
            EXISTS (
              SELECT 1 FROM chart_of_accounts ch
              WHERE ch.branch_id = c.branch_id
                AND ch.parentaccountcode = c.accountcode
                AND ch.accountcode <> c.accountcode
            ) AS is_group
     FROM chart_of_accounts c
     LEFT JOIN branchparameters b ON b.branch_id::bigint = c.branch_id
     WHERE ($1::bigint IS NULL OR c.branch_id = $1::bigint)
     ORDER BY c.branch_id ASC, c.accountcode ASC`,
    [scope.all ? null : scope.branchId]
  )
  return rows
}

const keyOf = (branchId: string | number, accountCode: string | number) => `${branchId}:${accountCode}`

// ── GET ──────────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return deny(401, "Unauthorized")

  const scope = resolveScope(session, req.nextUrl.searchParams.get("branch"))
  if (scope instanceof NextResponse) return scope

  const fyParam = req.nextUrl.searchParams.get("fy")
  const fy = fyParam ? parseFinancialYear(fyParam) : null
  if (fyParam && fy === null) return deny(400, "Invalid financial year")
  const date = fy === null ? null : openingBalanceDate(fy)
  console.log("Update Openings GET fy:", fy, "opening date:", date, "scope:", scope, "user branch:", session.branch)

  try {
    const accounts = await loadAccounts(pool, scope)

    const existing = new Map<string, Paise>()
    if (date) {
      const { rows } = await pool.query(
        `SELECT branch_id, accountcode, SUM(closing_balance) AS closing_balance
         FROM day_end_balances
         WHERE ($1::bigint IS NULL OR branch_id = $1::bigint)
           AND business_date = $2::date
         GROUP BY branch_id, accountcode`,
        [scope.all ? null : scope.branchId, date]
      )
      for (const r of rows) existing.set(keyOf(r.branch_id, r.accountcode), toPaise(r.closing_balance))
    }

    let existingCount = 0
    const list = accounts.map((a) => {
      const bal = existing.get(keyOf(a.branch_id, a.accountcode))
      if (bal !== undefined) existingCount++
      return {
        branchId: String(a.branch_id),
        branchName: a.branch_name || `Branch ${a.branch_id}`,
        accountCode: Number(a.accountcode),
        accountName: a.accountname,
        accountTypeCode: a.accounttypecode,
        accountTypeLabel: TYPE_LABELS[a.accounttypecode] || `Type ${a.accounttypecode}`,
        isGroup: a.is_group,
        hasExisting: bal !== undefined,
        debit: bal !== undefined && bal > 0 ? toRupees(bal) : 0,
        credit: bal !== undefined && bal < 0 ? toRupees(-bal as Paise) : 0,
      }
    })

    return NextResponse.json({
      success: true,
      branch: scope.all ? ALL_BRANCHES : scope.branchId,
      ...(fy === null ? {} : fyDates(fy)),
      existingCount,
      accounts: list,
    })
  } catch (error) {
    console.error("Update Openings GET error:", error)
    return deny(500, "Failed to load GL accounts")
  }
}

// ── POST ─────────────────────────────────────────────────────────────────────

type EntryInput = { branchId?: unknown; accountCode?: unknown; debit?: unknown; credit?: unknown }

// Blank / missing means 0. Anything else must be a non-negative amount with at most
// 2 decimals.
function parseSide(value: unknown): Paise | null {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return ZERO_PAISE
  }
  const p = parseAmountInput(value)
  if (p === null || p < 0) return null
  return p
}

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return deny(401, "Unauthorized")

  let body: { branch?: unknown; financialYear?: unknown; entries?: unknown }
  try {
    body = await req.json()
  } catch {
    return deny(400, "Invalid request body")
  }

  const scope = resolveScope(session, body.branch)
  if (scope instanceof NextResponse) return scope

  if (body.financialYear === undefined || body.financialYear === null || body.financialYear === "") {
    return deny(400, "Financial Year is required")
  }
  const fy = parseFinancialYear(body.financialYear)
  if (fy === null) return deny(400, "Invalid Financial Year")
  // Every row is written against the previous FY's closing date, never the FY start.
  const date = openingBalanceDate(fy)

  const { entries } = body
  if (!Array.isArray(entries)) return deny(400, "entries must be a list")

  // ── Validate every entry ────────────────────────────────────────────────
  const entered = new Map<string, { debit: Paise; credit: Paise }>()
  const errors: string[] = []
  for (const raw of entries as EntryInput[]) {
    const code = raw?.accountCode
    if (!isBranchId(code)) {
      errors.push(`Invalid account code: ${String(code)}`)
      continue
    }
    // In single-branch scope the branch comes from the scope; an entry naming another
    // branch is refused rather than silently re-pointed.
    const entryBranch = raw.branchId === undefined || raw.branchId === null || raw.branchId === ""
      ? (scope.all ? null : scope.branchId)
      : isBranchId(raw.branchId) ? String(BigInt(String(raw.branchId))) : null
    if (entryBranch === null) {
      errors.push(`Account ${code}: a valid branch is required`)
      continue
    }
    if (!scope.all && entryBranch !== scope.branchId) {
      return deny(403, "Entries for other branches are not allowed")
    }
    const key = keyOf(entryBranch, String(BigInt(String(code))))
    if (entered.has(key)) {
      errors.push(`Account ${code} (branch ${entryBranch}) appears more than once`)
      continue
    }
    const debit = parseSide(raw.debit)
    const credit = parseSide(raw.credit)
    if (debit === null || credit === null) {
      errors.push(`Account ${code} (branch ${entryBranch}): amounts must be zero or positive, with at most 2 decimals`)
      continue
    }
    if (debit > 0 && credit > 0) {
      errors.push(`Account ${code} (branch ${entryBranch}): enter either a Debit or a Credit amount, not both`)
      continue
    }
    entered.set(key, { debit, credit })
  }
  if (errors.length > 0) {
    return NextResponse.json({ error: errors[0], errors }, { status: 400 })
  }

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    const accounts = await loadAccounts(client, scope)
    if (accounts.length === 0) {
      await client.query("ROLLBACK")
      return deny(400, "No GL accounts found for the selected branch")
    }
    const branchIds = [...new Set(accounts.map((a) => String(a.branch_id)))]

    // Same per-branch lock as every other porting write to day_end_balances
    await lockDayEndBalances(client, branchIds)

    const known = new Map(accounts.map((a) => [keyOf(a.branch_id, a.accountcode), a]))
    for (const [key, v] of entered) {
      const acc = known.get(key)
      const [b, code] = key.split(":")
      if (!acc) {
        errors.push(`Account ${code} is not in the chart of accounts of branch ${b}`)
      } else if (acc.is_group && (v.debit > 0 || v.credit > 0)) {
        errors.push(`${acc.accountname} (${code}, branch ${b}) is a group account; enter balances on the accounts under it`)
      }
    }
    if (errors.length > 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: errors[0], errors }, { status: 400 })
    }

    // Every GL account in scope gets a row for the date; accounts left out are 0.
    const rowBranches: string[] = []
    const codes: string[] = []
    const balances: string[] = []
    const perBranch = new Map<string, { name: string; debits: Paise[]; credits: Paise[] }>()
    for (const acc of accounts) {
      const b = String(acc.branch_id)
      const v = entered.get(keyOf(b, acc.accountcode)) ?? { debit: ZERO_PAISE, credit: ZERO_PAISE }
      rowBranches.push(b)
      codes.push(String(acc.accountcode))
      balances.push(toSql(sub(v.debit, v.credit)))
      const t = perBranch.get(b) ?? { name: acc.branch_name || `Branch ${b}`, debits: [], credits: [] }
      t.debits.push(v.debit)
      t.credits.push(v.credit)
      perBranch.set(b, t)
    }

    const branchTotals = [...perBranch].map(([b, t]) => {
      const debit = sum(t.debits)
      const credit = sum(t.credits)
      return { branchId: b, branchName: t.name, debit, credit, difference: sub(debit, credit) }
    })
    const unbalanced = branchTotals.filter((t) => t.difference !== 0)
    if (unbalanced.length > 0) {
      await client.query("ROLLBACK")
      const first = unbalanced[0]
      return NextResponse.json(
        {
          error:
            `Total Debit (${toSql(first.debit)}) does not equal Total Credit (${toSql(first.credit)}) ` +
            `for ${first.branchName}. Difference: ${toSql(first.difference)}`,
          unbalancedBranches: unbalanced.map((t) => ({
            branchId: t.branchId,
            branchName: t.branchName,
            totalDebit: toRupees(t.debit),
            totalCredit: toRupees(t.credit),
            difference: toRupees(t.difference),
          })),
        },
        { status: 400 }
      )
    }

    // 1. UPDATE rows that already exist for (branch, account, opening date).
    const updated = await client.query(
      `UPDATE day_end_balances d
          SET closing_balance = u.bal
         FROM unnest($2::bigint[], $3::bigint[], $4::numeric[]) AS u(branch_id, code, bal)
        WHERE d.branch_id     = u.branch_id
          AND d.accountcode   = u.code
          AND d.business_date = $1::date
        RETURNING d.branch_id, d.accountcode`,
      [date, rowBranches, codes, balances]
    )

    // 2. INSERT rows for (branch, account) pairs with no record for the opening date.
    const inserted = await client.query(
      `INSERT INTO day_end_balances (branch_id, accountcode, business_date, closing_balance)
       SELECT u.branch_id, u.code, $1::date, u.bal
         FROM unnest($2::bigint[], $3::bigint[], $4::numeric[]) AS u(branch_id, code, bal)
        WHERE NOT EXISTS (
          SELECT 1 FROM day_end_balances d
           WHERE d.branch_id     = u.branch_id
             AND d.accountcode   = u.code
             AND d.business_date = $1::date
        )
       RETURNING branch_id, accountcode`,
      [date, rowBranches, codes, balances]
    )

    await client.query("COMMIT")

    const updatedCount = new Set(updated.rows.map((r) => keyOf(r.branch_id, r.accountcode))).size
    const totalDebit = sum(branchTotals.map((t) => t.debit))
    const totalCredit = sum(branchTotals.map((t) => t.credit))
    return NextResponse.json({
      success: true,
      branch: scope.all ? ALL_BRANCHES : scope.branchId,
      branchesProcessed: branchIds.length,
      ...fyDates(fy),
      accountsProcessed: codes.length,
      updated: updatedCount,
      inserted: inserted.rowCount ?? 0,
      totalDebit: toRupees(totalDebit),
      totalCredit: toRupees(totalCredit),
    })
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Update Openings POST error:", error)
    return deny(500, "Failed to update opening balances. No changes were saved.")
  } finally {
    client.release()
  }
}
