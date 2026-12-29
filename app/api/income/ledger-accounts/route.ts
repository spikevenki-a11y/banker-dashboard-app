import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/connection/db"

export async function GET(){

  try {
    const session = await getSession()
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const branchId = session.branch
    const userId = session.userId

    

    // Every ledger at any depth under Other Incomes (32000000), with the head it sits under.
    // is_heading marks ledgers that have their own sub-ledgers: accounts belong to the sub-ledgers.
    // UNION (not UNION ALL) also stops the recursion if the parent links ever form a loop.
    const ledger_accounts = await pool.query(
      `WITH RECURSIVE income_tree AS (
         SELECT accountcode, accountname, isledger, parentaccountcode
           FROM chart_of_accounts
          WHERE branch_id = $1 AND parentaccountcode = 32000000
         UNION
         SELECT c.accountcode, c.accountname, c.isledger, c.parentaccountcode
           FROM chart_of_accounts c
           JOIN income_tree t ON c.parentaccountcode = t.accountcode
          WHERE c.branch_id = $1
       )
       SELECT t.accountcode, t.accountname,
              (SELECT MIN(p.accountname) FROM chart_of_accounts p
                WHERE p.branch_id = $1 AND p.accountcode = t.parentaccountcode) AS groupname,
              EXISTS (SELECT 1 FROM chart_of_accounts c
                       WHERE c.branch_id = $1 AND c.parentaccountcode = t.accountcode) AS is_heading
         FROM income_tree t
        WHERE t.isledger = '1'
        ORDER BY t.parentaccountcode, t.accountcode`,
        [branchId]
    )

    return NextResponse.json({ 
      success: true, 
      accounts: ledger_accounts.rows 
    })
  } catch (error: any) {
    console.error("Income GET Ledger Accounts error:", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

}
