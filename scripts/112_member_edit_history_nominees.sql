-- =========================================================
-- MEMBER EDIT HISTORY — NOMINEES
-- Members → View Member → Edit Member → Nominees (add / edit / remove nominees).
-- (run after 076_member_edit_history.sql; run BEFORE deploying the code that uses it)
--
-- member_edit_history.section had a CHECK allowing only the four profile tabs
-- ('personal', 'address', 'kyc', 'membership'). Nominee changes are recorded with
-- section = 'nominees' (one row per nominee added / modified / removed, previous and
-- updated details in old_value / new_value), so the CHECK gets that value too.
--
-- Existing history rows are not touched, and the append-only trigger stays in place.
-- Safe to run more than once: the section CHECK is dropped (whatever its name) and
-- created again with the same definition.
-- =========================================================

BEGIN;

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'member_edit_history'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%section%'
  LOOP
    EXECUTE format('ALTER TABLE member_edit_history DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE member_edit_history
  ADD CONSTRAINT member_edit_history_section_check
  CHECK (section IN ('personal', 'address', 'kyc', 'membership', 'nominees'));

COMMIT;

-- Check (expect one row whose definition includes 'nominees'):
-- SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
-- WHERE conrelid = 'member_edit_history'::regclass AND contype = 'c';
