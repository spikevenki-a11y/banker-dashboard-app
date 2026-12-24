import { getSession } from "@/lib/auth/session"
import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { cleanNominees, MAX_SAVINGS_NOMINEES, saveSavingsNominees } from "@/lib/savings-nominees"
import { getMemberTypeError, loadBranchEnrollmentRules } from "@/lib/membership-enrollment-rules"

export async function POST(req: Request) {
  const u = await getSession()
  if (!u) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  // The share account's opening date is the bank business date; never fall back to the clock
  if (!u.businessDate) {
    return NextResponse.json({ error: "Business date not found. Please log in again." }, { status: 401 })
  }
  const {
    customer_code,
    member_type,
    board_resolution_number,
    board_resolution_date,
    ledger_folio_number,
    nominees,
    nominee_provided,
  } = await req.json()

  /* -------------------- NOMINEE PROVIDED? -------------------- */
  // Enroll Member sends the answer to "Nominee provided?" (YES / NO); with it the
  // enrollment nominee rules apply (lib/member-nominee-rules.ts). Requests without the
  // field (the quick-enroll dialogs) keep the earlier rules: nominees optional.
  const askedNominee = nominee_provided !== undefined
  const nomineeAnswer = String(nominee_provided ?? "").toUpperCase()
  if (askedNominee && nomineeAnswer !== "YES" && nomineeAnswer !== "NO") {
    return NextResponse.json({ error: "Select whether a nominee is provided." }, { status: 400 })
  }
  const nomineeInput = askedNominee && nomineeAnswer === "NO" ? [] : nominees
  if (nomineeAnswer === "YES") {
    const list = cleanNominees(nominees)
    if (list.length === 0) {
      return NextResponse.json({ error: "Add at least one nominee, or select No for \"Nominee provided?\"." }, { status: 400 })
    }
    if (Array.isArray(nominees) && nominees.length > MAX_SAVINGS_NOMINEES) {
      return NextResponse.json({ error: `At most ${MAX_SAVINGS_NOMINEES} nominees can be added.` }, { status: 400 })
    }
    if (Array.isArray(nominees) && list.length !== nominees.length) {
      return NextResponse.json({ error: "Every nominee needs a relationship and a name (or, for a member nominee, a Membership ID)." }, { status: 400 })
    }
  }

  /* -------------------- PERMISSION CHECK -------------------- */
  const { rowCount: perm } = await pool.query(
    `
    SELECT 1
    FROM users usr
    JOIN role_permissions rp ON rp.role = usr.role
    JOIN permissions p ON p.permission_code = rp.permission_code
    WHERE usr.id = $1
      AND p.permission_code = 'MEMBER_CREATE'
    `,
    [u.userId]
  )

  if (!perm) {
    return NextResponse.json({ error: "No permission" }, { status: 403 })
  }

  /* -------------------- BRANCH MEMBERSHIP TYPE RULE -------------------- */
  // Hierarchy level 2 branches may enroll Nominal Members only
  const rules = await loadBranchEnrollmentRules(pool, u.branch)
  const memberTypeError = getMemberTypeError(rules, member_type)
  if (memberTypeError) {
    return NextResponse.json({ error: memberTypeError }, { status: 400 })
  }

  /* -------------------- CUSTOMER CHECK -------------------- */
  const { rows: [cust] } = await pool.query(
    `SELECT customer_code FROM customers WHERE customer_code = $1`,
    [customer_code]
  )

  if (!cust) {
    return NextResponse.json({ error: "Customer not found" }, { status: 404 })
  }

  /* -------------------- ACTIVE MEMBERSHIP CHECK -------------------- */
  const { rowCount: dup } = await pool.query(
    `
    SELECT 1
    FROM memberships
    WHERE customer_code = $1
      AND branch_id = $2
      AND status = 'ACTIVE'
    `,
    [customer_code, u.branch]
  )

  if (dup) {
    return NextResponse.json(
      { error: "Active membership already exists in this branch" },
      { status: 409 }
    )
  }

  const client = await pool.connect()

  try {
    await client.query("BEGIN")

    /* -------------------- MEMBERSHIP TYPE LOGIC -------------------- */
    let membershipClass: "A" | "B"
    let prefix: string
    let seqColumn: string

    if (member_type === "member") {
      membershipClass = "A"
      prefix = "01"
      seqColumn = "a_last_number"
    } else {
      membershipClass = "B"
      prefix = "02"
      seqColumn = "b_last_number"
    }

    /* -------------------- SEQUENCE INCREMENT -------------------- */
    const { rows: [seq] } = await client.query(
      `
      UPDATE membership_sequences
      SET ${seqColumn} = ${seqColumn} + 1
      WHERE branch_id = $1
      RETURNING ${seqColumn}
      `,
      [u.branch]
    )

    if (!seq) {
      throw new Error("Membership sequence not initialized for branch")
    }

    const runningNo = String(seq[seqColumn]).padStart(5, "0")
    const membershipNo = `${u.branch}${prefix}${runningNo}`
    console.log(membershipNo)

    /* -------------------- INSERT MEMBERSHIP -------------------- */
    const { rows: [membership] } = await client.query(
      `
      INSERT INTO memberships (
        customer_code,
        branch_id,
        membership_class,
        member_type,
        membership_no,
        join_date,
        status,
        board_resolution_number,
        board_resolution_date,
        ledger_folio_number
      )
      VALUES ($1,$2,$3,'INDIVIDUAL',$4,$5,'ACTIVE',$6,$7,$8)
      RETURNING id
      `,
      [
        customer_code,
        u.branch,
        membershipClass,
        membershipNo,
        u.businessDate,
        board_resolution_number || null,
        board_resolution_date || null,
        ledger_folio_number || null,
      ]
    )

    const membershipId = membership.id

    /* -------------------- NOMINEES (optional) -------------------- */
    // Stored in nominee_details, linked by (branch_id, account_number = membership_no).
    // Same rules as savings accounts: member nominees must be active members of this
    // branch, every nominee needs a percentage, and the total must be exactly 100%.
    const nomineeList = cleanNominees(nomineeInput)
    if (nomineeList.length > 0) {
      const nomineeError = await saveSavingsNominees(client, {
        branchId: u.branch,
        accountNumber: membershipNo,
        holderMembershipNo: membershipNo,
        businessDate: u.businessDate,
        nominees: nomineeList,
        requirePercentage: true,
        requireTotal100: true,
        enrollRules: nomineeAnswer === "YES",
      })
      if (nomineeError) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: nomineeError }, { status: 400 })
      }
    }

    /* -------------------- CREATE SHARE MASTER (NO MONEY) -------------------- */
    await client.query(
      `
      INSERT INTO member_shares (
        branch_id,
        membership_id,
        membership_no,
        share_balance,
        status,
        share_opened_date
      )
      VALUES ($1,$2,$3,0,'ACTIVE',$4::date)
      `,
      [
        u.branch,
        membershipId,
        membershipNo,
        // Bank business date from the session, not the server clock
        u.businessDate
      ]
    )

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      membership_no: membershipNo,
      membership_id: membershipId,
      share_account_created: true
    })

  } catch (error) {
    await client.query("ROLLBACK")
    console.error("Membership create error:", error)

    return NextResponse.json(
      { error: "Failed to create membership" },
      { status: 500 }
    )
  } finally {
    client.release()
  }
}
