-- 089_report_bot_round2.sql — report bot update (Dec 2026). Safe to re-run.

-- 1. Which branch added a phrase. An all-branch phrase (branch_id NULL) can now only be
--    removed by the branch that added it (seed phrases: by any admin).
ALTER TABLE report_bot_phrases ADD COLUMN IF NOT EXISTS created_branch_id BIGINT;

-- 2. More starter phrases (Tamil Nadu co-operative wording). Built-in Tamil / Tanglish words
--    live in lib/report-bot/vocabulary.ts; these are the bank-specific ones you may want to change.
INSERT INTO report_bot_phrases (branch_id, phrase, kind, rewrite_to, dataset, field, op, value, created_by)
SELECT v.* FROM (VALUES
  (NULL::bigint, 'big borrowers',   'value',   NULL::varchar, 'loans'::varchar, 'outstanding'::varchar, '>'::varchar, '500000'::varchar, 'seed'),
  (NULL,         'small loans',     'value',   NULL,          'loans',    'outstanding',   '<',  '50000',    'seed'),
  (NULL,         'doubtful',        'value',   NULL,          'loans',    'overdue_bucket','=',  'Above 1 year','seed'),
  (NULL,         'standard assets', 'value',   NULL,          'loans',    'npa_status',    '=',  'STANDARD', 'seed'),
  (NULL,         'big depositors',  'value',   NULL,          'deposits', 'balance',       '>',  '500000',   'seed'),
  (NULL,         'women members',   'value',   NULL,          'members',  'gender',        'ILIKE', 'F%',    'seed'),
  (NULL,         'female members',  'value',   NULL,          'members',  'gender',        'ILIKE', 'F%',    'seed'),
  (NULL,         'male members',    'value',   NULL,          'members',  'gender',        'ILIKE', 'M%',    'seed'),
  (NULL,         'farmers',         'value',   NULL,          'members',  'occupation',    'ILIKE', '%FARM%', 'seed')
) v(branch_id, phrase, kind, rewrite_to, dataset, field, op, value, created_by)
WHERE NOT EXISTS (SELECT 1 FROM report_bot_phrases p WHERE p.phrase = v.phrase AND p.branch_id IS NULL);
