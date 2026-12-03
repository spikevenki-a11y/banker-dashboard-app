import "server-only"
import { createHash } from "crypto"
import type { PoolClient } from "pg"
import { calculateSavingsInterest, type SavingsInterestPeriod } from "@/lib/savings-interest"
import { normaliseFrequency, type SavingsInterestFrequency } from "@/lib/savings-interest-periods"
import { openGlVoucher, insertGlLine } from "@/lib/gl-voucher"
import { add, sum, toPaise, toRupees, toSql, type Paise } from "@/lib/money"

// Savings → Interest Calculation: account-by-account interest for one branch and period,
// and posting of the reviewed result.
//
// Calculation — the per-account formula is the existing engine in lib/savings-interest
// (the one Close Account uses), with the same inputs:
//   • rate      the account's own rate, else the scheme's (COALESCE(NULLIF(sa.interest_rate,0), ss.interest_rate))
//   • method, rounding, minimum balance for interest, minimum interest payable — from the scheme
//   • balances  end-of-day balances rebuilt from the current balance and the account's
//               COMPLETED savings transactions (pending / rejected never count)
//   • start     the later of the period start, the opening date, and the day after
//               interest was last credited (last_interest_calculated_date, or the value
//               date of the latest COMPLETED INTEREST transaction)
// Only schemes whose interest_frequency matches the chosen period are included.
// Accounts are excluded, with the reason, when they are not ACTIVE, were opened after
// the period, already have interest up to the period end, already have interest saved
// for an overlapping period, have savings transactions awaiting verification, or the
// engine produced no payable interest. Calculating never writes.
//
// Posting (Save) — inside one database transaction, under a per-branch lock and with
// the accounts locked, the calculation is redone and must match the fingerprint the
// user reviewed. Then, using the existing voucher conventions (lib/gl-voucher, the
// same PENDING maker → checker flow as every savings transaction):
//   • one PENDING TRANSFER voucher (new batch + voucher number)
//   • Dr each scheme's Interest Paid GL (savings_schemes.interest_paid_gl_account) with
//     the interest of its accounts — one line per GL, ref 0
//   • Cr each scheme's Savings GL, one line per account (ref_account_id = account number)
//   • one PENDING 'INTEREST' savings transaction per account; value_date = period end
//     (the date interest is credited up to), running_balance = balance + interest
//   • the run and its account-wise lines, linked to the voucher and transactions
// Total debit must equal total credit or the whole transaction is rolled back.
// Savings balances and GL balances are then updated by FAS → Verify Vouchers on
// approval (a different user), exactly as for deposits and withdrawals.

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> }

export type CalcParams = {
  branchId: string
  frequency: SavingsInterestFrequency
  periodFrom: string
  periodTo: string
  schemeId: number | null
}

export type CalcRow = {
  accountNumber: string
  membershipNo: string | null
  memberName: string
  schemeId: number
  schemeName: string
  interestCode: string | null
  method: string
  rate: number
  rounding: string
  minBalanceForInterest: number
  minInterestPayable: number
  fromDate: string | null
  toDate: string | null
  days: number
  eligibleBalance: number
  rawInterest: number
  interest: number
  /** CALCULATED / EXCLUDED from a calculation; saved lines may also be POSTED or CANCELLED */
  status: "CALCULATED" | "EXCLUDED" | "POSTED" | "CANCELLED"
  reason: string | null
  months: SavingsInterestPeriod[]
}

export type SchemeInfo = { schemeId: number; schemeName: string; frequency: string }

/** What Save will post: Interest Paid GL debits vs savings credits */
export type PostingPreview = {
  accounts: number
  debitLines: { glCode: string; glName: string; schemes: string[]; accounts: number; amount: number }[]
  creditLines: { glCode: string; glName: string; schemes: string[]; accounts: number; amount: number }[]
  totalDebit: number
  totalCredit: number
  balanced: boolean
  /** Configuration problems that block posting (e.g. Interest Paid GL not configured) */
  configErrors: string[]
}

export type CalcResult = {
  params: CalcParams
  schemesIncluded: SchemeInfo[]
  schemesOtherFrequency: SchemeInfo[]
  rows: CalcRow[]
  summary: { processed: number; calculated: number; excluded: number; totalInterest: number }
  posting: PostingPreview
  fingerprint: string
}

export class InterestCalcError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const addDays = (ymd: string, n: number) => {
  const t = Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) + n * 86_400_000
  return new Date(t).toISOString().slice(0, 10)
}
const maxDate = (...ds: (string | null)[]) => ds.filter((d): d is string => !!d).sort().pop()!
const rupees = (n: number) => `₹${n.toFixed(2)}`

