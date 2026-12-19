-- 090_user_quick_actions.sql — each user's Dashboard → Quick Actions selection.
-- action_ids are QuickAction ids from lib/quick-actions.ts, in display order.
-- No row = the user follows the default quick actions ("Reset to Default" deletes the row).
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS user_quick_actions (
  user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  action_ids  TEXT[] NOT NULL DEFAULT '{}',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
