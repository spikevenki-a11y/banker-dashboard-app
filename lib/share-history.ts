/**
 * Share Capital transaction history of one member (Members → View Member → Liabilities →
 * Share Capital → View). Read-only, built from the Share module's own records:
 *
 *   member_share_transactions — one row per share deposit (credit_amount) or withdrawal
 *     (debit_amount), saved PENDING with its GL voucher. FAS → Verify Vouchers sets it to
 *     COMPLETED (approved: posted to member_shares.share_balance by
 *     applyApprovedShareTransactions, lib/share-balance.ts) or REJECTED.
 *   config_share.share_face_value — value of one share, so No. of shares = amount ÷ face value
 *     (the same basis as the Share Capital Ledger, lib/reports/proforma-1.ts).
 *
 * Posting rules applied here (same as the share balance):
 *   - approved rows count towards the running balance and the totals;
 *   - PENDING rows are listed, marked as awaiting verification, and never counted;
 *   - REJECTED rows were never posted and are left out.
 *
 * The share module stores no transaction type, so it is named from the row itself:
 *   credit → "Share Purchase" for the member's first purchase, "Additional Share Purchase" after;
 *   debit  → "Share Withdrawal / Refund".
 *
 * Money is added in whole paise so balances and totals are exact.
 */
import { add, sub, toPaise, toRupees, ZERO_PAISE, type Paise } from "@/lib/money"
import { voucherVerification } from "@/lib/voucher-verification"

export type ShareTxnInput = {
  id: string | number
  date: string // YYYY-MM-DD (business date)
  voucherNo: string | number | null
  voucherType: string | null // CASH | TRANSFER
  credit: string | number | null
  debit: string | number | null
  status: string | null
  narration: string | null
}

export type ShareTxnType = "Share Purchase" | "Additional Share Purchase" | "Share Withdrawal / Refund"

export type ShareHistoryRow = {
  id: string
  date: string
  voucherNo: string | null
  voucherType: string | null
  type: ShareTxnType
  /** number of shares in this transaction; null when the face value isn't configured */
  shares: number | null
  amount: number
  debit: number
  credit: number
  /** approved balance after this row; null for a row awaiting verification */
  runningBalance: number | null
  status: "VERIFIED" | "PENDING"
  narration: string | null
}

export type ShareHistory = {
  /** newest first */
  rows: ShareHistoryRow[]
  totals: {
    /** shares held (approved); null when the face value isn't configured */
    shares: number | null
    /** share capital held (approved) */
    amount: number
    /** awaiting verification, not in the totals above */
    pendingCredit: number
    pendingDebit: number
  }
}

/** Number of shares an amount stands for (2 decimals, as on the Share Capital Ledger). */
export function shareCount(amount: Paise, faceValue: number | null | undefined): number | null {
  const face = faceValue && faceValue > 0 ? toPaise(faceValue) : ZERO_PAISE
  if (!face) return null
  return Math.round((amount / face) * 100) / 100
}

/**
 * `txns`: the member's share transactions in posting order (business date, then entry time).
 */
export function buildShareHistory(txns: ShareTxnInput[], faceValue: number | null | undefined): ShareHistory {
  let balance = ZERO_PAISE
  let pendingCredit = ZERO_PAISE
  let pendingDebit = ZERO_PAISE
  let purchased = false
  const rows: ShareHistoryRow[] = []

  for (const t of txns) {
    const v = voucherVerification(t.status)
    if (v !== "VERIFIED" && v !== "NOT_VERIFIED") continue // rejected / no status: never posted
    const credit = toPaise(t.credit)
    const debit = toPaise(t.debit)
    if (credit === 0 && debit === 0) continue

    const isCredit = credit > 0
    const type: ShareTxnType = !isCredit
      ? "Share Withdrawal / Refund"
      : purchased
        ? "Additional Share Purchase"
        : "Share Purchase"
    if (isCredit) purchased = true

    const verified = v === "VERIFIED"
    if (verified) balance = add(balance, sub(credit, debit))
    else {
      pendingCredit = add(pendingCredit, credit)
      pendingDebit = add(pendingDebit, debit)
    }

    const amount = isCredit ? credit : debit
    rows.push({
      id: String(t.id),
      date: t.date,
      voucherNo: t.voucherNo == null ? null : String(t.voucherNo),
      voucherType: t.voucherType,
      type,
      shares: shareCount(amount, faceValue),
      amount: toRupees(amount),
      debit: toRupees(debit),
      credit: toRupees(credit),
      runningBalance: verified ? toRupees(balance) : null,
      status: verified ? "VERIFIED" : "PENDING",
      narration: t.narration,
    })
  }

  return {
    rows: rows.reverse(),
    totals: {
      shares: shareCount(balance, faceValue),
      amount: toRupees(balance),
      pendingCredit: toRupees(pendingCredit),
      pendingDebit: toRupees(pendingDebit),
    },
  }
}