// A configured GL code: digits only (the schemes table stores unset codes as NULL, '' or the text 'null')
const glCode = (v: unknown) => {
  const s = String(v ?? "").trim()
  return /^\d+$/.test(s) ? s : null
}

type SchemeGl = {
  paidGl: string | null
  paidGlName: string | null
  paidGlRaw: string
  savingsGl: string | null
  savingsGlName: string | null
}

/** Schemes in the branch, split by whether their interest frequency matches, with their GL setup. */
async function loadSchemes(client: Queryable, p: CalcParams) {
  const { rows } = await client.query(
    `SELECT ss.scheme_id, ss.scheme_name, ss.interest_frequency,
            ss.interest_paid_gl_account, pa.accountname AS paid_gl_name,
            ss.savings_gl_account, sg.accountname AS savings_gl_name
       FROM savings_schemes ss
       LEFT JOIN chart_of_accounts pa
         ON pa.branch_id = ss.branch_id AND pa.accountcode::text = TRIM(ss.interest_paid_gl_account::text)
       LEFT JOIN chart_of_accounts sg
         ON sg.branch_id = ss.branch_id AND sg.accountcode::text = TRIM(ss.savings_gl_account::text)
      WHERE ss.branch_id = $1
      ORDER BY ss.scheme_id`,
    [p.branchId]
  )
  const gl = new Map<number, SchemeGl>()
  const all: SchemeInfo[] = rows.map((r) => {
    gl.set(Number(r.scheme_id), {
      paidGl: glCode(r.interest_paid_gl_account),
      paidGlName: r.paid_gl_name ?? null,
      paidGlRaw: String(r.interest_paid_gl_account ?? ""),
      savingsGl: glCode(r.savings_gl_account),
      savingsGlName: r.savings_gl_name ?? null,
    })
    return { schemeId: Number(r.scheme_id), schemeName: r.scheme_name, frequency: String(r.interest_frequency ?? "") }
  })
  const wanted = all.filter((s) => p.schemeId === null || s.schemeId === p.schemeId)
  if (p.schemeId !== null && wanted.length === 0) throw new InterestCalcError("Scheme not found in your branch")
  return {
    included: wanted.filter((s) => normaliseFrequency(s.frequency) === p.frequency),
    otherFrequency: wanted.filter((s) => normaliseFrequency(s.frequency) !== p.frequency),
    gl,
  }
}

type RawAccount = {
  account_number: string
  membership_no: string | null
  member_name: string
  scheme_id: number
  scheme_name: string
  interest_code: string | null
  account_status: string
  opening_date: string | null
  last_interest_date: string | null
  available_balance: string
  rate: string
  interest_calculation_method: string | null
  interest_rounding: string | null
  min_balance_for_interest: string
  min_interest_payable: string
  pending_txns: number
}

