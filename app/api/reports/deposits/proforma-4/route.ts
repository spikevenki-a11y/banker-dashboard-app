import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { initialsOf } from "@/lib/reports/proforma-1"
import { addressText, ageOn } from "@/lib/reports/proforma-2"
import { categoryName, findCategory } from "@/lib/deposit-scheme-categories"
import { depositNomineeAccountKey } from "@/lib/savings-nominees"
import {
  buildDepositLedger,
  depositTypeLabel,
  periodText,
  type P4Accrual,
  type P4Particulars,
  type P4Txn,
} from "@/lib/reports/proforma-4"

/**
 * GET /api/reports/deposits/proforma-4?account=<deposit account no.>&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Deposit Ledger (Proforma 4) of one term / recurring deposit of the signed-in user's branch
 * (the account is looked up within session.branch only, as every other report). Read-only.
 * Balances, interest and columns: see lib/reports/proforma-4.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
const ini = (name: unknown, username: unknown) => (name || username ? initialsOf(name as string, username as string) : "")

// The officer behind a record (users joined on a uuid column)
const USER = (alias: string, col: string) => `LEFT JOIN users ${alias} ON ${alias}.id::text = ${col}::text`

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const sp = req.nextUrl.searchParams
  const accountNo = str(sp.get("account"))
  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  if (!accountNo) return NextResponse.json({ error: "Please enter the Deposit Account Number" }, { status: 400 })
  if (!/^\d{1,16}$/.test(accountNo)) return NextResponse.json({ error: "Invalid Deposit Account Number" }, { status: 400 })
  if (!validDate(from) || !validDate(to)) {
    return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  }
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
  // kind=reinvestment: the Reinvestment Deposit ledger, for reinvestment deposits only
  const kind = str(sp.get("kind")).toLowerCase()
  if (kind && kind !== "reinvestment") return NextResponse.json({ error: "Invalid ledger kind" }, { status: 400 })

  try {
    const acc = await pool.query(
      `SELECT da.id, da.accountnumber::text AS account_number, da.deposittype, da.membership_no::text AS membership_no,
              TO_CHAR(da.accountopendate, 'YYYY-MM-DD') AS opening_date, TO_CHAR(da.valuedate, 'YYYY-MM-DD') AS value_date,
              TO_CHAR(da.accountclosedate, 'YYYY-MM-DD') AS closed_date, da.clearbalance, da.rateofinterest, da.accountstatus,
              rs.account_status_name, ds.scheme_name, ds.category_id,
              td.depositamount, td.periodmonths, td.perioddays, TO_CHAR(td.maturitydate, 'YYYY-MM-DD') AS td_maturity, td.maturityamount AS td_maturity_amount,
              rd.installment_amount, rd.installment_frequency, rd.numberofinstallments,
              TO_CHAR(rd.maturitydate, 'YYYY-MM-DD') AS rd_maturity, rd.maturityamount AS rd_maturity_amount,
              c.full_name, ca.house_no, ca.street, ca.village, ca.thaluk, ca.district, ca.state, ca.pincode, ph.id AS photo_id
         FROM deposit_account da
         LEFT JOIN ref_account_status rs ON rs.account_status_id = da.accountstatus
         LEFT JOIN LATERAL (
           SELECT scheme_name, category_id FROM deposit_schemes s WHERE s.scheme_id = da.schemeid
            ORDER BY (s.branch_id = da.branch_id) DESC NULLS LAST LIMIT 1
         ) ds ON true
         LEFT JOIN term_deposit_details td ON td.accountnumber = da.accountnumber
         LEFT JOIN recurring_deposit_details rd ON rd.accountnumber = da.accountnumber
         LEFT JOIN LATERAL (
           SELECT customer_code FROM memberships m WHERE m.membership_no = da.membership_no
            ORDER BY (m.branch_id = da.branch_id) DESC NULLS LAST LIMIT 1
         ) m ON true
         LEFT JOIN LATERAL (
           SELECT * FROM customers c WHERE c.customer_code = m.customer_code
            ORDER BY (c.branch_id = da.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
         ) c ON true
         LEFT JOIN LATERAL (
           SELECT * FROM customer_address a WHERE a.customer_code = m.customer_code
            ORDER BY a.is_active DESC NULLS LAST, a.updated_at DESC NULLS LAST LIMIT 1
         ) ca ON true
         LEFT JOIN LATERAL (
           SELECT d.id FROM customer_documents d
            WHERE d.customer_code = m.customer_code AND d.document_type = 'PHOTO' AND d.is_active
            ORDER BY d.created_at DESC LIMIT 1
         ) ph ON true
        WHERE da.branch_id = $1::bigint AND da.accountnumber = $2::numeric
        LIMIT 1`,
      [branchId, accountNo]
    )
    const a = acc.rows[0]
    if (!a) return NextResponse.json({ error: `Deposit account ${accountNo} was not found in your branch` }, { status: 404 })
    if (Number(a.accountstatus) === 11) {
      return NextResponse.json({ error: `Deposit account ${accountNo} is a rejected application; it has no ledger` }, { status: 400 })
    }
    // A Reinvestment Deposit is one whose scheme is in the category Term Deposit – Cumulative
    // (interest reinvested and paid with the principal at maturity); never judged by the name
    const reinvestment = findCategory(a.category_id)?.code === "TD_CUMULATIVE"
    if (kind === "reinvestment" && !reinvestment) {
      return NextResponse.json(
        { error: `Deposit account ${accountNo} is not a Reinvestment Deposit (its scheme is ${a.category_id ? `in the category ${categoryName(a.category_id)}` : "not in a deposit category"}). Use the Deposit Ledger for it.` },
        { status: 400 }
      )
    }

    const [txns, agg, accruals, accrualAgg, liens, nominees, branch, user] = await Promise.all([
      // Passed (COMPLETED) transactions from the From date on — later ones bring the current
      // balance back to the period — with the passing officer, the savings leg of the same
      // voucher, and the RD instalments it paid
      pool.query(
        `SELECT dt.id::text AS id, TO_CHAR(dt.transaction_date, 'YYYY-MM-DD') AS date, dt.transaction_type, dt.voucher_type,
                dt.credit_amount, dt.debit_amount, dt.running_balance, u.full_name AS approver_name, u.username AS approver_username,
                EXISTS (
                  SELECT 1 FROM savings_transactions s
                   WHERE s.branch_id = dt.branch_id AND s.gl_batch_id = dt.gl_batch_id AND s.status = 'COMPLETED'
                     AND s.narration LIKE '%A/c ' || dt.accountnumber::text || '%'
                ) AS savings_leg,
                (SELECT array_agg(r.installment_number ORDER BY r.installment_number) FROM rd_installment_details r
                  WHERE r.branch_id = dt.branch_id AND r.accountnumber = dt.accountnumber AND r.installment_voucher_no = dt.voucher_no
                    AND r.installment_paid_date::date = dt.transaction_date) AS instalments
           FROM deposit_transactions dt
           LEFT JOIN LATERAL (
             SELECT checker_id FROM gl_batches g WHERE g.branch_id = dt.branch_id AND g.batch_id = dt.gl_batch_id LIMIT 1
           ) gb ON true
           ${USER("u", "gb.checker_id")}
          WHERE dt.branch_id = $1::bigint AND dt.accountnumber = $2::numeric AND dt.status = 'COMPLETED'
            AND dt.transaction_date >= $3::date
          ORDER BY dt.transaction_date, dt.created_at, dt.id`,
        [branchId, accountNo, from]
      ),
      // First passed transaction and the principal movement of those before the From date
      // (interest payouts do not move the principal); entries left out of the ledger are counted
      pool.query(
        `SELECT COALESCE(SUM(COALESCE(credit_amount, 0) - COALESCE(debit_amount, 0))
                  FILTER (WHERE status = 'COMPLETED' AND transaction_date < $3::date AND transaction_type <> 'INTEREST_PAYOUT'), 0) AS net_before,
                TO_CHAR(MIN(transaction_date) FILTER (WHERE status = 'COMPLETED'), 'YYYY-MM-DD') AS first_date,
                COUNT(*) FILTER (WHERE status = 'COMPLETED' AND transaction_type = 'DEPOSIT') AS passed_deposits,
                COUNT(*) FILTER (WHERE status = 'PENDING' AND transaction_date BETWEEN $3::date AND $4::date) AS pending,
                COUNT(*) FILTER (WHERE status = 'REJECTED' AND transaction_date BETWEEN $3::date AND $4::date) AS rejected
           FROM deposit_transactions
          WHERE branch_id = $1::bigint AND accountnumber = $2::numeric`,
        [branchId, accountNo, from, to]
      ),
      // Day End accrual in the period, with the officer who ran that Day End
      pool.query(
        `SELECT TO_CHAR(dia.accrual_date, 'YYYY-MM-DD') AS date, dia.principal_balance, dia.accrued_interest,
                u.full_name, u.username
           FROM deposit_interest_accrual dia
           LEFT JOIN dayend_log dl ON dl.id = dia.dayend_id
           ${USER("u", "dl.initiated_by")}
          WHERE dia.account_id = $1 AND dia.branch_id = $2::bigint AND dia.accrual_date BETWEEN $3::date AND $4::date
          ORDER BY dia.accrual_date`,
        [a.id, branchId, from, to]
      ),
      pool.query(
        `SELECT COALESCE(SUM(accrued_interest) FILTER (WHERE accrual_date < $3::date), 0) AS before,
                TO_CHAR(MAX(accrual_date), 'YYYY-MM-DD') AS last_date
           FROM deposit_interest_accrual WHERE account_id = $1 AND branch_id = $2::bigint`,
        [a.id, branchId, from]
      ),
      // Particulars of lien: sanctioned loans holding this deposit as security, up to the To date
      pool.query(
        `SELECT sec.loan_application_id::text AS loan_no, TO_CHAR(lsd.sanction_date, 'YYYY-MM-DD') AS sanction_date,
                TO_CHAR(sec.lien_release_date, 'YYYY-MM-DD') AS release_date, u.full_name, u.username
           FROM security_deposit_details d
           JOIN loan_securities sec ON sec.id = d.security_id
           JOIN LATERAL (
             SELECT sanction_date, approved_by FROM loan_sanction_details l
              WHERE l.loan_application_id = sec.loan_application_id AND l.branch_id = sec.branch_id
              ORDER BY l.sanction_date DESC NULLS LAST LIMIT 1
           ) lsd ON true
           ${USER("u", "lsd.approved_by")}
          WHERE sec.branch_id = $1::bigint AND TRIM(d.deposit_account_no) = $2 AND COALESCE(sec.is_deleted, false) = false
            AND lsd.sanction_date <= $3::date
          ORDER BY lsd.sanction_date, sec.loan_application_id`,
        [branchId, accountNo, to]
      ),
      // Nominees of the deposit (nominee_details, keyed "DEP" + account no.); a member nominee's
      // address comes from the member's record when none was entered
      pool.query(
        `SELECT nd.nominee_name, nd.nominee_relation, TO_CHAR(nd.nominee_dob, 'YYYY-MM-DD') AS nominee_dob, nd.nominee_age,
                nd.nominee_address, ma.house_no, ma.street, ma.village, ma.thaluk, ma.district, ma.state, ma.pincode
           FROM nominee_details nd
           LEFT JOIN LATERAL (
             SELECT a2.* FROM memberships m2 JOIN customer_address a2 ON a2.customer_code = m2.customer_code
              WHERE nd.is_member AND m2.membership_no::text = nd.member_id
              ORDER BY a2.is_active DESC NULLS LAST, a2.updated_at DESC NULLS LAST LIMIT 1
           ) ma ON true
          WHERE nd.branch_id = $1::text AND nd.account_number = $2
          ORDER BY nd.created_at, nd.id`,
        [String(branchId), depositNomineeAccountKey(accountNo)]
      ),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const firstDate: string | null = agg.rows[0]?.first_date ?? null
    if (a.opening_date && a.opening_date > to && !(firstDate && firstDate <= to)) {
      return NextResponse.json(
        { error: `Deposit account ${accountNo} was opened on ${a.opening_date.split("-").reverse().join("-")}, after the To Date` },
        { status: 400 }
      )
    }

    const list: P4Txn[] = txns.rows.map((r: any) => ({
      id: String(r.id),
      date: r.date,
      type: str(r.transaction_type),
      voucherType: str(r.voucher_type),
      credit: Number(r.credit_amount) || 0,
      debit: Number(r.debit_amount) || 0,
      initials: ini(r.approver_name, r.approver_username),
      storedBalance: num(r.running_balance),
      savingsLeg: !!r.savings_leg,
      instalments: Array.isArray(r.instalments) ? r.instalments.map(Number) : [],
    }))
    const accrualList: P4Accrual[] = accruals.rows.map((r: any) => ({
      date: r.date,
      principal: Number(r.principal_balance) || 0,
      interest: Number(r.accrued_interest) || 0,
      initials: ini(r.full_name, r.username),
    }))

    const ledger = buildDepositLedger({
      currentBalance: Number(a.clearbalance) || 0,
      txns: list,
      from,
      to,
      openingDate: a.opening_date ?? null,
      closedDate: a.closed_date ?? null,
      netBeforeFrom: Number(agg.rows[0]?.net_before) || 0,
      firstTxnDate: firstDate,
      accruals: accrualList,
      accruedBefore: Number(accrualAgg.rows[0]?.before) || 0,
      lastAccrualDate: accrualAgg.rows[0]?.last_date ?? null,
    })

    const pending = Number(agg.rows[0]?.pending) || 0
    const rejected = Number(agg.rows[0]?.rejected) || 0
    if (pending || rejected) {
      const parts = [pending && `${pending} pending (not yet verified)`, rejected && `${rejected} rejected`].filter(Boolean)
      ledger.notes.push(`${parts.join(" and ")} transaction${pending + rejected === 1 ? " is" : "s are"} dated in this period and not shown; only passed transactions are posted to the ledger.`)
    }

    // Deposit terms as recorded at opening (term / recurring details)
    const isRd = str(a.deposittype).toUpperCase() === "RECURRING"
    if (isRd && !accrualList.length && !accrualAgg.rows[0]?.last_date) {
      // The Day End accrual step (TD_ACCRUAL) selects deposit types TERM, FD, RD and PIGMY;
      // recurring deposits are stored as RECURRING, so none is ever accrued for them
      ledger.notes = ledger.notes.filter((n) => !n.startsWith("Day End interest accrual"))
      ledger.notes.push("No Day End interest accrual is recorded for this recurring deposit (the Day End accrues term deposits only), so the interest section is empty.")
    }
    const rdCount = Number(a.numberofinstallments) || 0
    const principal = isRd ? (num(a.installment_amount) ?? 0) * rdCount : num(a.depositamount)
    const maturityValue = isRd ? num(a.rd_maturity_amount) : num(a.td_maturity_amount)
    const noms = nominees.rows.filter((r: any) => str(r.nominee_name))
    const minors = noms.filter((r: any) => (r.nominee_dob ? ageOn(r.nominee_dob, to) < 18 : r.nominee_age != null && Number(r.nominee_age) < 18))
    const category = findCategory(a.category_id)

    if (!isRd && !Number(agg.rows[0]?.passed_deposits) && Number(a.clearbalance) === 0 && (num(a.depositamount) ?? 0) > 0 && !a.closed_date) {
      ledger.notes.push(
        `The deposit amount of ₹${Number(a.depositamount).toLocaleString("en-IN", { minimumFractionDigits: 2 })} is recorded on the account, ` +
          `but no passed deposit transaction and no balance are recorded, so the ledger shows a nil balance.`
      )
    }

    const particulars: P4Particulars = {
      accountNo: str(a.account_number),
      reinvestment,
      membershipNo: str(a.membership_no),
      schemeName: str(a.scheme_name),
      typeOfDeposit: reinvestment ? "Reinvestment Deposit" : category ? categoryName(a.category_id) : depositTypeLabel(a.deposittype),
      depositType: str(a.deposittype).toUpperCase(),
      openingDate: a.opening_date ?? null,
      fromDate: a.value_date ?? a.opening_date ?? null,
      maturityDate: (isRd ? a.rd_maturity : a.td_maturity) ?? null,
      periodMonths: isRd
        ? str(a.installment_frequency).toUpperCase() === "MONTHLY" && rdCount ? String(rdCount) : ""
        : periodText(a.periodmonths, a.perioddays),
      nameAndAddress: [str(a.full_name), addressText(a)].filter(Boolean).join(", "),
      // Not recorded for deposits: joint holders, payment / operation instructions, receipt numbers
      jointlyWith: "",
      interestRate: num(a.rateofinterest),
      amountDeposited: isRd ? num(a.installment_amount) : num(a.depositamount),
      totalInterest: maturityValue != null && principal != null && maturityValue > 0 ? Math.round((maturityValue - principal) * 100) / 100 : null,
      maturityValue,
      paymentInstructions: "",
      eOrS: "",
      nomineeName: noms.map((r: any) => str(r.nominee_name)).join("; "),
      nomineeRelation: noms.map((r: any) => str(r.nominee_relation)).join("; "),
      nomineeAddress: noms.map((r: any) => str(r.nominee_address) || addressText(r)).filter(Boolean).join("; "),
      nomineeMinor: minors.length ? (noms.length > 1 ? minors.map((r: any) => str(r.nominee_name)).join("; ") : "Yes") : "",
      nomineeDobIfMinor: minors.map((r: any) => r.nominee_dob).filter(Boolean).sort()[0] ?? null,
      guardian: "",
      receiptNo: "",
      closedDate: a.closed_date ?? null,
      status: str(a.account_status_name),
      photoId: a.photo_id ? String(a.photo_id) : null,
      liens: liens.rows.map((r: any) => ({
        loanNo: str(r.loan_no),
        sanctionDate: r.sanction_date ?? null,
        releaseDate: r.release_date && r.release_date <= to ? r.release_date : null,
        initials: ini(r.full_name, r.username),
      })),
    }

    return NextResponse.json({
      success: true,
      from,
      to,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      account: particulars,
      ledger,
    })
  } catch (error) {
    console.error("[reports/deposits/proforma-4]", error)
    return NextResponse.json({ error: "Failed to load the Deposit Ledger" }, { status: 500 })
  }
}
