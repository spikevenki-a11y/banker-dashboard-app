import type { PoolClient } from "pg"
import {
  CUSTOMER_AGE_SETTING_IDS,
  DEFAULT_CUSTOMER_AGE_LIMITS,
  limitsFromSettings,
  type CustomerAgeLimits,
} from "@/lib/customer-age"

// Customer age limits, stored in the Configuration module's config_settings table
// (section "customer_age", scripts/105_customer_age_limits.sql). Read on every request,
// so a change made by an administrator applies at once.

type Db = Pick<PoolClient, "query">

/** The configured limits; the defaults (18–120) when the rows are missing or invalid. */
export async function loadCustomerAgeLimits(db: Db): Promise<CustomerAgeLimits> {
  try {
    const { rows } = await db.query(
      `SELECT setting_id, value FROM config_settings WHERE setting_id = ANY($1::text[])`,
      [[CUSTOMER_AGE_SETTING_IDS.min, CUSTOMER_AGE_SETTING_IDS.max]],
    )
    return limitsFromSettings(Object.fromEntries(rows.map((r: any) => [r.setting_id, r.value])))
  } catch (err: any) {
    if (err?.code === "42P01") return { ...DEFAULT_CUSTOMER_AGE_LIMITS } // config tables not created
    throw err
  }
}

/** Saves validated limits (both rows, created if missing). Must run in the caller's transaction. */
export async function saveCustomerAgeLimits(db: Db, limits: CustomerAgeLimits): Promise<void> {
  await db.query(
    `INSERT INTO config_sections (id, title, description, icon, color, bg_color)
     VALUES ('customer_age', 'Customer Age Validation',
             'Minimum and maximum customer age accepted on Create Customer and Edit Member',
             'UserCog', 'text-amber-600', 'bg-amber-100')
     ON CONFLICT (id) DO NOTHING`,
  )
  const rows: [string, string, number][] = [
    [CUSTOMER_AGE_SETTING_IDS.min, "Minimum Customer Age", limits.min],
    [CUSTOMER_AGE_SETTING_IDS.max, "Maximum Customer Age", limits.max],
  ]
  for (const [id, label, value] of rows) {
    await db.query(
      `INSERT INTO config_settings (setting_id, section_id, label, value, type)
       VALUES ($1, 'customer_age', $2, $3, 'number')
       ON CONFLICT (setting_id) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
      [id, label, String(value)],
    )
  }
}
