-- 104: Guardian of a minor nominee (Membership > Enroll Member requires it when the nominee is under 18).
-- Safe to re-run.
ALTER TABLE nominee_details ADD COLUMN IF NOT EXISTS guardian_name VARCHAR(100);
