-- Property securities (Land = 1, Building = 2): Patta No and Maximum Sanction Amount.
--   max_sanction_amount = land_area_acres × guideline_value (per acre), worked out by the
--   applications API when the application is saved. Existing rows stay NULL.
ALTER TABLE security_property_details
  ADD COLUMN IF NOT EXISTS patta_no VARCHAR(50),
  ADD COLUMN IF NOT EXISTS max_sanction_amount NUMERIC(18,2)
    CHECK (max_sanction_amount IS NULL OR max_sanction_amount >= 0);
