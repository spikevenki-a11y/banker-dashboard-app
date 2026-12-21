import { getSession } from "@/lib/auth/session"
import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { DEPOSIT_STATUS } from "@/lib/deposit-account-status"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { getMemberNotActiveError } from "@/lib/member-closure"
import { cleanNominees, depositNomineeAccountKey, saveSavingsNominees } from "@/lib/savings-nominees"
import { findCategory } from "@/lib/deposit-scheme-categories"
import { computeTermMaturity, findApplicablePolicy, memberAgeOn, termPeriod, type AppliedPolicy } from "@/lib/fd-interest-policy"
import { payoutFrequencyOptions } from "@/lib/fd-interest-chart"
import { chartForDeposit, storeOpeningSchedule } from "@/lib/fd-interest-schedule-db"

export async function POST(req: Request) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const client = await pool.connect()

  try {
    const branchId = session.branch
    const userId = session.userId
    const businessDate: string = session.businessDate

    const {
      membership_no,
      scheme_id,
      deposit_type,
      deposit_amount,
      period_months,
      period_days,
      account_open_date,
      rate_of_interest,
      auto_renewal,
      renewal_period_months,
      renewal_period_days,
      renewal_with_interest,
      interest_payout_frequency,
      interest_calc_method,
      premature_penal_rate,
      tds_applicable,
      nominee_name,
      nominee_relation,
      nominees,
      // RD specific
      installment_amount,
      installment_frequency,
      number_of_installments,
      penal_rate,
      // Category the account is being opened under (Locker / TD Non-Cumulative / ...)
      category,
    } = await req.json()

    if (!membership_no || !scheme_id || !deposit_type || !account_open_date) {
      return NextResponse.json(
        { error: "Membership number, scheme, deposit type, and opening date are required" },
        { status: 400 }
      )
    }

    const dayendErr = await checkDayEndRestriction(branchId, businessDate)
    if (dayendErr) return dayendErr

    await client.query("BEGIN")

    // A closed (or otherwise inactive) member can't open new accounts; the share lock
    // keeps a Member Closure from running at the same time
    const memberErr = await getMemberNotActiveError(client, membership_no, { lock: true })
    if (memberErr) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: memberErr }, { status: 400 })
    }

    // Get scheme details
    const schemeResult = await client.query(
      `SELECT * FROM deposit_schemes WHERE scheme_id = $1 AND branch_id = $2 AND scheme_status = 'ACTIVE'`,
      [scheme_id, branchId]
    )

    if (schemeResult.rows.length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Invalid or inactive scheme" }, { status: 400 })
    }

    const scheme = schemeResult.rows[0]

    // A category-specific opening screen may only open schemes of that category
    if (category !== undefined && category !== null && category !== "") {
      const wanted = findCategory(category)
      if (!wanted || Number(scheme.category_id) !== wanted.id) {
        await client.query("ROLLBACK")
        return NextResponse.json(
          { error: `Scheme ${scheme.scheme_name} is not a ${wanted ? wanted.name : "valid category"} scheme.` },
          { status: 400 }
        )
      }
    }

    // Payout Frequency: stored with a term deposit; it decides compounding and the
    // interest chart. Same choices as the Create Deposit screen offers for this term.
    const payoutFrequency = String(interest_payout_frequency || "ON_MATURITY")
    if (
      deposit_type === "TERM" &&
      !payoutFrequencyOptions(scheme.period_unit, Number(period_months) || 0).some((o) => o.value === payoutFrequency)
    ) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "This payout frequency is not available for the selected scheme and period." }, { status: 400 })
    }

    // Generate account number: branch(3) + scheme(2) + seq(6) = 14 digits padded
    // Map deposit type to a code: T=10, R=20, P=30
    const typeCode = deposit_type === "T" ? "02" : deposit_type === "R" ? "02" : "02"
    const seqResult = await client.query(
      `SELECT COALESCE(MAX(accountnumber), 0) + 1 as next_num
       FROM deposit_account WHERE branch_id = $1`,
      [branchId]
    )
    const branchStr = String(branchId).padStart(3, "0")
    let seqNum = 1
    if(seqResult){
       seqNum = seqResult.rows[0].next_num > 0 ? seqResult.rows[0].next_num : 1
    }
   
    const accountNumber = Number(String(seqNum))
    // const accountNumber = Number(`${branchStr}${typeCode}${String(seqNum).padStart(6, "0")}`)
    console.log("accountnumber is : ",accountNumber)
    console.log("THE deposit_type is : ",deposit_type)

    // Calculate maturity
    let maturityDate = null
    let maturityAmount = null
    const amt = Number(deposit_amount) || 0
    const months = Number(period_months) || 0
    const days = Number(period_days) || 0
    let interest = Number(rate_of_interest) || Number(scheme.interest_rate) || 0

    // Fixed deposit: the interest policy in force for this scheme, opening date and
    // tenure decides the rate and rules (Settings → Interest Policy Configuration).
    // Without one, the scheme rate and the existing calculation apply as before.
    let appliedPolicy: AppliedPolicy | null = null
    // Age on the opening date and the category it gives; stored with the deposit
    let memberAgeAtOpening: number | null = null
    let interestCategory: "REGULAR" | "SENIOR_CITIZEN" | null = null
    if (deposit_type === "TERM" && amt > 0 && (months > 0 || days > 0)) {
      const { rows: dobRows } = await client.query(
        `SELECT TO_CHAR(c.date_of_birth, 'YYYY-MM-DD') AS dob
           FROM memberships m JOIN customers c ON c.customer_code = m.customer_code
          WHERE CAST(m.membership_no AS VARCHAR) = $1 AND m.branch_id = $2
          LIMIT 1`,
        [String(membership_no), branchId]
      )
      appliedPolicy = await findApplicablePolicy(client, {
        branchId,
        schemeId: Number(scheme_id),
        openDate: account_open_date,
        tenureDays: termPeriod(account_open_date, months, days).totalDays,
        dateOfBirth: dobRows[0]?.dob ?? null,
      })
      if (appliedPolicy) interest = appliedPolicy.interest_rate
      memberAgeAtOpening = memberAgeOn(dobRows[0]?.dob ?? null, account_open_date)
      interestCategory = appliedPolicy?.interest_category ?? "REGULAR"
    }

    if (deposit_type === "TERM" && amt > 0 && appliedPolicy) {
      const result = computeTermMaturity({
        principal: amt,
        annualRate: interest,
        openDate: account_open_date,
        months,
        days,
        compounding: appliedPolicy.compounding_frequency,
        // The policy's Interest Rounding Method, applied to the final interest only
        interestRounding: appliedPolicy.interest_rounding,
        // Compounding only for cumulative deposits (interest paid at maturity)
        cumulative: payoutFrequency === "ON_MATURITY",
      })
      maturityAmount = result.maturityAmount
      maturityDate = result.maturityDate
    } else if (deposit_type === "TERM" && amt > 0) {
      // Simple interest maturity calculation using real calendar month lengths
      // (28/29/30/31 days), rather than assuming every month is 30 days
      const openDate = new Date(account_open_date)
      const maturityDateObj = new Date(account_open_date)
      maturityDateObj.setMonth(maturityDateObj.getMonth() + months)
      maturityDateObj.setDate(maturityDateObj.getDate() + days)
      const totalDays = Math.round((maturityDateObj.getTime() - openDate.getTime()) / (1000 * 60 * 60 * 24))

      const interestEarned = (amt * interest * totalDays) / (365 * 100)
      // Nearest rounding: round to the nearest whole number (0.50 and above rounds up)
      maturityAmount = Math.round(amt + interestEarned)
      maturityDate = maturityDateObj.toISOString().split("T")[0]
    }
    console.log("the data is : ",branchId,
        scheme_id,
        deposit_type,
        accountNumber,
        membership_no,
        account_open_date,
        amt,
        interest,
        tds_applicable === true ? "Y" : (scheme.tds_applicable ? "Y" : "N"),
        userId,)

    // Insert deposit_account
    const accountResult = await client.query(
      `INSERT INTO deposit_account (
        branch_id, schemeid, deposittype, accountnumber, membership_no,
        valuedate, accountopendate, clearbalance, unclearbalance,
        rateofinterest, tdsapplicable, accountstatus,
        createdby, createddate,
        interest_policy_version_id, interest_policy_snapshot,
        interest_category, member_age_at_opening
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $6, 0, 0,
        $7, $8, $10,
        $9, CURRENT_DATE,
        $11, $12::jsonb,
        $13, $14
      ) RETURNING accountnumber`,
      [
        branchId,
        scheme_id,
        deposit_type,
        accountNumber,
        membership_no,
        account_open_date,
        interest,
        tds_applicable === true ? "Y" : (scheme.tds_applicable ? "Y" : "N"),
        userId,
        // Opened as Pending; becomes Active when the initial deposit is verified
        DEPOSIT_STATUS.PENDING,
        // The policy terms this deposit keeps, whatever later happens to the policy
        appliedPolicy?.version_id ?? null,
        appliedPolicy ? JSON.stringify(appliedPolicy) : null,
        interestCategory,
        memberAgeAtOpening,
      ]
    )

    // const accountId = accountResult.rows[0].id
    const acctNum  = accountResult.rows[0].accountnumber
    console.log("acctNum is ,",acctNum)

    // Insert type-specific details
    if (deposit_type === "TERM") {
      await client.query(
        `INSERT INTO term_deposit_details (
          id, accountnumber, depositamount, periodmonths, perioddays,
          maturitydate, maturityamount, autorenewalflag,
          periodmonthsforautorenewal, perioddaysforautorenewal,
          renewalwithinterest, penalrate
          , interest_payout_frequency
        ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          acctNum,
          amt,
          months,
          days,
          maturityDate,
          maturityAmount,
          auto_renewal === true ? "Y" : "N",
          Number(renewal_period_months) || 0,
          Number(renewal_period_days) || 0,
          renewal_with_interest === true ? "Y" : "N",
          appliedPolicy ? appliedPolicy.premature_penal_rate : Number(premature_penal_rate) || 0,
          payoutFrequency,
        ]
      )

      // Interest Calculation Chart: the same chart as on the Create Deposit screen,
      // stored with the deposit and fixed to its maturity amount
      if (amt > 0 && Number(interest) > 0 && maturityAmount !== null) {
        const chart = chartForDeposit({
          depositAmount: amt,
          rate: interest,
          openDate: account_open_date,
          months,
          days,
          maturityAmount,
          payoutFrequency,
          policySnapshot: appliedPolicy,
        })
        if (!chart) throw new Error("Could not build the interest calculation chart for this deposit")
        await storeOpeningSchedule(client, { branchId, accountNumber: acctNum, userId, payoutFrequency, chart })
      }
    } else if (deposit_type === "RECURRING") {
      const rdInstAmt = Number(installment_amount) || 0
      const rdInstNum = Number(number_of_installments) || months

      const openDate = new Date(account_open_date)
      openDate.setMonth(openDate.getMonth() + months)
      openDate.setDate(openDate.getDate() + days)
      maturityDate = openDate.toISOString().split("T")[0]

      // Calculate next installment date (1 month from opening for MONTHLY)
      const firstInstDate = new Date(account_open_date)
      if ((installment_frequency || "MONTHLY") === "MONTHLY") {
        firstInstDate.setMonth(firstInstDate.getMonth() + 1)
      } else {
        firstInstDate.setDate(firstInstDate.getDate() + 7)
      }

      await client.query(
        `INSERT INTO recurring_deposit_details (
          id, accountnumber, installment_amount, installment_frequency,
          numberofinstallments, numberofinstalmentspaid,
          nextinstalmentdate, maturitydate, penalrate
        ) VALUES (gen_random_uuid(), $1, $2, $3, $4, 0, $5, $6, $7)`,
        [
          acctNum,
          rdInstAmt,
          installment_frequency || "MONTHLY",
          rdInstNum,
          firstInstDate.toISOString().split("T")[0],
          maturityDate,
          Number(penal_rate) || 0,
        ]
      )

      // Generate rd_installment_details for each installment
      const freq = installment_frequency || "MONTHLY"
      for (let i = 1; i <= rdInstNum; i++) {
        const dueDate = new Date(account_open_date)
        if (freq === "MONTHLY") {
          dueDate.setMonth(dueDate.getMonth() + i)
        } else if (freq === "WEEKLY") {
          dueDate.setDate(dueDate.getDate() + i * 7)
        }

        await client.query(
          `INSERT INTO rd_installment_details (
            branch_id, accountnumber, installment_number, installment_amount,
            installment_due_date, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [branchId, acctNum, i, rdInstAmt, dueDate.toISOString().split("T")[0], userId]
        )
      }
    } else if (deposit_type === "PIGMY") {
      await client.query(
        `INSERT INTO pigmy_deposit_details (
          id, accountnumber, collection_frequency, minimum_daily_amount
        ) VALUES (gen_random_uuid(), $1, 'DAILY', $2)`,
        [acctNum, amt]
      )
    }

    // Insert opening transaction
    // await client.query(
    //   `INSERT INTO deposit_transactions (
    //     account_id, transaction_date, value_date, branch_id,
    //     transaction_type, narration,
    //     credit_amount, debit_amount, running_balance,
    //     status, created_by
    //   ) VALUES ($1, $2, $2, $3, 'OPENING', 'Deposit account opened', $4, 0, $4, 'ACTIVE', $5)`,
    //   [accountId, account_open_date, branchId, amt, userId]
    // )

    // Nominees (optional) — same rules as savings accounts: member nominees must be
    // active members of this branch, each needs a percentage, total exactly 100%.
    // The older single { nominee_name, nominee_relation } shape is still accepted.
    const nomineeList = cleanNominees(
      Array.isArray(nominees) ? nominees : nominee_name ? [{ name: nominee_name, relation: nominee_relation }] : []
    )
    if (nomineeList.length > 0) {
      const nomineeError = await saveSavingsNominees(client, {
        branchId,
        accountNumber: depositNomineeAccountKey(acctNum),
        holderMembershipNo: membership_no,
        businessDate: account_open_date || businessDate,
        nominees: nomineeList,
        requirePercentage: Array.isArray(nominees),
        requireTotal100: Array.isArray(nominees),
      })
      if (nomineeError) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: nomineeError }, { status: 400 })
      }
    }

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      account_number: acctNum,
      account_id: acctNum,
      maturity_date: maturityDate,
      maturity_amount: maturityAmount,
      deposit_amount: amt,
      installment_amount: deposit_type === "RECURRING" ? Number(installment_amount) || 0 : null,
      interest_rate: interest,
      interest_category: interestCategory,
      member_age_at_opening: memberAgeAtOpening,
      interest_policy: appliedPolicy
        ? { policy_name: appliedPolicy.policy_name, version_no: appliedPolicy.version_no, senior_citizen_applied: appliedPolicy.senior_citizen_applied }
        : null,
    })
  } catch (error: any) {
    await client.query("ROLLBACK")
    console.error("Error opening deposit account:", error)
    return NextResponse.json({ error: "Failed to open deposit account: " + error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
