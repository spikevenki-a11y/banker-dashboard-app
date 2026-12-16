/**
 * Day Book — shared line query and the Category → Scheme / Subhead grouping, used by both the
 * on-screen Day Book (/api/reports/accounting?type=day-book) and the printed one
 * (/api/reports/day-book).
 *
 * Category of a GL line
 *   LOAN / SAVINGS / DEPOSIT when the posted GL is one a scheme master maps for that
 *   module (loan_schemes, savings_schemes, deposit_schemes: principal and interest GLs).
 *   BORROWING / INVESTMENT when the line's account number (ref_account_id) is a
 *   borrowing_master / investment_master account (principal, interest and charges lines all
 *   carry it), or when the posted GL sits under the Borrowings / Investments head in the
 *   Chart of Accounts.
 *   SUNDRY_DEBTOR / SUNDRY_CREDITOR when the posted GL sits under the Sundry Debtors /
 *   Sundry Creditors head (each sundry account posts to its parent ledger there, with its
 *   account number in ref_account_id).
 *   Everything else (shares, incomes, expenses, cash…) is OTHER, grouped as before
 *   (member lines by posted GL, other lines by Parent Head).
 *
 * Scheme of a categorised line
 *   1. the scheme of the account behind the line (ref_account_id → savings_accounts.scheme_id,
 *      deposit_account.schemeid, loan_applications.scheme_id);
 *   2. otherwise, when the posted GL is mapped by exactly one scheme of that module, that scheme;
 *   3. otherwise "Others / Unmapped".
 *   Scheme names always come from the scheme master tables (scheme_id + branch_id).
 *
 * Subhead of a Borrowings / Investments line
 *   1. the account's head (borrowing_master.borrowing_head, investment_master.investment_head:
 *      a Chart of Accounts code under the Borrowings / Investments head);
 *   2. otherwise, when the posted GL sits under that head, its branch directly below the head;
 *   3. otherwise "Others / Unmapped".
 *   Subhead names come from chart_of_accounts (the subhead master these modules use).
 *   Subheads travel in the same scheme_id / scheme_name columns as schemes.
 *
 * Ledger of a Sundry Debtors / Creditors line
 *   the ledger the line is posted to (the sundry account's parent ledger under the head),
 *   named from chart_of_accounts; a line posted to the head itself is grouped under the head.
 *   The individual account (sundry_debitors / sundry_creditors, by account_number + branch
 *   from ref_account_id) is shown on the line as sundry_name. Also carried in scheme_id /
 *   scheme_name.
 *
 * Only grouping changes; amounts, statuses and the cash rule are untouched.
 */

export const DAY_BOOK_CASH_GL = 23100000
export const DAY_BOOK_PASSED = ["COMPLETED", "APPROVED", "PASSED", "POSTED"]

/** Chart of Accounts heads whose ledgers are the Borrowings / Investments subheads */
export const DAY_BOOK_BORROWINGS_HEAD = 13000000
export const DAY_BOOK_INVESTMENTS_HEAD = 22000000
/** Chart of Accounts heads whose ledgers carry the Sundry Debtors / Creditors accounts */
export const DAY_BOOK_SUNDRY_DEBTORS_HEAD = 25000000
export const DAY_BOOK_SUNDRY_CREDITORS_HEAD = 14000000

export type DayBookCategory =
  | "LOAN" | "SAVINGS" | "DEPOSIT" | "BORROWING" | "INVESTMENT" | "SUNDRY_DEBTOR" | "SUNDRY_CREDITOR" | "OTHER"

/** Categories grouped by subhead (the rest of the modules are grouped by scheme) */
export const SUBHEAD_CATEGORIES: DayBookCategory[] = ["BORROWING", "INVESTMENT"]

/** Categories grouped by the ledger posted to (the account is shown on each line) */
export const LEDGER_CATEGORIES: DayBookCategory[] = ["SUNDRY_DEBTOR", "SUNDRY_CREDITOR"]

export const DAY_BOOK_CATEGORIES: { key: DayBookCategory; title: string }[] = [
  { key: "LOAN", title: "Loans" },
  { key: "SAVINGS", title: "Savings" },
  { key: "DEPOSIT", title: "Deposits" },
  { key: "BORROWING", title: "Borrowings" },
  { key: "INVESTMENT", title: "Investments" },
  { key: "SUNDRY_DEBTOR", title: "Sundry Debtors" },
  { key: "SUNDRY_CREDITOR", title: "Sundry Creditors" },
  { key: "OTHER", title: "Other Transactions" },
]

