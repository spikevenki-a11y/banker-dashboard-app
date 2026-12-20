import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { parseSelectedBatch, validateSelectedBatch, BatchValidationError } from "@/lib/validate-batch"
import { getSession } from "@/lib/auth/session"
import { getMemberNotActiveError } from "@/lib/member-closure"

export async function POST(req: Request) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const client = await pool.connect()
  try {
    const branchId = session.branch

    const {
      membership_no,
      deposit_amount,
      interest_rate,
      opening_date,
      period_years,
      nominee_name,
      nominee_relation,
      locker_id,
      voucher_type,
      selected_batch,
      narration,
      already_allocated,
    } = await req.json()

    if (!membership_no || !deposit_amount || !opening_date) {
      return NextResponse.json(
        { error: "membership_no, deposit_amount, and opening_date are required" },
        { status: 400 }
      )
    }

    if (!voucher_type || !["CASH", "TRANSFER"].includes(voucher_type)) {
      return NextResponse.json({ error: "Valid voucher_type (CASH/TRANSFER) is required" }, { status: 400 })
    }

    await client.query("BEGIN")

    // A closed (or otherwise inactive) member can't open new accounts; the share lock
    // keeps a Member Closure from running at the same time
    const memberErr = await getMemberNotActiveError(client, membership_no, { lock: true })
    if (memberErr) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: memberErr }, { status: 400 })
    }

    // Generate account number: branch(3) + "06" + seq(6) = 11 chars
    const seqResult = await client.query(
      `SELECT MAX(account_number )  + 1 AS next_seq
       FROM locker_deposits WHERE branch_id = $1`,
      [branchId]
    )
    const nextSeq = seqResult.rows[0].next_seq
    // const accountNumber = `${String(branchId).padStart(3, "0")}06${String(nextSeq).padStart(6, "0")}`
    const accountNumber = nextSeq

    // Calculate expiry date
    const years = Number(period_years) || 1
    const openDate = new Date(opening_date)
    openDate.setFullYear(openDate.getFullYear() + years)
    const expiryDate = openDate.toISOString().split("T")[0]

    // Validate the selected locker. The row lock (FOR UPDATE) makes concurrent requests for
    // the same locker queue up, so only one of them can allocate it.
    let locker: { id: string; locker_no: string; status: string; annual_rent: string } | null = null
    let preAllocatedAssignmentId: string | null = null
    if (locker_id) {
      const { rows: lockerRows } = await client.query(
        `SELECT l.id, l.locker_no, l.status, lt.annual_rent
         FROM lockers l
         JOIN locker_types lt ON lt.locker_type_id = l.locker_type_id
         WHERE l.id = $1 AND l.branch_id = $2
         FOR UPDATE OF l`,
        [locker_id, branchId]
      )
      if (lockerRows.length === 0) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Selected locker was not found in this branch" }, { status: 404 })
      }
      locker = lockerRows[0]

      // A locker can back only one active deposit account
      const { rows: linkedDeposits } = await client.query(
        `SELECT account_number FROM locker_deposits
         WHERE locker_id = $1 AND status = 'ACTIVE'
         LIMIT 1`,
        [locker_id]
      )
      if (linkedDeposits.length > 0) {
        await client.query("ROLLBACK")
        return NextResponse.json(
          { error: `Locker ${locker!.locker_no} is already linked to deposit account ${linkedDeposits[0].account_number}` },
          { status: 409 }
        )
      }

      const { rows: activeAssignments } = await client.query(
        `SELECT id, membership_no FROM locker_assignments
         WHERE locker_id = $1 AND status = 'ACTIVE'`,
        [locker_id]
      )

      if (already_allocated) {
        // Allocation wizard: /api/lockers/allocate has already allocated the locker. Check
        // that the allocation is real and belongs to this member before trusting it.
        const own = activeAssignments.find((a) => String(a.membership_no) === String(membership_no))
        if (locker!.status !== "ALLOCATED" || !own) {
          await client.query("ROLLBACK")
          return NextResponse.json(
            { error: `Locker ${locker!.locker_no} is not allocated to member ${membership_no}` },
            { status: 409 }
          )
        }
        preAllocatedAssignmentId = own.id
      } else if (locker!.status !== "AVAILABLE" || activeAssignments.length > 0) {
        await client.query("ROLLBACK")
        return NextResponse.json(
          { error: `Locker ${locker!.locker_no} is not available (status: ${locker!.status})` },
          { status: 409 }
        )
      }
    }

    // Insert locker deposit
    const depositResult = await client.query(
      `INSERT INTO locker_deposits (
         account_number, branch_id, membership_no, locker_id,
         deposit_amount, interest_rate, opening_date, period_years, expiry_date,
         nominee_name, nominee_relation, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'ACTIVE')
       RETURNING id, account_number`,
      [
        accountNumber,
        branchId,
        membership_no,
        locker_id || null,
        Number(deposit_amount),
        Number(interest_rate) || 0,
        opening_date,
        years,
        expiryDate,
        nominee_name?.trim() || null,
        nominee_relation || null,
      ]
    )

    // Allocate the locker to the member in the same transaction as the deposit, using the
    // same records as /api/lockers/allocate. Any failure here rolls the deposit back too.
    let assignmentId: string | null = null
    if (locker) {
      if (preAllocatedAssignmentId) {
        // Wizard path: keep its assignment and record the real deposit amount on it
        await client.query(
          `UPDATE locker_assignments SET deposit_amount = $1, updated_at = NOW() WHERE id = $2`,
          [Number(deposit_amount), preAllocatedAssignmentId]
        )
        assignmentId = preAllocatedAssignmentId
      } else {
        const { rows: [assignment] } = await client.query(
          `INSERT INTO locker_assignments
             (locker_id, membership_no, assigned_date, expiry_date, annual_rent, deposit_amount, created_by, branch_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [locker.id, membership_no, opening_date, expiryDate, locker.annual_rent, Number(deposit_amount), session.userId, branchId]
        )
        assignmentId = assignment.id

        // Conditional update guards against the status changing under us
        const { rowCount } = await client.query(
          `UPDATE lockers SET status = 'ALLOCATED' WHERE id = $1 AND status = 'AVAILABLE'`,
          [locker.id]
        )
        if (rowCount !== 1) throw new Error(`Locker ${locker.locker_no} could not be allocated`)

        await client.query(
          `INSERT INTO locker_assignment_history
             (locker_id, membership_no, assigned_date, annual_rent, deposit_amount, action, performed_by, branch_id)
           VALUES ($1, $2, $3, $4, $5, 'ASSIGNED', $6, $7)`,
          [locker.id, membership_no, opening_date, locker.annual_rent, Number(deposit_amount), session.userId, branchId]
        )
      }
    }

    /* --- GL Batch ID --- */
    let batchId = 0
    const selectedBatchId = parseSelectedBatch(selected_batch)
    if (selectedBatchId > 0) {
      batchId = (await validateSelectedBatch(client, selectedBatchId, session)).batch_id
    } else {
      const { rows: [batch] } = await client.query(
        `UPDATE gl_batch_sequences SET last_batch_id = last_batch_id + 1 WHERE branch_id = $1 RETURNING last_batch_id`,
        [branchId]
      )
      batchId = batch.last_batch_id
    }

    /* --- Voucher No --- */
    let voucherNo = 0
    if (selectedBatchId === 0) {
      const { rows: [voucher] } = await client.query(
        `INSERT INTO voucher_sequences (branch_id, business_date, last_voucher_no)
         VALUES ($1, $2, 1)
         ON CONFLICT (branch_id, business_date)
         DO UPDATE SET last_voucher_no = voucher_sequences.last_voucher_no + 1
         RETURNING last_voucher_no`,
        [branchId, opening_date]
      )
      voucherNo = voucher.last_voucher_no
    } else {
      const { rows: [lvo] } = await client.query(
        `SELECT voucher_id FROM gl_batches WHERE branch_id = $1 AND batch_id = $2`,
        [branchId, batchId]
      )
      voucherNo = lvo.voucher_id
    }

    /* --- GL Batch record --- */
    if (selectedBatchId === 0) {
      await client.query(
        `INSERT INTO gl_batches (business_date, branch_id, batch_id, voucher_id, voucher_type, maker_id, status)
         VALUES ($1,$2,$3,$4,$5,$6,'PENDING')`,
        [opening_date, branchId, batchId, voucherNo, voucher_type, session.userId]
      )
    }

    const txnNarration = narration || "Locker Deposit Opening"
    const lockerDepositGl = 12203000

    /* --- GL Lines: DR Cash (CASH only) --- */
    if (voucher_type === "CASH") {
      await client.query(
        `INSERT INTO gl_batch_lines (branch_id, batch_id, business_date, accountcode, ref_account_id, debit_amount, credit_amount, voucher_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9)`,
        [branchId, batchId, opening_date, 23100000, "0", Number(deposit_amount), voucherNo, txnNarration, session.userId]
      )
    }

    /* --- GL Lines: CR Locker Deposit GL --- */
    await client.query(
      `INSERT INTO gl_batch_lines (branch_id, batch_id, business_date, accountcode, ref_account_id, debit_amount, credit_amount, voucher_id, narration, created_by)
       VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9)`,
      [branchId, batchId, opening_date, lockerDepositGl, depositResult.rows[0].account_number, Number(deposit_amount), voucherNo, txnNarration, session.userId]
    )

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      account_number: depositResult.rows[0].account_number,
      deposit_id: depositResult.rows[0].id,
      expiry_date: expiryDate,
      locker_assigned: !!locker,
      locker_id: locker?.id ?? null,
      locker_no: locker?.locker_no ?? null,
      assignment_id: assignmentId,
      voucher_no: voucherNo,
      batch_id: batchId,
    })
  } catch (error: any) {
    await client.query("ROLLBACK")
    if (error instanceof BatchValidationError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("Error creating locker deposit:", error)
    return NextResponse.json({ error: "Failed to create locker deposit: " + error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