async function calculate(client: Queryable, p: CalcParams, opts: { lockAccounts: boolean }) {
  const { included, otherFrequency, gl } = await loadSchemes(client, p)
  const schemeIds = included.map((s) => s.schemeId)

  // FOR UPDATE (posting only): balances cannot change between calculating and posting
  const accounts: RawAccount[] = schemeIds.length
    ? (
        await client.query(
          `SELECT sa.account_number,
                  sa.membership_no::text                     AS membership_no,
                  COALESCE(cu.full_name, '')                 AS member_name,
                  sa.scheme_id,
                  ss.scheme_name,
                  ss.interest_code,
                  sa.account_status,
                  to_char(sa.opening_date, 'YYYY-MM-DD')     AS opening_date,
                  to_char(GREATEST(sa.last_interest_calculated_date,
                                   (SELECT MAX(COALESCE(t.value_date, t.transaction_date)) FROM savings_transactions t
                                     WHERE t.account_number = sa.account_number AND t.branch_id = sa.branch_id
                                       AND t.transaction_type = 'INTEREST' AND t.status = 'COMPLETED')),
                          'YYYY-MM-DD')                      AS last_interest_date,
                  sa.available_balance,
                  COALESCE(NULLIF(sa.interest_rate, 0), ss.interest_rate, 0) AS rate,
                  ss.interest_calculation_method,
                  ss.interest_rounding,
                  COALESCE(ss.minimum_balance_for_interest, 0) AS min_balance_for_interest,
                  COALESCE(ss.minimum_interest_payable, 0)     AS min_interest_payable,
                  (SELECT COUNT(*)::int FROM savings_transactions t
                    WHERE t.account_number = sa.account_number AND t.branch_id = sa.branch_id
                      AND t.status = 'PENDING')              AS pending_txns
             FROM savings_accounts sa
             JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
             LEFT JOIN memberships mm ON mm.branch_id = sa.branch_id AND mm.membership_no::text = sa.membership_no::text
             LEFT JOIN customers cu ON cu.customer_code = mm.customer_code
            WHERE sa.branch_id = $1
              AND sa.scheme_id = ANY($2::int[])
            ORDER BY sa.scheme_id, sa.account_number
            ${opts.lockAccounts ? "FOR UPDATE OF sa" : ""}`,
          [p.branchId, schemeIds]
        )
      ).rows
    : []

  const accountNumbers = accounts.map((a) => String(a.account_number))

  // Live (calculated or posted) interest overlapping this period — never calculated twice
  type Saved = { runId: number; from: string; to: string; status: string; voucherNo: number | null; voucherStatus: string | null }
  const savedByAccount = new Map<string, Saved>()
  const netByAccount = new Map<string, Map<string, number>>()
  if (accountNumbers.length) {
    const saved = await client.query(
      `SELECT l.account_number, l.run_id, l.status,
              to_char(l.from_date, 'YYYY-MM-DD') AS from_date, to_char(l.to_date, 'YYYY-MM-DD') AS to_date,
              r.voucher_no, gb.status AS voucher_status
         FROM savings_interest_calc_lines l
         JOIN savings_interest_calc_runs r ON r.run_id = l.run_id
         LEFT JOIN gl_batches gb ON gb.branch_id = r.branch_id AND gb.batch_id = r.gl_batch_id
        WHERE l.branch_id = $1
          AND l.account_number = ANY($2::text[])
          AND l.status IN ('CALCULATED', 'POSTED')
          AND l.from_date <= $4::date AND l.to_date >= $3::date`,
      [p.branchId, accountNumbers, p.periodFrom, p.periodTo]
    )
    const moves = await client.query(
      `SELECT account_number, to_char(transaction_date, 'YYYY-MM-DD') AS d,
              SUM(COALESCE(credit_amount, 0) - COALESCE(debit_amount, 0)) AS net
         FROM savings_transactions
        WHERE branch_id = $1
          AND account_number = ANY($2::text[])
          AND status = 'COMPLETED'
          AND transaction_date >= $3::date
        GROUP BY 1, 2`,
      [p.branchId, accountNumbers, p.periodFrom]
    )
    for (const r of saved.rows) {
      savedByAccount.set(String(r.account_number), {
        runId: Number(r.run_id),
        from: r.from_date,
        to: r.to_date,
        status: r.status,
        voucherNo: r.voucher_no === null ? null : Number(r.voucher_no),
        voucherStatus: r.voucher_status ?? null,
      })
    }
    for (const r of moves.rows) {
      const acc = String(r.account_number)
      if (!netByAccount.has(acc)) netByAccount.set(acc, new Map())
      netByAccount.get(acc)!.set(r.d, Number(r.net) || 0)
    }
  }

  const balances = new Map<string, Paise>()
  const rows: CalcRow[] = accounts.map((a) => {
    const accountNumber = String(a.account_number)
    balances.set(accountNumber, toPaise(a.available_balance))
    const base: CalcRow = {
      accountNumber,
      membershipNo: a.membership_no ?? null,
      memberName: a.member_name || "",
      schemeId: Number(a.scheme_id),
      schemeName: a.scheme_name,
      interestCode: a.interest_code ?? null,
      method: String(a.interest_calculation_method || "DAILY_BALANCE").toUpperCase(),
      rate: Number(a.rate) || 0,
      rounding: String(a.interest_rounding || "ROUND").toUpperCase(),
      minBalanceForInterest: Number(a.min_balance_for_interest) || 0,
      minInterestPayable: Number(a.min_interest_payable) || 0,
      fromDate: null,
      toDate: null,
      days: 0,
      eligibleBalance: 0,
      rawInterest: 0,
      interest: 0,
      status: "EXCLUDED",
      reason: null,
      months: [],
    }
    const excluded = (reason: string): CalcRow => ({ ...base, reason })

    const status = String(a.account_status || "").trim()
    if (status.toUpperCase() !== "ACTIVE") return excluded(`Account status is ${status || "not set"}`)
    if (a.opening_date && a.opening_date > p.periodTo) return excluded(`Opened after the period (${a.opening_date})`)

    const fromDate = maxDate(p.periodFrom, a.opening_date, a.last_interest_date ? addDays(a.last_interest_date, 1) : null)
    if (fromDate > p.periodTo) return excluded(`Interest already credited up to ${a.last_interest_date}`)

    const saved = savedByAccount.get(accountNumber)
    if (saved) {
      const v =
        saved.voucherNo === null
          ? "not posted"
          : saved.voucherStatus === "REJECTED"
            ? `voucher ${saved.voucherNo} rejected — cancel run #${saved.runId} to post again`
            : saved.voucherStatus === "PENDING"
              ? `voucher ${saved.voucherNo} awaiting verification`
              : `voucher ${saved.voucherNo}`
      return excluded(`Interest already posted in run #${saved.runId} (${saved.from} to ${saved.to}, ${v})`)
    }

    // Verification sets the balance from each transaction's running balance, so a credit
    // posted alongside unverified transactions could overwrite (or be overwritten by) them.
    if (Number(a.pending_txns) > 0) {
      return excluded(
        `${a.pending_txns} savings transaction(s) awaiting verification — verify or reject them, then calculate again`
      )
    }

    const r = calculateSavingsInterest({
      method: base.method,
      rate: base.rate,
      rounding: base.rounding,
      minBalanceForInterest: base.minBalanceForInterest,
      minInterestPayable: base.minInterestPayable,
      fromDate,
      toDate: p.periodTo,
      currentBalance: Number(a.available_balance) || 0,
      netByDate: netByAccount.get(accountNumber) ?? new Map(),
    })

    // Balance the interest was worked on, averaged over the days
    // (DAILY_BALANCE: Σ daily balances ÷ days; others: monthly basis weighted by days)
    const weighted =
      r.method === "DAILY_BALANCE"
        ? r.periods.reduce((s, m) => s + m.basis, 0)
        : r.periods.reduce((s, m) => s + m.basis * m.days, 0)
    const eligibleBalance = r.days > 0 ? round2(weighted / r.days) : 0

    const calc: CalcRow = {
      ...base,
      method: r.method,
      fromDate: r.fromDate,
      toDate: r.toDate,
      days: r.days,
      eligibleBalance,
      rawInterest: r.rawInterest,
      interest: r.interest,
      months: r.periods,
    }
    if (r.interest > 0) return { ...calc, status: "CALCULATED", reason: r.note }

    let reason = r.note
    if (!reason) {
      reason =
        r.rawInterest > 0
          ? `Calculated ${rupees(r.rawInterest)} rounds to ₹0 (${r.rounding})`
          : base.minBalanceForInterest > 0
            ? `No balance at or above the minimum ${rupees(base.minBalanceForInterest)} in the period`
            : "No interest-earning balance in the period"
    }
    return { ...calc, status: "EXCLUDED", reason }
  })

  const calculated = rows.filter((r) => r.status === "CALCULATED")
  const summary = {
    processed: rows.length,
    calculated: calculated.length,
    excluded: rows.length - calculated.length,
    totalInterest: toRupees(sum(calculated.map((r) => toPaise(r.interest)))),
  }
  const posting = buildPostingPreview(calculated, included, gl)

  const result: CalcResult = {
    params: p,
    schemesIncluded: included,
    schemesOtherFrequency: otherFrequency,
    rows,
    summary,
    posting,
    fingerprint: fingerprint(p, rows, posting),
  }
  return { result, gl, balances }
}