export const UNMAPPED_SCHEME = "Others / Unmapped"

/**
 * The query for one business date's passed GL lines, ordered Category → Scheme / Subhead → COA order
 * → voucher. Parameters: $1 branch, $2 date, $3 passed statuses, $4 GL to leave out (or null).
 */
export function dayBookLinesQuery(branchId: unknown, date: string, opts: { excludeGl?: number | null } = {}) {
  const BH = `'${Number(DAY_BOOK_BORROWINGS_HEAD)}'`
  const IH = `'${Number(DAY_BOOK_INVESTMENTS_HEAD)}'`
  const SDH = `'${Number(DAY_BOOK_SUNDRY_DEBTORS_HEAD)}'`
  const SCH = `'${Number(DAY_BOOK_SUNDRY_CREDITORS_HEAD)}'`
  const text = `
    WITH RECURSIVE coa_tree AS (
      SELECT accountcode, ARRAY[accountcode] AS sort_path
      FROM chart_of_accounts
      WHERE branch_id = $1 AND COALESCE(parentaccountcode, 0) = 0
      UNION ALL
      SELECT c.accountcode, t.sort_path || c.accountcode
      FROM chart_of_accounts c
      JOIN coa_tree t ON c.parentaccountcode = t.accountcode
      WHERE c.branch_id = $1 AND NOT c.accountcode = ANY(t.sort_path)
    ),
    -- Every GL a scheme master maps, with its module and scheme
    gl_kind AS (
      SELECT v.gl, 'SAVINGS'::text AS kind, s.scheme_id::text AS scheme_id
        FROM savings_schemes s
        CROSS JOIN LATERAL (VALUES (s.savings_gl_account::text), (s.interest_paid_gl_account::text)) v(gl)
       WHERE s.branch_id = $1 AND v.gl IS NOT NULL
      UNION
      SELECT v.gl, 'DEPOSIT', s.scheme_id::text
        FROM deposit_schemes s
        CROSS JOIN LATERAL (VALUES (s.deposit_gl_account::text), (s.interest_payable_gl_account::text),
                                   (s.interest_expense_gl_account::text)) v(gl)
       WHERE s.branch_id = $1 AND v.gl IS NOT NULL
      UNION
      SELECT v.gl, 'LOAN', s.scheme_id::text
        FROM loan_schemes s
        CROSS JOIN LATERAL (VALUES (s.loan_gl_account::text), (s.interest_income_gl_account::text),
                                   (s.interest_receivable_gl_account::text)) v(gl)
       WHERE s.branch_id = $1 AND v.gl IS NOT NULL
    ),
    base AS (
      SELECT
        gb.business_date,
        gb.batch_id,
        gb.voucher_id                       AS voucher_no,
        UPPER(TRIM(gb.voucher_type))        AS voucher_type,
        gb.status,
        gbl.accountcode,
        coa.accountname,
        gbl.ref_account_id,
        gbl.narration,
        gbl.debit_amount,
        gbl.credit_amount,
        acc.membership_no,
        cu.full_name                        AS member_name,
        ph.accountcode                      AS parent_head_code,
        ph.accountname                      AS parent_head_name,
        CASE WHEN acc.membership_no IS NOT NULL THEN gbl.accountcode ELSE ph.accountcode END AS group_code,
        CASE WHEN acc.membership_no IS NOT NULL THEN coa.accountname ELSE ph.accountname END AS group_name,
        COALESCE(bi.description, sun.account_name) AS ref_description,
        sun.account_name                    AS sundry_name,
        COALESCE(acc.kind, bi.kind, gk.kind, gt.kind) AS cat,
        CASE
          WHEN acc.kind IS NOT NULL THEN COALESCE(acc.scheme_id, CASE WHEN gk.kind = acc.kind THEN gk.only_scheme END)
          WHEN bi.kind  IS NOT NULL THEN COALESCE(bi.subhead,    CASE WHEN gt.kind = bi.kind  THEN gt.subhead END)
          WHEN gk.kind  IS NOT NULL THEN gk.only_scheme
          WHEN gt.kind IN ('SUNDRY_DEBTOR', 'SUNDRY_CREDITOR') THEN gbl.accountcode::text
          ELSE gt.subhead
        END                                 AS scheme_id,
        CASE WHEN acc.membership_no IS NOT NULL THEN atr.sort_path ELSE pt.sort_path END AS group_path,
        atr.sort_path                       AS gl_path
      FROM gl_batch_lines gbl
      JOIN gl_batches gb
        ON gb.branch_id = gbl.branch_id AND gb.batch_id = gbl.batch_id
      LEFT JOIN chart_of_accounts coa
        ON coa.branch_id = gbl.branch_id AND coa.accountcode = gbl.accountcode
      LEFT JOIN chart_of_accounts ph
        ON ph.branch_id = gbl.branch_id
       AND ph.accountcode = COALESCE(NULLIF(coa.parentaccountcode, 0), gbl.accountcode)
      LEFT JOIN coa_tree atr ON atr.accountcode = gbl.accountcode
      LEFT JOIN coa_tree pt ON pt.accountcode = ph.accountcode
      -- Module the posted GL belongs to, and its scheme when only one scheme maps it
      LEFT JOIN LATERAL (
        SELECT k.kind,
               CASE WHEN COUNT(DISTINCT k.scheme_id) = 1 THEN MIN(k.scheme_id) END AS only_scheme
          FROM gl_kind k
         WHERE k.gl = gbl.accountcode::text
         GROUP BY k.kind
         ORDER BY CASE k.kind WHEN 'LOAN' THEN 1 WHEN 'SAVINGS' THEN 2 ELSE 3 END
         LIMIT 1
      ) gk ON true
      -- Module head the posted GL sits under (Borrowings, Investments, Sundry Debtors /
      -- Creditors), and its subhead (the branch directly below that head; none when the line
      -- is posted to the head itself)
      LEFT JOIN LATERAL (
        SELECT h.kind, atr.sort_path[h.pos + 1]::text AS subhead
          FROM (
            SELECT 'BORROWING'::text AS kind, array_position(atr.sort_path::text[], ${BH}) AS pos
            UNION ALL
            SELECT 'INVESTMENT', array_position(atr.sort_path::text[], ${IH})
            UNION ALL
            SELECT 'SUNDRY_DEBTOR', array_position(atr.sort_path::text[], ${SDH})
            UNION ALL
            SELECT 'SUNDRY_CREDITOR', array_position(atr.sort_path::text[], ${SCH})
          ) h
         WHERE h.pos IS NOT NULL
         LIMIT 1
      ) gt ON true
      -- Sundry debtor / creditor account behind the line's account number (both modules
      -- number accounts the same way, so the head the GL sits under picks the table)
      LEFT JOIN LATERAL (
        SELECT sd.account_number AS acct, sd.account_name FROM sundry_debitors sd
         WHERE gt.kind = 'SUNDRY_DEBTOR' AND sd.branch_id = $1 AND sd.account_number = gbl.ref_account_id::text
        UNION ALL
        SELECT sc.account_number, sc.account_name FROM sundry_creditors sc
         WHERE gt.kind = 'SUNDRY_CREDITOR' AND sc.branch_id = $1 AND sc.account_number = gbl.ref_account_id::text
        LIMIT 1
      ) sun ON gbl.ref_account_id <> 0
      -- Borrowing / investment account behind the line's account number (not for scheme GLs)
      LEFT JOIN LATERAL (
        SELECT y.kind, y.subhead, y.description FROM (
          SELECT 'BORROWING'::text AS kind, NULLIF(TRIM(bm.borrowing_head::text), '') AS subhead,
                 bm.description, 1 AS pri
            FROM borrowing_master bm
           WHERE bm.branch_id = $1 AND bm.account_number = gbl.ref_account_id::text
          UNION ALL
          SELECT 'INVESTMENT', NULLIF(TRIM(im.investment_head::text), ''), im.description, 2
            FROM investment_master im
           WHERE im.branch_id = $1 AND im.account_number = gbl.ref_account_id::text
        ) y
        -- Only for lines posted under that module's own head, or under no module head at all
        -- (interest / charges GLs), so another module's account number never matches
        WHERE gt.kind IS NULL OR gt.kind = y.kind
        ORDER BY (y.kind = gt.kind) DESC NULLS LAST, y.pri
        LIMIT 1
      ) bi ON gbl.ref_account_id <> 0
          AND NOT EXISTS (SELECT 1 FROM gl_kind k WHERE k.gl = gbl.accountcode::text)
      -- Account (and member, scheme) behind the line's account number, by account type
      LEFT JOIN LATERAL (
        SELECT x.membership_no, x.scheme_id, x.kind FROM (
          SELECT sa.membership_no::text AS membership_no, sa.scheme_id::text AS scheme_id, 'SAVINGS'::text AS kind, 1 AS pri
            FROM savings_accounts sa
           WHERE sa.branch_id = $1 AND sa.account_number = gbl.ref_account_id::text
             AND EXISTS (SELECT 1 FROM gl_kind k WHERE k.gl = gbl.accountcode::text AND k.kind = 'SAVINGS')
          UNION ALL
          SELECT da.membership_no::text, da.schemeid::text, 'DEPOSIT', 2
            FROM deposit_account da
           WHERE da.branch_id = $1 AND da.accountnumber = gbl.ref_account_id
             AND EXISTS (SELECT 1 FROM gl_kind k WHERE k.gl = gbl.accountcode::text AND k.kind = 'DEPOSIT')
          UNION ALL
          SELECT la.membership_no::text, la.scheme_id::text, 'LOAN', 3
            FROM loan_applications la
           WHERE la.branch_id = $1 AND la.loan_application_id = gbl.ref_account_id
             AND EXISTS (SELECT 1 FROM gl_kind k WHERE k.gl = gbl.accountcode::text AND k.kind = 'LOAN')
          UNION ALL
          -- Shares and other member-level postings store the membership number itself
          SELECT m.membership_no::text, NULL::text, NULL::text, 4
            FROM memberships m
           WHERE m.branch_id = $1 AND m.membership_no::text = gbl.ref_account_id::text
             AND NOT EXISTS (SELECT 1 FROM gl_kind k WHERE k.gl = gbl.accountcode::text)
             AND bi.kind IS NULL
             AND gt.kind IS DISTINCT FROM 'SUNDRY_DEBTOR' AND gt.kind IS DISTINCT FROM 'SUNDRY_CREDITOR'
        ) x
        ORDER BY x.pri
        LIMIT 1
      ) acc ON gbl.ref_account_id <> 0
      LEFT JOIN memberships mm
        ON mm.branch_id = $1 AND mm.membership_no::text = acc.membership_no
      LEFT JOIN customers cu ON cu.customer_code = mm.customer_code
      WHERE gbl.branch_id = $1
        AND gb.business_date::date = $2::date
        AND UPPER(TRIM(gb.status)) = ANY($3::text[])
        AND ($4::bigint IS NULL OR gbl.accountcode <> $4::bigint)
    )
    SELECT b.*, COALESCE(b.cat, 'OTHER') AS category, sn.scheme_name
      FROM base b
      LEFT JOIN LATERAL (
        SELECT s.scheme_name FROM loan_schemes s
         WHERE b.cat = 'LOAN' AND s.branch_id = $1 AND s.scheme_id::text = b.scheme_id
        UNION ALL
        SELECT s.scheme_name FROM savings_schemes s
         WHERE b.cat = 'SAVINGS' AND s.branch_id = $1 AND s.scheme_id::text = b.scheme_id
        UNION ALL
        SELECT s.scheme_name FROM deposit_schemes s
         WHERE b.cat = 'DEPOSIT' AND s.branch_id = $1 AND s.scheme_id::text = b.scheme_id
        UNION ALL
        SELECT c.accountname FROM chart_of_accounts c
         WHERE b.cat IN ('BORROWING', 'INVESTMENT', 'SUNDRY_DEBTOR', 'SUNDRY_CREDITOR')
           AND c.branch_id = $1 AND c.accountcode::text = b.scheme_id
        LIMIT 1
      ) sn ON true
     ORDER BY
       CASE b.cat WHEN 'LOAN' THEN 1 WHEN 'SAVINGS' THEN 2 WHEN 'DEPOSIT' THEN 3
                  WHEN 'BORROWING' THEN 4 WHEN 'INVESTMENT' THEN 5
                  WHEN 'SUNDRY_DEBTOR' THEN 6 WHEN 'SUNDRY_CREDITOR' THEN 7 ELSE 8 END,
       (b.cat IS NOT NULL AND b.scheme_id IS NULL),
       -- subheads and sundry ledgers in Chart of Accounts order, schemes by name
       CASE WHEN b.cat IN ('SUNDRY_DEBTOR', 'SUNDRY_CREDITOR') THEN b.gl_path END NULLS LAST,
       CASE WHEN b.cat IN ('BORROWING', 'INVESTMENT', 'SUNDRY_DEBTOR', 'SUNDRY_CREDITOR') THEN b.scheme_id END NULLS LAST,
       sn.scheme_name NULLS LAST, b.scheme_id NULLS LAST,
       -- sundry lines by account within their ledger
       b.sundry_name NULLS LAST,
       CASE WHEN b.cat IS NULL THEN b.group_path END NULLS LAST,
       CASE WHEN b.cat IS NULL THEN b.group_code END NULLS LAST,
       b.gl_path NULLS LAST,
       b.voucher_no, b.batch_id, b.accountcode`
  return { text, values: [branchId, date, DAY_BOOK_PASSED, opts.excludeGl ?? null] }
}

