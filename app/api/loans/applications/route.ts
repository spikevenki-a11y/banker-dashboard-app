import { getSession } from "@/lib/auth/session"
import {
  getEcDateError, getEcYearsError, calculateEcYears,
  calculatePropertyMaxSanctionAmount, PATTA_NO_MAX_LENGTH, PROPERTY_MAX_SANCTION_LIMIT,
} from "@/lib/land-security"
import { calculateAge, getSchemeAgeError } from "@/lib/member-age"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { calculateMaxSanctionAmount, getCurrentGoldGuideline } from "@/lib/gold-guideline"
import { getLoanSecurityError } from "@/lib/loan-security-value"
import { formatCurrency } from "@/lib/number-format"

// GET: Fetch all loan applications
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const branchId = session.branch

    const { searchParams } = new URL(request.url)
    const status = searchParams.get("status")
    const membershipNo = searchParams.get("membershipNo")
    const applicationId = searchParams.get("id")
    const includeSecurity = searchParams.get("include_security") === "true"
    const limit = parseInt(searchParams.get("limit") || "50")
    const offset = parseInt(searchParams.get("offset") || "0")
    const search = searchParams.get("search") || ""

    // If fetching single application with security details
    // if (applicationId && includeSecurity) {
    //   const { rows: securities } = await pool.query(
    //     `SELECT security_id, security_type, security_description, security_value, document_reference
    //      FROM loan_security_details WHERE loan_application_id = $1
    //      ORDER BY security_id`,
    //     [applicationId]
    //   )
    //   return NextResponse.json({ securities })
    // }

    let query = `
      SELECT 
        la.*,
        ls.sanction_id,
        ls.sanctioned_amount,
        ls.sanction_date,
        ls.interest_rate as sanctioned_interest_rate,
        ls.loan_tenure_months as sanctioned_tenure,
        ls.payment_amount as emi_amount,
        ls.sanction_status,
        ls.approved_by,
        ls.remarks as sanction_remarks,
        lscheme.scheme_name,
        lscheme.loan_type,
        lscheme.interest_rate as scheme_interest_rate,
        lscheme.minimum_period_months,
        lscheme.maximum_period_months,
        lscheme.loan_gl_account,
        COALESCE(lscheme.appraiser_charge_allowed, false) AS appraiser_charge_allowed,
        lscheme.appraiser_charge_code,
        -- Appraiser charge applies only to loans secured by Gold (security type 6)
        EXISTS (SELECT 1 FROM loan_securities sec
                 WHERE sec.loan_application_id = la.loan_application_id
                   AND sec.branch_id = la.branch_id
                   AND sec.security_type_id = 6) AS is_gold_security,
        m.customer_code,
        c.full_name as member_name,
        c.mobile_no,
        -- Purpose name from the master (la.loan_purpose holds the purpose_id); falls
        -- back to the stored value for older applications that saved the name itself
        COALESCE(
          (SELECT lpm.purpose_name FROM loan_purpose_master lpm
            WHERE CAST(lpm.purpose_id AS TEXT) = TRIM(CAST(la.loan_purpose AS TEXT))
            LIMIT 1),
          la.loan_purpose
        ) AS loan_purpose_name,
        -- Gold security cap (Guidelines Value per Gram × Net Weight); null when not gold
        (SELECT SUM(gd.max_sanction_amount)::float8
           FROM loan_securities sec
           JOIN security_gold_details gd ON gd.security_id = sec.id
          WHERE sec.loan_application_id = la.loan_application_id
            AND sec.branch_id = la.branch_id) AS gold_max_sanction_amount,
        (SELECT MAX(gd.guideline_value_per_gram)::float8
           FROM loan_securities sec
           JOIN security_gold_details gd ON gd.security_id = sec.id
          WHERE sec.loan_application_id = la.loan_application_id
            AND sec.branch_id = la.branch_id) AS gold_guideline_value_per_gram
      FROM loan_applications la
      LEFT JOIN loan_sanction_details ls ON la.loan_application_id = ls.loan_application_id and la.branch_id = ls.branch_id
      LEFT JOIN loan_schemes lscheme ON la.scheme_id = lscheme.scheme_id  and lscheme.branch_id = la.branch_id
      LEFT JOIN memberships m ON la.membership_no = CAST(m.membership_no AS VARCHAR)
      LEFT JOIN customers c ON m.customer_code = c.customer_code
      WHERE la.branch_id = $1
    `
    const params: any[] = [branchId]

    if (status && status !== "all") {
      params.push(status.toUpperCase())
      query += ` AND la.application_status = $${params.length}`
    }

    if (membershipNo) {
      params.push(membershipNo)
      query += ` AND la.membership_no = $${params.length}`
    }

    if (search) {
      params.push(`%${search}%`)
      const sIdx = params.length
      query += ` AND (c.full_name ILIKE $${sIdx} OR la.membership_no::text ILIKE $${sIdx} OR la.loan_application_id::text ILIKE $${sIdx})`
    }

    query += ` ORDER BY la.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`
    params.push(limit, offset)

    const { rows: applications } = await pool.query(query, params)

    let countQuery = `
      SELECT COUNT(*) as total
      FROM loan_applications la
      LEFT JOIN memberships m ON la.membership_no = CAST(m.membership_no AS VARCHAR)
      LEFT JOIN customers c ON m.customer_code = c.customer_code
      WHERE la.branch_id = $1
    `
    const countParams: any[] = [branchId]
    if (status && status !== "all") {
      countParams.push(status.toUpperCase())
      countQuery += ` AND la.application_status = $${countParams.length}`
    }
    if (membershipNo) {
      countParams.push(membershipNo)
      countQuery += ` AND la.membership_no = $${countParams.length}`
    }
    if (search) {
      countParams.push(`%${search}%`)
      const sIdx = countParams.length
      countQuery += ` AND (c.full_name ILIKE $${sIdx} OR la.membership_no::text ILIKE $${sIdx} OR la.loan_application_id::text ILIKE $${sIdx})`
    }

    const [{ rows: countResult }, { rows: statsRows }] = await Promise.all([
      pool.query(countQuery, countParams),
      pool.query(
        `SELECT
          COUNT(*) as total_count,
          COUNT(*) FILTER (WHERE application_status = 'PENDING') as pending_count,
          COUNT(*) FILTER (WHERE application_status = 'SANCTIONED') as sanctioned_count,
          COUNT(*) FILTER (WHERE application_status = 'ACTIVE') as active_count,
          COUNT(*) FILTER (WHERE application_status = 'OVERDUE') as overdue_count,
          COALESCE(SUM(applied_loan_amount), 0) as total_amount,
          COALESCE(SUM(applied_loan_amount) FILTER (WHERE application_status = 'PENDING'), 0) as pending_amount,
          COALESCE(SUM(applied_loan_amount) FILTER (WHERE application_status = 'SANCTIONED'), 0) as sanctioned_amount
         FROM loan_applications WHERE branch_id = $1`,
        [branchId]
      ),
    ])

    return NextResponse.json({
      applications,
      total: parseInt(countResult[0]?.total || "0"),
      stats: statsRows[0] || null,
    })
  } catch (error: any) {
    console.error("Failed to fetch loan applications:", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// POST: Create new loan application
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const client = await pool.connect()

  try {
    const branchId = session.branch
    const businessDate: string = session.businessDate
    const body = await request.json()

    const {
      membership_no,
      scheme_id,
      loan_amount,
      loan_purpose,
      application_date,
      tenure_months,
      guarantor_name,
      guarantor_membership_no,
      remarks,
      security,
    } = body

    if (!membership_no || !scheme_id || !loan_amount) {
      return NextResponse.json(
        { error: "Membership number, loan product, and amount are required" },
        { status: 400 }
      )
    }

    const dayendErr = await checkDayEndRestriction(branchId, businessDate)
    if (dayendErr) return dayendErr

    await client.query("BEGIN")

    // Verify membership exists and is active
    const { rows: members } = await client.query(
      `SELECT m.*, c.full_name, c.date_of_birth::text AS dob_text
       FROM memberships m 
       JOIN customers c ON m.customer_code = c.customer_code
       WHERE m.membership_no = $1 AND m.branch_id = $2 AND m.status = 'ACTIVE'
       FOR SHARE OF m`, // blocks a concurrent Member Closure until this application is saved
      [membership_no, branchId]
    )

    if (members.length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Invalid or inactive membership" }, { status: 400 })
    }

    // Verify loan scheme exists
    const { rows: schemes } = await client.query(
      `SELECT * FROM loan_schemes 
       WHERE scheme_id = $1 AND (branch_id = $2 OR branch_id = 23108001) AND scheme_status = 'ACTIVE'`,
      [scheme_id, branchId]
    )

    if (schemes.length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Invalid loan scheme" }, { status: 400 })
    }

    const scheme = schemes[0]

    // Member age (as of the application date) must fall within the scheme's age limits
    const ageAsOf = application_date || businessDate || new Date().toISOString().split('T')[0]
    const ageError = getSchemeAgeError(
      calculateAge(members[0].dob_text, ageAsOf),
      scheme.minimum_age,
      scheme.maximum_age,
      scheme.scheme_name
    )
    if (ageError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: ageError }, { status: 400 })
    }

    // Validate loan amount against scheme limits
    if (loan_amount < parseFloat(scheme.minimum_loan_amount) || 
        loan_amount > parseFloat(scheme.maximum_loan_amount)) {
      await client.query("ROLLBACK")
      return NextResponse.json({ 
        error: `Loan amount must be between ${formatCurrency(scheme.minimum_loan_amount)} and ${formatCurrency(scheme.maximum_loan_amount)}`
      }, { status: 400 })
    }

    // Loan amount applied must be less than the security amount
    const securityError = getLoanSecurityError(loan_amount, security)
    if (securityError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: securityError }, { status: 400 })
    }

    // Generate loan application ID
    const { rows: seqResult } = await client.query(
      `SELECT COALESCE(MAX(loan_application_id), 0) + 1 as next_id FROM loan_applications WHERE branch_id = $1`,
      [branchId]
    )
    const loanApplicationId = seqResult[0].next_id
    console.log("Generated loan application ID:", loanApplicationId)

    // Generate reference number
    const referenceNo = loanApplicationId

    // Insert loan application
    console.log("Inserting loan application data:", {
      loanApplicationId, branchId, application_date, membership_no,
      scheme_id, loan_purpose, loan_amount, referenceNo
    })
    await client.query(
      `INSERT INTO loan_applications (
        loan_application_id, branch_id, application_date, membership_no,
        scheme_id, loan_purpose, applied_loan_amount, reference_no,
        application_status, created_by, created_at, loan_tenure_months
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', $9, NOW(), $10)`,
      [
        loanApplicationId, branchId,
        application_date || new Date().toISOString().split('T')[0],
        membership_no, scheme_id, loan_purpose || '', loan_amount,
        // Loan tenure is set at Loan Sanction (loan_sanction_details.loan_tenure_months);
        // new applications leave it empty
        referenceNo, session.userId, Number(tenure_months) > 0 ? Number(tenure_months) : null,
      ]
    )

    // Personal Surety — surety must be another active member of this branch, with income and eligible amount
    let suretyCustomerCode: number | null = null
    if (Number(security?.security_type_id) === 13) {
      const suretyNo = String(security.surety_membership_no || "").trim()
      const annualIncome = Number(security.surety_annual_income)
      const eligibleAmount = Number(security.surety_eligible_security_amount)

      let suretyError = ""
      if (!suretyNo) suretyError = "Surety membership number is required"
      else if (suretyNo === String(membership_no)) suretyError = "Applicant cannot stand as their own surety"
      else if (!(annualIncome > 0)) suretyError = "Surety annual income must be greater than zero"
      else if (!(eligibleAmount > 0)) suretyError = "Surety eligible security amount must be greater than zero"

      if (!suretyError) {
        const { rows: suretyRows } = await client.query(
          `SELECT customer_code FROM memberships
           WHERE membership_no = $1 AND branch_id = $2 AND status = 'ACTIVE'`,
          [suretyNo, branchId]
        )
        if (suretyRows.length === 0) suretyError = "Surety must be an active member of this branch"
        else suretyCustomerCode = suretyRows[0].customer_code
      }

      if (suretyError) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: suretyError }, { status: 400 })
      }
    }

    // Land — EC period must be complete and in order, years must be a sensible whole number
    if (Number(security?.security_type_id) === 1) {
      // No. of Years EC Obtained is always derived from the EC period
      security.ec_years_obtained = calculateEcYears(security.ec_date_from, security.ec_date_to)
      const landError = getEcDateError(security.ec_date_from, security.ec_date_to)
        || getEcYearsError(security.ec_years_obtained)
      if (landError) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: landError }, { status: 400 })
      }
    }

    // Land / Building — Patta No (optional text) and Maximum Sanction Amount, which is always
    // worked out here as Land Area (Acres) × Guideline Value per Acre (never taken from the browser)
    if ([1, 2].includes(Number(security?.security_type_id))) {
      security.patta_no = String(security.patta_no ?? "").trim() || null
      security.max_sanction_amount =
        calculatePropertyMaxSanctionAmount(security.land_area_acres, security.guideline_value) || null
      const propertyError =
        security.patta_no && security.patta_no.length > PATTA_NO_MAX_LENGTH
          ? `Patta No must not exceed ${PATTA_NO_MAX_LENGTH} characters.`
          : security.max_sanction_amount && security.max_sanction_amount >= PROPERTY_MAX_SANCTION_LIMIT
            ? "Maximum Sanction Amount is too large. Please check Land Area (Acres) and Guideline Value per Acre."
            : ""
      if (propertyError) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: propertyError }, { status: 400 })
      }
    }

    // Persist security details if provided
    if (security?.security_type_id) {
      const secRefNo = `SEC-${branchId}-${loanApplicationId}-1`

      const { rows: secRows } = await client.query(
        `INSERT INTO loan_securities (
          branch_id, loan_application_id, security_type_id, security_ref_no,
          description, is_primary_security, assessed_value, valuation_date,
          security_status, verification_status, created_by, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING','PENDING',$9,NOW())
        RETURNING id`,
        [
          branchId, loanApplicationId, security.security_type_id, secRefNo,
          security.description || null,
          security.is_primary_security !== false,
          security.assessed_value || null,
          security.valuation_date || null,
          session.userId,
        ]
      )

      const securityId = secRows[0].id
      const typeId = Number(security.security_type_id)

      if (typeId === 6) {
        // Maximum Sanction Amount = Guidelines Value per Gram × Net Weight, using the
        // branch's current guidelines value (not the value sent by the browser)
        const guideline = await getCurrentGoldGuideline(client, branchId)
        if (!guideline) {
          await client.query("ROLLBACK")
          return NextResponse.json(
            { error: "The Gold Guidelines Value per Gram is not set. Please set it in Settings → Management → Gold Guidelines Value." },
            { status: 400 }
          )
        }
        // Net weight from the gold items when given (gross − disallowed), else the summary value
        const items: any[] = Array.isArray(security.gold_items) ? security.gold_items : []
        const netWeight = items.length > 0
          ? Math.max(0, items.reduce((s, i) => s + (Number(i.gross_weight_grams) || 0), 0)
              - items.reduce((s, i) => s + (Number(i.stone_weight_grams) || 0), 0))
          : Number(security.net_weight_grams) || 0
        const maxSanctionAmount = calculateMaxSanctionAmount(guideline.value_per_gram, netWeight)

        // Gold — summary record
        await client.query(
          `INSERT INTO security_gold_details (
            security_id, gold_form, purity_karat, number_of_items,
            gross_weight_grams, stone_weight_grams, net_weight_grams,
            packet_no, appraiser_name, appraiser_license_no, appraisal_date,
            gold_rate_per_gram, gold_rate_date, market_value, storage_location, created_at,
            guideline_value_per_gram, max_sanction_amount
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),$16,$17)`,
          [
            securityId,
            security.gold_form || 'ORNAMENTS',
            security.purity_karat || 22,
            security.number_of_items || null,
            security.gross_weight_grams || 0,
            security.stone_weight_grams || 0,
            security.net_weight_grams || 0,
            security.packet_no || null,
            security.appraiser_name || null,
            security.appraiser_license_no || null,
            security.appraisal_date || null,
            security.gold_rate_per_gram || null,
            security.gold_rate_date || null,
            security.market_value || null,
            security.storage_location || null,
            guideline.value_per_gram,
            maxSanctionAmount,
          ]
        )

        // Gold — individual items
        const goldItems: any[] = Array.isArray(security.gold_items) ? security.gold_items : []
        for (const item of goldItems) {
          await client.query(
            `INSERT INTO security_gold_items (
              security_id, item_seq, ornament_name, gold_form, purity_karat,
              number_of_pieces, gross_weight_grams, stone_weight_grams, net_weight_grams, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())`,
            [
              securityId,
              item.item_seq || 1,
              item.ornament_name,
              item.gold_form || 'ORNAMENTS',
              item.purity_karat || 22,
              item.number_of_pieces || 1,
              item.gross_weight_grams || 0,
              item.stone_weight_grams || 0,
              item.net_weight_grams || 0,
            ]
          )
        }
      } else if ([1, 2].includes(typeId)) {
        // Land / Building. Land (type 1) no longer stores property type, owner,
        // address, sqft areas or document type.
        const isLand = typeId === 1
        await client.query(
          `INSERT INTO security_property_details (
            security_id, property_type, ownership_type, survey_no, owner_name,
            address_line1, city, district, state, pincode,
            land_area_sqft, built_up_area_sqft, land_area_acres,
            registration_no, registration_date, document_type,
            guideline_value, market_value, encumbrance_cert_date,
            title_clear, legal_opinion_by, legal_opinion_date,
            ec_date_from, ec_date_to, vao_details, revenue_village, ec_years_obtained,
            patta_no, max_sanction_amount, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,NOW())`,
          [
            securityId,
            isLand ? null : (security.property_type || 'RESIDENTIAL'),
            security.ownership_type || 'OWNED',
            security.survey_no || null,
            isLand ? null : (security.owner_name || null),
            isLand ? null : (security.address_line1 || null),
            isLand ? null : (security.city || null),
            isLand ? null : (security.district || null),
            isLand ? null : (security.state_name || null),
            isLand ? null : (security.pincode || null),
            isLand ? null : (security.land_area_sqft || null),
            isLand ? null : (security.built_up_area_sqft || null),
            security.land_area_acres || null,
            security.registration_no || null,
            security.registration_date || null,
            isLand ? null : (security.document_type || null),
            security.guideline_value || null,
            security.market_value || null,
            isLand ? null : (security.encumbrance_cert_date || null),
            security.title_clear || null,
            security.legal_opinion_by || null,
            security.legal_opinion_date || null,
            isLand ? (security.ec_date_from || null) : null,
            isLand ? (security.ec_date_to || null) : null,
            isLand ? (security.vao_details || null) : null,
            isLand ? (security.revenue_village || null) : null,
            isLand && security.ec_years_obtained ? Number(security.ec_years_obtained) : null,
            security.patta_no,
            security.max_sanction_amount,
          ]
        )
      } else if (typeId === 7) {
        // Vehicle
        await client.query(
          `INSERT INTO security_vehicle_details (
            security_id, vehicle_type, registration_no, chassis_no, engine_no,
            manufacturer, model, year_of_manufacture, registration_date,
            rc_book_held, insurance_policy_no, insurance_expiry,
            purchase_price, current_market_value, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())`,
          [
            securityId,
            security.vehicle_type || 'FOUR_WHEELER',
            security.vehicle_registration_no || null,
            security.chassis_no || null,
            security.engine_no || null,
            security.manufacturer || null,
            security.model || null,
            security.year_of_manufacture || null,
            security.vehicle_registration_date || null,
            security.rc_book_held || false,
            security.insurance_policy_no || null,
            security.insurance_expiry || null,
            security.purchase_price || null,
            security.current_market_value || null,
          ]
        )
      } else if ([8, 12].includes(typeId)) {
        // Deposit / NSC / KVP
        await client.query(
          `INSERT INTO security_deposit_details (
            security_id, deposit_type, deposit_account_no, certificate_no,
            institution_name, deposit_amount, deposit_date,
            maturity_date, maturity_amount, interest_rate, lien_amount, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())`,
          [
            securityId,
            security.deposit_type || 'FD',
            security.deposit_account_no || null,
            security.certificate_no || null,
            security.institution_name || null,
            security.deposit_amount || 0,
            security.deposit_date || null,
            security.maturity_date || null,
            security.maturity_amount || null,
            security.deposit_interest_rate || null,
            security.lien_amount || null,
          ]
        )
      } else if (typeId === 10) {
        // Insurance
        await client.query(
          `INSERT INTO security_insurance_details (
            security_id, policy_no, policy_type, insurer_name, insured_name,
            sum_assured, surrender_value, surrender_value_date,
            premium_amount, premium_frequency, policy_start_date, policy_maturity_date,
            assignment_done, assignee_name, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())`,
          [
            securityId,
            security.policy_no || null,
            security.policy_type || 'LIFE',
            security.insurer_name || null,
            security.insured_name || null,
            security.sum_assured || null,
            security.surrender_value || null,
            security.surrender_value_date || null,
            security.premium_amount || null,
            security.premium_frequency || null,
            security.policy_start_date || null,
            security.policy_maturity_date || null,
            security.assignment_done || false,
            security.assignment_done ? (security.assignee_name || null) : null,
          ]
        )
      } else if (typeId === 13) {
        // Personal Surety (validated above)
        await client.query(
          `INSERT INTO personal_surety_details (
            loan_application_id, membership_no, surety_customer_code,
            surety_annual_income, surety_eligible_security_amount, created_at
          ) VALUES ($1,$2,$3,$4,$5,NOW())`,
          [
            loanApplicationId,
            String(security.surety_membership_no).trim(),
            suretyCustomerCode,
            Number(security.surety_annual_income),
            Number(security.surety_eligible_security_amount),
          ]
        )
      }
      // For types 3,4,5,9,11 — base loan_securities record is sufficient
    }

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      loan_application_id: loanApplicationId,
      reference_no: referenceNo,
      message: `Loan application ${referenceNo} created successfully`,
    })
  } catch (error: any) {
    await client.query("ROLLBACK")
    console.error("Failed to create loan application:", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  } finally {
    client.release()
  }
}