export async function calculateBranchInterest(client: Queryable, p: CalcParams): Promise<CalcResult> {
  return (await calculate(client, p, { lockAccounts: false })).result
}

function buildPostingPreview(calculated: CalcRow[], schemes: SchemeInfo[], gl: Map<number, SchemeGl>): PostingPreview {
  const names = new Map(schemes.map((s) => [s.schemeId, s.schemeName]))
  const configErrors: string[] = []
  const debit = new Map<string, { glName: string; schemes: Set<string>; accounts: number; amount: Paise }>()
  const credit = new Map<string, { glName: string; schemes: Set<string>; accounts: number; amount: Paise }>()

  for (const schemeId of new Set(calculated.map((r) => r.schemeId))) {
    const g = gl.get(schemeId)
    const name = names.get(schemeId) ?? String(schemeId)
    if (!g?.paidGl) {
      configErrors.push(`Interest Paid Account is not configured for scheme "${name}" (${schemeId}). Set it in Scheme Maintenance.`)
    } else if (!g.paidGlName) {
      configErrors.push(`Interest Paid Account ${g.paidGl} of scheme "${name}" is not in this branch's chart of accounts.`)
    }
    if (!g?.savingsGl) {
      configErrors.push(`Savings GL account is not configured for scheme "${name}" (${schemeId}).`)
    } else if (!g.savingsGlName) {
      configErrors.push(`Savings GL account ${g.savingsGl} of scheme "${name}" is not in this branch's chart of accounts.`)
    }
  }

  for (const r of calculated) {
    const g = gl.get(r.schemeId)
    const amt = toPaise(r.interest)
    const name = names.get(r.schemeId) ?? String(r.schemeId)
    if (g?.paidGl) {
      const d = debit.get(g.paidGl) ?? { glName: g.paidGlName ?? "", schemes: new Set(), accounts: 0, amount: toPaise(0) }
      d.schemes.add(name)
      d.accounts++
      d.amount = add(d.amount, amt)
      debit.set(g.paidGl, d)
    }
    if (g?.savingsGl) {
      const c = credit.get(g.savingsGl) ?? { glName: g.savingsGlName ?? "", schemes: new Set(), accounts: 0, amount: toPaise(0) }
      c.schemes.add(name)
      c.accounts++
      c.amount = add(c.amount, amt)
      credit.set(g.savingsGl, c)
    }
  }

  const toLines = (m: typeof debit) =>
    [...m.entries()].map(([glCode, v]) => ({
      glCode,
      glName: v.glName,
      schemes: [...v.schemes],
      accounts: v.accounts,
      amount: toRupees(v.amount),
    }))
  const totalDebit = sum([...debit.values()].map((v) => v.amount))
  const totalCredit = sum([...credit.values()].map((v) => v.amount))
  return {
    accounts: calculated.length,
    debitLines: toLines(debit),
    creditLines: toLines(credit),
    totalDebit: toRupees(totalDebit),
    totalCredit: toRupees(totalCredit),
    balanced: totalDebit === totalCredit && configErrors.length === 0,
    configErrors,
  }
}

