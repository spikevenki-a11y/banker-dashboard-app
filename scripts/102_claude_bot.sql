-- 102_claude_bot.sql — Claude Bot: a general assistant backed by the Anthropic API (Dec 2026).
-- A separate module from the Report Bot: it adds its own tables and permissions and
-- changes nothing that belongs to the Report Bot (report_bot_* tables, REPORT_* permissions).
-- Safe to re-run.

-- 1. Permissions. Admins have every permission without a grant (lib/auth/require-role.ts);
--    other roles see nothing of Claude Bot until a row in role_permissions grants it.
INSERT INTO permissions (permission_code, description)
SELECT v.code, v.description FROM (VALUES
  ('CLAUDE_BOT_VIEW',            'Claude Bot: open the Claude Bot page'),
  ('CLAUDE_BOT_START',           'Claude Bot: start a new conversation'),
  ('CLAUDE_BOT_SEND',            'Claude Bot: send messages'),
  ('CLAUDE_BOT_UPLOAD',          'Claude Bot: attach files to messages'),
  ('CLAUDE_BOT_HISTORY',         'Claude Bot: see, search and continue own conversations'),
  ('CLAUDE_BOT_DELETE',          'Claude Bot: delete or clear own conversations'),
  ('CLAUDE_BOT_MANAGE_SETTINGS', 'Claude Bot: configure model, limits and system instructions')
) v(code, description)
WHERE NOT EXISTS (SELECT 1 FROM permissions p WHERE p.permission_code = v.code);

-- Example grants (run the ones you want):
-- INSERT INTO role_permissions (role, permission_code) VALUES
--   ('manager', 'CLAUDE_BOT_VIEW'), ('manager', 'CLAUDE_BOT_START'), ('manager', 'CLAUDE_BOT_SEND'),
--   ('manager', 'CLAUDE_BOT_UPLOAD'), ('manager', 'CLAUDE_BOT_HISTORY'), ('manager', 'CLAUDE_BOT_DELETE')
-- ON CONFLICT DO NOTHING;

-- 2. Settings: one row. The API key is never stored in clear text: either it comes from the
--    server environment (ANTHROPIC_API_KEY), or an administrator saves it and it is kept
--    AES-256-GCM encrypted with a key that exists only in the server environment
--    (CLAUDE_BOT_SECRET). Only the last 4 characters are kept readable, for display.
CREATE TABLE IF NOT EXISTS claude_bot_settings (
  id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  model               TEXT,
  max_tokens          INTEGER  NOT NULL DEFAULT 16000 CHECK (max_tokens BETWEEN 256 AND 128000),
  effort              TEXT     CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max')),
  system_prompt       TEXT     NOT NULL DEFAULT '',
  streaming           BOOLEAN  NOT NULL DEFAULT true,
  refusal_fallback    BOOLEAN  NOT NULL DEFAULT true,
  max_file_mb         INTEGER  NOT NULL DEFAULT 5   CHECK (max_file_mb BETWEEN 1 AND 25),
  max_files           INTEGER  NOT NULL DEFAULT 5   CHECK (max_files BETWEEN 0 AND 10),
  history_messages    INTEGER  NOT NULL DEFAULT 20  CHECK (history_messages BETWEEN 2 AND 200),
  rate_per_minute     INTEGER  NOT NULL DEFAULT 10  CHECK (rate_per_minute BETWEEN 1 AND 120),
  rate_per_day        INTEGER  NOT NULL DEFAULT 200 CHECK (rate_per_day BETWEEN 1 AND 10000),
  retention_days      INTEGER  NOT NULL DEFAULT 180 CHECK (retention_days BETWEEN 0 AND 3650),
  request_timeout_sec INTEGER  NOT NULL DEFAULT 300 CHECK (request_timeout_sec BETWEEN 10 AND 3600),
  api_key_enc         TEXT,
  api_key_last4       TEXT,
  updated_by          UUID,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO claude_bot_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. Conversations, one owner each.
CREATE TABLE IF NOT EXISTS claude_bot_conversations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT 'New chat',
  model       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_claude_bot_conv_user_updated ON claude_bot_conversations (user_id, updated_at DESC, id);

-- 4. Messages. user_id is the conversation owner (copied so per-user queries need no join).
CREATE TABLE IF NOT EXISTS claude_bot_messages (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id     UUID NOT NULL REFERENCES claude_bot_conversations(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL,
  role                TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content             TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'stopped', 'error')),
  model               TEXT,
  stop_reason         TEXT,
  input_tokens        INTEGER,
  output_tokens       INTEGER,
  cache_read_tokens   INTEGER,
  -- reports run for this reply: title, plan, spec, headers, totals, row count, KYC level
  -- (never the rows themselves: they are fetched again from the database on "Run again")
  reports             JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- for databases where an earlier copy of this script was run
ALTER TABLE claude_bot_messages ADD COLUMN IF NOT EXISTS reports JSONB;
CREATE INDEX IF NOT EXISTS idx_claude_bot_msg_conv_created ON claude_bot_messages (conversation_id, created_at, id);

-- 5. Attachments of a user message. PDFs and images are kept as bytes (sent to Claude as
--    document / image blocks); TXT, CSV, DOCX and XLSX are kept as the extracted text.
CREATE TABLE IF NOT EXISTS claude_bot_attachments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id       UUID NOT NULL REFERENCES claude_bot_messages(id) ON DELETE CASCADE,
  conversation_id  UUID NOT NULL REFERENCES claude_bot_conversations(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL,
  file_name        TEXT NOT NULL,
  media_type       TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('pdf', 'image', 'text')),
  size_bytes       INTEGER NOT NULL,
  data             BYTEA,
  text_content     TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_claude_bot_att_message ON claude_bot_attachments (message_id);

-- 6. One row per call to the Anthropic API (retries included), for the per-user rate limit.
--    Kept apart from the conversations so deleting a chat does not reset the limit;
--    rows older than two days are removed automatically.
CREATE TABLE IF NOT EXISTS claude_bot_requests (
  id               BIGSERIAL PRIMARY KEY,
  user_id          UUID NOT NULL,
  conversation_id  UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_claude_bot_requests_user_created ON claude_bot_requests (user_id, created_at);

-- 7. Every database report Claude Bot ran (or refused), for audit and reconciliation.
--    The spec is stored with Aadhaar / PAN search values masked. Personal data shown
--    is also written to user_audit_logs (entity 'claude_bot').
CREATE TABLE IF NOT EXISTS claude_bot_report_runs (
  id               BIGSERIAL PRIMARY KEY,
  user_id          UUID NOT NULL,
  branch_id        BIGINT,
  conversation_id  UUID,
  source           TEXT NOT NULL,           -- tool name, or 'rerun' / 'export'
  spec             JSONB,
  status           TEXT NOT NULL,           -- OK · DENIED: … · ERROR: … · EXPORT: …
  row_count        INTEGER NOT NULL DEFAULT 0,
  kyc_level        TEXT,
  kyc_fields       TEXT[],
  purpose          TEXT,
  duration_ms      INTEGER,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_claude_bot_report_runs_user ON claude_bot_report_runs (user_id, created_at);