// DELETE: Delete a loan application (only pending)
export async function DELETE(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const client = await pool.connect()

  try {
    const branchId = session.branch
    const { searchParams } = new URL(request.url)
    const applicationId = searchParams.get("id")

    if (!applicationId) {
      return NextResponse.json({ error: "Application ID is required" }, { status: 400 })
    }

    await client.query("BEGIN")

    // Check if application exists and is pending
    const { rows: apps } = await client.query(
      `SELECT * FROM loan_applications WHERE loan_application_id = $1 AND branch_id = $2`,
      [applicationId, branchId]
    )

    if (apps.length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Application not found" }, { status: 404 })
    }

    if (apps[0].application_status !== 'PENDING') {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Only pending applications can be deleted" }, { status: 400 })
    }

    // Delete related records first
    await client.query(
      `DELETE FROM personal_surety_details WHERE loan_application_id = $1`,
      [applicationId]
    )

    await client.query(
      `DELETE FROM loan_security_details WHERE loan_application_id = $1`,
      [applicationId]
    )

    await client.query(
      `DELETE FROM loan_sanction_details WHERE loan_application_id = $1`,
      [applicationId]
    )

    await client.query(
      `DELETE FROM loan_applications WHERE loan_application_id = $1 AND branch_id = $2`,
      [applicationId, branchId]
    )

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      message: "Loan application deleted successfully"
    })
  } catch (error: any) {
    await client.query("ROLLBACK")
    console.error("Failed to delete loan application:", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