/** The columns grouping needs; the query returns these and more. */
export type DayBookLineRow = {
  category?: string | null
  scheme_id?: string | number | null
  scheme_name?: string | null
  group_code?: string | number | null
  group_name?: string | null
  accountcode?: string | number | null
  accountname?: string | null
}

export type DayBookSchemeGroup<T> = {
  /** Scheme id / subhead code / sundry ledger code, or the group code (GL / Parent Head) in Other Transactions */
  code: string
  name: string
  rows: T[]
}

export type DayBookSection<T> = {
  key: DayBookCategory
  title: string
  groups: DayBookSchemeGroup<T>[]
}

/**
 * Groups lines Category → Scheme (Borrowings / Investments: Subhead; Sundry Debtors / Creditors:
 * ledger; Other Transactions: posted GL / Parent Head), keeping the order the lines arrive in. Categories with no lines are left
 * out; the result follows DAY_BOOK_CATEGORIES order. Lines of a module with no scheme / subhead
 * reference go to "Others / Unmapped".
 */
export function groupDayBookLines<T extends DayBookLineRow>(rows: T[]): DayBookSection<T>[] {
  const byCat = new Map<DayBookCategory, Map<string, DayBookSchemeGroup<T>>>()
  for (const r of rows) {
    const cat = normaliseCategory(r.category)
    let groups = byCat.get(cat)
    if (!groups) byCat.set(cat, (groups = new Map()))

    let key: string
    let name: string
    if (cat === "OTHER") {
      key = String(r.group_code ?? r.accountcode ?? "")
      name = r.group_name || r.accountname || "Unmapped Accounts"
    } else {
      const sid = r.scheme_id == null || String(r.scheme_id).trim() === "" ? "" : String(r.scheme_id).trim()
      key = sid
      const fallback = SUBHEAD_CATEGORIES.includes(cat) ? `Subhead ${sid}`
        : LEDGER_CATEGORIES.includes(cat) ? `Ledger ${sid}`
        : `Scheme ${sid}`
      name = sid ? String(r.scheme_name ?? "").trim() || fallback : UNMAPPED_SCHEME
    }
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { code: key, name, rows: [] }))
    g.rows.push(r)
  }

  const out: DayBookSection<T>[] = []
  for (const c of DAY_BOOK_CATEGORIES) {
    const groups = byCat.get(c.key)
    if (!groups) continue
    const list = Array.from(groups.values())
    // "Others / Unmapped" is always the last scheme / subhead of a module
    if (c.key !== "OTHER") list.sort((a, b) => Number(a.code === "") - Number(b.code === ""))
    out.push({ key: c.key, title: c.title, groups: list })
  }
  return out
}

function normaliseCategory(v: unknown): DayBookCategory {
  const s = String(v ?? "").toUpperCase()
  return DAY_BOOK_CATEGORIES.some((c) => c.key === s) ? (s as DayBookCategory) : "OTHER"
}