function fingerprint(p: CalcParams, rows: CalcRow[], posting: PostingPreview): string {
  const h = createHash("sha256")
  h.update(JSON.stringify([p.branchId, p.frequency, p.periodFrom, p.periodTo, p.schemeId]))
  for (const r of rows) {
    h.update(`|${r.accountNumber}:${r.status}:${r.fromDate}:${r.toDate}:${r.rate}:${r.rawInterest}:${r.interest}:${r.reason ?? ""}`)
  }
  // The GL accounts shown in the preview are part of what the user approved
  h.update(JSON.stringify([posting.debitLines, posting.creditLines, posting.configErrors]))
  return h.digest("hex")
}

/** Serialises postings / cancellations of savings interest per branch. */
async function lockBranch(client: Queryable, branchId: string) {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('savings-interest-calc:' || $1::text))`, [branchId])
}

export type PostedRun = {
  runId: number
  batchId: number
  voucherNo: number
  accounts: number
  totalInterest: number
  totalDebit: number
  totalCredit: number
}

/**
 * Posts the reviewed calculation (see the header comment). Must be called inside a
 * transaction on `client`; any error must roll the whole transaction back.
 */
export async function postInterestRun(
  client: PoolClient,
  p: CalcParams,
  reviewedFingerprint: string,
  user: { userId: string; fullName: string; businessDate: string }
): Promise<PostedRun> {
  await lockBranch(client, p.branchId)
  const { result, gl, balances } = await calculate(client, p, { lockAccounts: true })

  // 1. Validate the calculated records against what was reviewed
  if (result.fingerprint !== reviewedFingerprint) {
    throw new InterestCalcError(
      "The calculation has changed since you reviewed it (transactions were verified, the scheme setup changed, or another user posted this period). Please calculate again and review before saving.",
      409
    )
  }
  const lines = result.rows.filter((r) => r.status === "CALCULATED")
  if (lines.length === 0) throw new InterestCalcError("There is no calculated interest to post for this period.")
  if (lines.some((r) => !(r.interest > 0) || !r.fromDate || !r.toDate)) {
    throw new InterestCalcError("Some calculated interest records are invalid. Please calculate again.")
  }

  // 2. Interest Paid Account (and Savings GL) configuration
  if (result.posting.configErrors.length > 0) throw new InterestCalcError(result.posting.configErrors.join(" "))

  // 3. Debit must equal credit before anything is written
  const totalCredit = sum(lines.map((r) => toPaise(r.interest)))
  const totalDebit = sum(result.posting.debitLines.map((d) => toPaise(d.amount)))
  if (totalDebit !== totalCredit || toPaise(result.summary.totalInterest) !== totalCredit) {
    throw new InterestCalcError("Interest totals do not balance (debit ≠ credit). Nothing was posted.", 500)
  }

  const period = `${p.periodFrom} to ${p.periodTo}`
  const narration = `Savings interest ${period}`

  // 4. Voucher: new batch + voucher number + PENDING header (existing convention)
  const { batchId, voucherNo } = await openGlVoucher(client, {
    branchId: p.branchId,
    businessDate: user.businessDate,
    voucherType: "TRANSFER",
    userId: user.userId,
  })

  // 5. Dr Interest Paid GL — one line per GL account
  for (const d of result.posting.debitLines) {
    await insertGlLine(client, {
      branchId: p.branchId,
      batchId,
      businessDate: user.businessDate,
      voucherNo,
      accountCode: d.glCode,
      refAccountId: "0",
      debit: d.amount,
      credit: 0,
      narration,
      userId: user.userId,
    })
  }

  // 6. Cr Savings GL per account + PENDING INTEREST savings transaction per account
  const perAccount = lines.map((r) => {
    const g = gl.get(r.schemeId)!
    const balance = balances.get(r.accountNumber) ?? toPaise(0)
    return {
      account_number: r.accountNumber,
      savings_gl: g.savingsGl,
      paid_gl: g.paidGl,
      interest: toSql(toPaise(r.interest)),
      running_balance: toSql(add(balance, toPaise(r.interest))),
      narration: `Interest ${period} - A/c ${r.accountNumber}`,
    }
  })
  const perAccountJson = JSON.stringify(perAccount)

  await client.query(
    `INSERT INTO gl_batch_lines (
       branch_id, batch_id, business_date, accountcode, ref_account_id,
       debit_amount, credit_amount, voucher_id, narration, created_by
     )
     SELECT $1, $2, $3::date, x.savings_gl::bigint, x.account_number::bigint,
            0, x.interest::numeric, $4, x.narration, $5
       FROM jsonb_to_recordset($6::jsonb) AS x(account_number text, savings_gl text, interest text, narration text)`,
    [p.branchId, batchId, user.businessDate, voucherNo, user.userId, perAccountJson]
  )

  const { rows: txns } = await client.query(
    `INSERT INTO savings_transactions (
       branch_id, account_number, transaction_date, value_date,
       transaction_type, voucher_type, debit_amount, credit_amount, running_balance,
       narration, voucher_no, gl_batch_id, status, created_by
     )
     SELECT $1, x.account_number, $2::date, $3::date,
            'INTEREST', 'TRANSFER', 0, x.interest::numeric, x.running_balance::numeric,
            x.narration, $4, $5, 'PENDING', $6
       FROM jsonb_to_recordset($7::jsonb) AS x(account_number text, interest text, running_balance text, narration text)
     RETURNING id, account_number`,
    [p.branchId, user.businessDate, p.periodTo, voucherNo, batchId, user.userId, perAccountJson]
  )
  const txnByAccount = new Map(txns.map((t) => [String(t.account_number), String(t.id)]))
  if (txnByAccount.size !== lines.length) throw new InterestCalcError("Could not create every interest transaction. Nothing was posted.", 500)

  // 7. The voucher as written must balance, and match the calculation
  const { rows: [chk] } = await client.query(
    `SELECT COALESCE(SUM(debit_amount), 0) AS dr, COALESCE(SUM(credit_amount), 0) AS cr, COUNT(*)::int AS n
       FROM gl_batch_lines WHERE branch_id = $1 AND batch_id = $2`,
    [p.branchId, batchId]
  )
  if (toPaise(chk.dr) !== totalCredit || toPaise(chk.cr) !== totalCredit || chk.n !== lines.length + result.posting.debitLines.length) {
    throw new InterestCalcError("The interest voucher does not balance. Nothing was posted.", 500)
  }

  // 8. Run + account-wise lines, linked to the voucher and the savings transactions
  const { rows: [run] } = await client.query(
    `INSERT INTO savings_interest_calc_runs
       (branch_id, interest_frequency, scheme_id, period_from, period_to, business_date, status,
        accounts_processed, accounts_calculated, accounts_excluded, total_interest, fingerprint,
        created_by, created_by_name, gl_batch_id, voucher_no, voucher_type, posted_by, posted_at,
        total_debit, total_credit)
     VALUES ($1, $2, $3, $4::date, $5::date, $6::date, 'POSTED', $7, $8, $9, $10, $11, $12, $13,
             $14, $15, 'TRANSFER', $12, now(), $10, $10)
     RETURNING run_id`,
    [
      p.branchId, p.frequency, p.schemeId, p.periodFrom, p.periodTo, user.businessDate,
      result.summary.processed, result.summary.calculated, result.summary.excluded,
      toSql(totalCredit), result.fingerprint, user.userId, user.fullName || null, batchId, voucherNo,
    ]
  )

  const lineRows = result.rows.map((r) => {
    const g = gl.get(r.schemeId)
    const posted = r.status === "CALCULATED"
    return {
      account_number: r.accountNumber,
      membership_no: r.membershipNo,
      scheme_id: r.schemeId,
      interest_code: r.interestCode,
      calculation_method: r.method,
      interest_rate: r.rate,
      interest_rounding: r.rounding,
      min_balance_for_interest: r.minBalanceForInterest,
      min_interest_payable: r.minInterestPayable,
      from_date: r.fromDate,
      to_date: r.toDate,
      days: r.days,
      eligible_balance: r.eligibleBalance,
      raw_interest: r.rawInterest,
      interest_amount: r.interest,
      month_breakup: r.months,
      status: posted ? "POSTED" : "EXCLUDED",
      reason: r.reason,
      posted_txn_id: posted ? txnByAccount.get(r.accountNumber) ?? null : null,
      savings_gl_account: posted ? g?.savingsGl ?? null : null,
      interest_paid_gl_account: posted ? g?.paidGl ?? null : null,
    }
  })

  await client.query(
    `INSERT INTO savings_interest_calc_lines
       (run_id, branch_id, account_number, membership_no, scheme_id, interest_code, calculation_method,
        interest_rate, interest_rounding, min_balance_for_interest, min_interest_payable,
        from_date, to_date, days, eligible_balance, raw_interest, interest_amount, month_breakup, status, reason,
        posted_txn_id, savings_gl_account, interest_paid_gl_account)
     SELECT $1, $2, x.account_number, NULLIF(x.membership_no, '')::bigint, x.scheme_id, x.interest_code,
            x.calculation_method, x.interest_rate, x.interest_rounding, x.min_balance_for_interest,
            x.min_interest_payable, x.from_date, x.to_date, x.days, x.eligible_balance, x.raw_interest,
            x.interest_amount, x.month_breakup, x.status, x.reason,
            x.posted_txn_id, x.savings_gl_account::bigint, x.interest_paid_gl_account::bigint
       FROM jsonb_to_recordset($3::jsonb) AS x(
              account_number text, membership_no text, scheme_id int, interest_code text,
              calculation_method text, interest_rate numeric, interest_rounding text,
              min_balance_for_interest numeric, min_interest_payable numeric, from_date date, to_date date,
              days int, eligible_balance numeric, raw_interest numeric, interest_amount numeric,
              month_breakup jsonb, status text, reason text, posted_txn_id uuid,
              savings_gl_account text, interest_paid_gl_account text)`,
    [run.run_id, p.branchId, JSON.stringify(lineRows)]
  )

  return {
    runId: Number(run.run_id),
    batchId,
    voucherNo,
    accounts: lines.length,
    totalInterest: toRupees(totalCredit),
    totalDebit: toRupees(totalDebit),
    totalCredit: toRupees(totalCredit),
  }
}

/**
 * Cancels a run so its period can be calculated and posted again. Allowed only when
 * nothing was credited: the run was never posted, or its voucher was REJECTED in
 * verification. A voucher awaiting verification must be rejected first; a verified
 * voucher can never be cancelled here. Must be called inside a transaction on `client`.
 */
export async function cancelInterestRun(
  client: Queryable,
  branchId: string,
  runId: number,
  reason: string,
  user: { userId: string; fullName: string }
) {
  await lockBranch(client, branchId)
  const { rows: [run] } = await client.query(
    `SELECT r.run_id, r.status, r.gl_batch_id, r.voucher_no, gb.status AS voucher_status
       FROM savings_interest_calc_runs r
       LEFT JOIN gl_batches gb ON gb.branch_id = r.branch_id AND gb.batch_id = r.gl_batch_id
      WHERE r.run_id = $1 AND r.branch_id = $2
      FOR UPDATE OF r`,
    [runId, branchId]
  )
  if (!run) throw new InterestCalcError("Interest calculation not found in your branch", 404)
  if (run.status === "CANCELLED") throw new InterestCalcError("This calculation is already cancelled")

  if (run.gl_batch_id !== null) {
    if (run.voucher_status === "PENDING") {
      throw new InterestCalcError(
        `Voucher ${run.voucher_no} is awaiting verification. Reject it in Verify Vouchers first; the interest can then be cancelled and posted again.`
      )
    }
    if (run.voucher_status !== "REJECTED") {
      throw new InterestCalcError("Interest from this calculation has been credited, so it cannot be cancelled.")
    }
    // Every interest transaction of the run must have been rejected with the voucher
    const { rows: [live] } = await client.query(
      `SELECT COUNT(*)::int AS n
         FROM savings_interest_calc_lines l
         JOIN savings_transactions t ON t.id = l.posted_txn_id
        WHERE l.run_id = $1 AND t.status <> 'REJECTED'`,
      [runId]
    )
    if (live.n > 0) throw new InterestCalcError("Some interest from this calculation has been credited, so it cannot be cancelled.")
  }

  await client.query(
    `UPDATE savings_interest_calc_lines SET status = 'CANCELLED'
      WHERE run_id = $1 AND status IN ('CALCULATED', 'POSTED')`,
    [runId]
  )
  await client.query(
    `UPDATE savings_interest_calc_runs
        SET status = 'CANCELLED', cancelled_by = $2, cancelled_by_name = $3, cancelled_at = now(), cancel_reason = $4
      WHERE run_id = $1`,
    [runId, user.userId, user.fullName || null, reason]
  )
}

/** Runs for the branch, most recent first, with their voucher and its verification status. */
export async function listInterestRuns(client: Queryable, branchId: string, limit = 25, runId: number | null = null) {
  const { rows } = await client.query(
    `SELECT r.run_id, r.interest_frequency, r.scheme_id, ss.scheme_name,
            to_char(r.period_from, 'YYYY-MM-DD') AS period_from, to_char(r.period_to, 'YYYY-MM-DD') AS period_to,
            to_char(r.business_date, 'YYYY-MM-DD') AS business_date, r.status,
            r.accounts_processed, r.accounts_calculated, r.accounts_excluded, r.total_interest,
            r.created_by_name, r.created_at, r.cancelled_by_name, r.cancelled_at, r.cancel_reason,
            r.gl_batch_id, r.voucher_no, r.posted_at, gb.status AS voucher_status
       FROM savings_interest_calc_runs r
       LEFT JOIN savings_schemes ss ON ss.branch_id = r.branch_id AND ss.scheme_id = r.scheme_id
       LEFT JOIN gl_batches gb ON gb.branch_id = r.branch_id AND gb.batch_id = r.gl_batch_id
      WHERE r.branch_id = $1
        AND ($3::bigint IS NULL OR r.run_id = $3::bigint)
      ORDER BY r.run_id DESC
      LIMIT $2`,
    [branchId, limit, runId]
  )
  return rows.map((r) => ({
    runId: Number(r.run_id),
    frequency: r.interest_frequency,
    schemeId: r.scheme_id === null ? null : Number(r.scheme_id),
    schemeName: r.scheme_name ?? null,
    periodFrom: r.period_from,
    periodTo: r.period_to,
    businessDate: r.business_date,
    status: r.status,
    processed: Number(r.accounts_processed),
    calculated: Number(r.accounts_calculated),
    excluded: Number(r.accounts_excluded),
    totalInterest: toRupees(toPaise(r.total_interest)),
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    cancelledByName: r.cancelled_by_name,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason,
    batchId: r.gl_batch_id === null ? null : Number(r.gl_batch_id),
    voucherNo: r.voucher_no === null ? null : Number(r.voucher_no),
    postedAt: r.posted_at,
    /** gl_batches status: PENDING (awaiting verification) / COMPLETED (credited) / REJECTED */
    voucherStatus: r.voucher_status ?? null,
  }))
}

/** Lines of one run, in the same shape as a calculation row. */
export async function getInterestRunLines(client: Queryable, branchId: string, runId: number): Promise<CalcRow[] | null> {
  const { rows: [run] } = await client.query(
    `SELECT 1 FROM savings_interest_calc_runs WHERE run_id = $1 AND branch_id = $2`,
    [runId, branchId]
  )
  if (!run) return null
  const { rows } = await client.query(
    `SELECT l.*, to_char(l.from_date, 'YYYY-MM-DD') AS from_ymd, to_char(l.to_date, 'YYYY-MM-DD') AS to_ymd,
            ss.scheme_name, COALESCE(cu.full_name, '') AS member_name
       FROM savings_interest_calc_lines l
       LEFT JOIN savings_schemes ss ON ss.branch_id = l.branch_id AND ss.scheme_id = l.scheme_id
       LEFT JOIN memberships mm ON mm.branch_id = l.branch_id AND mm.membership_no::text = l.membership_no::text
       LEFT JOIN customers cu ON cu.customer_code = mm.customer_code
      WHERE l.run_id = $1 AND l.branch_id = $2
      ORDER BY l.scheme_id, l.account_number`,
    [runId, branchId]
  )
  return rows.map((r) => ({
    accountNumber: r.account_number,
    membershipNo: r.membership_no === null ? null : String(r.membership_no),
    memberName: r.member_name,
    schemeId: Number(r.scheme_id),
    schemeName: r.scheme_name ?? String(r.scheme_id),
    interestCode: r.interest_code,
    method: r.calculation_method,
    rate: Number(r.interest_rate),
    rounding: r.interest_rounding,
    minBalanceForInterest: Number(r.min_balance_for_interest),
    minInterestPayable: Number(r.min_interest_payable),
    fromDate: r.from_ymd,
    toDate: r.to_ymd,
    days: Number(r.days),
    eligibleBalance: Number(r.eligible_balance),
    rawInterest: Number(r.raw_interest),
    interest: Number(r.interest_amount),
    // Saved line statuses (POSTED / CANCELLED) are shown as-is on the review table
    status: r.status,
    reason: r.reason,
    months: r.month_breakup ?? [],
  }))
}
