-- =========================================================
-- RENAME "CLAUDE BOT" TO "ASK GENIE" (display text only)
-- (run after 102_claude_bot.sql; can be run before or after deploying the code)
--
-- The permission descriptions shown in role management still read "Claude Bot".
-- This updates only their description text. Permission codes (CLAUDE_BOT_*),
-- role grants and all other data are unchanged.
-- Safe to run more than once: it only replaces the old wording where it is still there.
-- =========================================================

BEGIN;

UPDATE permissions
   SET description = REPLACE(description, 'Claude Bot', 'Ask Genie')
 WHERE permission_code IN (
         'CLAUDE_BOT_VIEW', 'CLAUDE_BOT_START', 'CLAUDE_BOT_SEND', 'CLAUDE_BOT_UPLOAD',
         'CLAUDE_BOT_HISTORY', 'CLAUDE_BOT_DELETE', 'CLAUDE_BOT_MANAGE_SETTINGS'
       )
   AND description LIKE '%Claude Bot%';

COMMIT;
