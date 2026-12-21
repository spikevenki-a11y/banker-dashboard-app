# CLAUDE.md — Banker Dashboard (ARDB Core Banking ERP)

This file tells Claude Code how to work in this repository. Read it fully before making changes.
It is the source of truth for conventions; when the code and this file disagree, raise it — don't guess.

---

## 1. What this project is

A multi-branch **core banking ERP for a Cooperative Agriculture & Rural Development Bank (ARDB / NCARDB, Tamil Nadu)**.
Staff use it daily to run real money: member enrolment and shares, savings, fixed/recurring deposits, loans
(apply → sanction → disbursement → collection), lockers, general-ledger vouchers with maker–checker verification,
day-end processing, statutory reports (Proformas, MIS, Day Book, Cash Book, Accounts Register) and two
reporting assistants (rule-based **Report Bot** and LLM-based **Claude Bot**).

**Treat every change as a change to a financial system of record.** Correctness, auditability and branch
isolation matter more than speed or elegance.

---

## 2. Tech stack

| Area | Choice |
|---|---|
| Framework | **Next.js 16** (App Router), **React 19**, TypeScript `strict` |
| Request gate | `proxy.ts` (Next 16's replacement for `middleware.ts`) |
| Database | PostgreSQL (Supabase-hosted) via **`pg` Pool, raw SQL — no ORM**. Pool in `lib/connection/db.ts` |
| Auth | `iron-session` encrypted cookie, bcrypt passwords, TOTP 2FA (`otplib`), WebAuthn (`@simplewebauthn`) |
| UI | Tailwind CSS v4, shadcn/ui on Radix (`components/ui/`), `lucide-react` icons, `recharts` |
| Forms / validation | `react-hook-form`, `zod` |
| Data fetching (client) | `fetch` + SWR |
| Documents | `exceljs` (Excel), `jspdf` + `html2canvas` (PDF), HTML print views in `lib/print/` |
| AI | `@anthropic-ai/sdk` — Claude Bot only (`lib/claude-bot/`) |
| Tests | **Vitest** (node environment), `*.test.ts` |
| Package manager | **pnpm** (lockfile committed — never use npm/yarn to add deps) |
| Deploy | GitHub Actions → SSH → `/usr/local/bin/deploy-ld` on an Ubuntu server, **on every push to `main`** |

---

## 3. Commands

```bash
pnpm install                 # install (respects pnpm-lock.yaml)
pnpm dev                     # local dev server on :3000 (needs .env, see §9)
pnpm build                   # production build
pnpm test                    # vitest run — whole suite
pnpm vitest run lib/money.test.ts          # one file
pnpm vitest run -t "banker's rounding"     # by test name
pnpm tsc --noEmit            # type-check (build does NOT do this — see §12)
npx tsx lib/report-bot/__tests__/run.ts    # Report Bot question harness (must stay 100%)
```

`pnpm lint` is currently **broken** (no ESLint installed or configured). Don't rely on it; don't "fix" it as a
side effect of another task.

---

## 4. Repository map

```
proxy.ts                    Global gate: session check, role policy, day-end write lock (runs on every request)
app/
  api/<module>/.../route.ts Route handlers (~240). One folder per module: loans, deposits, savings, share,
                            members, memberships, customers, fas, lockers, reports, admin, audit, auth, ...
  <module>/page.tsx         Client pages ("use client"), wrapped in <DashboardWrapper>
  <module>/_components/     Components private to that module
  bank-level/<ledger>/      GL-head modules (income, expenses, provisions, sundry-*, reserve-and-fund, ...)
                            — each has the same 4 components: account-opening-form, accounts-list,
                            transactions-list, view-account. Copy the pattern; don't invent a new one.
  reports/                  Report screens; driven by the Report Registry (lib/reports/registry*.ts)
  report-bot/, claude-bot/  The two reporting assistants (see §8)
components/
  ui/                       shadcn primitives + project inputs (amount-input, date-input, searchable-select)
  *.tsx                     Shared business components (member-search-dialog, account-summary-card, ...)
lib/
  connection/db.ts          The only pg Pool. Server-only.
  auth/                     session, require-role, role-access policy, live-role lookup, user-audit
  money.ts                  Integer-paise money arithmetic (MANDATORY for amounts — §6.1)
  number-format.ts          Indian lakh/crore formatting (display only)
  date-format.ts            DD-MM-YYYY display ↔ ISO storage
  financial-year.ts         Indian FY (1 April – 31 March)
  gl-voucher.ts             openGlVoucher / insertGlLine / lockOpenTransferBatch
  validate-batch.ts         Validates a user-selected open GL batch (branch, date, maker, PENDING)
  voucher-verification.ts   Verified-status rules shared by reports
  dayend-check.ts           Day-end lock state
  loan-*.ts                 EMI, schedule, dues, collection posting, rounding, reconciliation
  reports/, print/          Report data builders, Excel builders, print/PDF layouts
  report-bot/, claude-bot/  Bot engines (each has its own README.md — read it before touching)
  popup.ts                  App-wide replacement for alert()/confirm()
hooks/                      useAuth, useCustomerAgeRules, usePanIncomeLimit
scripts/NNN_*.sql           Hand-written SQL migrations (001 … 110) + check_*.sql diagnostics
SCHEMA_NOTES.md             Schema reality vs. migrations, join-key type traps — READ before writing SQL
zz-scratch-tests/           Ad-hoc tests needing a live DB; not part of the normal suite
```

Path alias: `@/` → repo root (`@/lib/money`, `@/components/ui/button`).

---

## 5. Architecture & data flow

### 5.1 Request lifecycle
1. **`proxy.ts`** runs first on every page and API request:
   - Public: `/`, `/login`, `/2fa`, and `/api/auth/*`. **Everything else is default-deny.**
   - Unseals the session cookie and checks absolute (8 h) and idle (30 min) timeouts.
   - Reads the user's **live role from the DB** (`getLiveUser`) and applies `canAccessPage` / `canAccessApi`
     from `lib/auth/role-access.ts`. Restricted roles (Auditor) are default-deny allow-lists.
   - Blocks all POST/PUT/PATCH/DELETE under `/api` with **423** while the branch's business date is in
     day-end or closed, except `DAYEND_EXEMPT_PREFIXES` and `DAYEND_EXEMPT_READONLY_POSTS`.
   - Fails **closed** (503) if the role or day-end lookup errors.
2. **Route handler** re-checks auth itself (defence in depth) — see §7.
3. Route opens a pg client, runs a **single transaction** for any write, returns JSON.
4. Client page renders with shadcn components, shows results via `popup` / inline state.

### 5.2 Session
`SessionData = { userId, fullName, role, branch, branch_name, businessDate }`.
**`branch` and `businessDate` come only from the session.** Never accept them from the request body, query
string or headers for scoping or posting. The business date is the bank's accounting date, not `new Date()`.

### 5.3 Posting model (GL, maker–checker)
Every financial transaction produces a GL voucher:
- `gl_batches` (header: branch, business_date, batch_id, voucher_id, voucher_type CASH|TRANSFER, maker_id, status)
- `gl_batch_lines` (debit/credit per account code, `ref_account_id`, narration)
- A module transaction row (e.g. `member_share_transactions`, `loan_transaction_details`) with `status='PENDING'`
  and `gl_batch_id` / `voucher_no`.

Status starts **PENDING**. A different user (checker) approves/rejects in **FAS → Verify Vouchers**; only then
do balances count as verified. Verified statuses = `VERIFIED_VOUCHER_STATUSES` in `lib/voucher-verification.ts`
(`COMPLETED`, plus legacy `APPROVED`/`PASSED`/`POSTED`). Use that constant — never re-list statuses inline.

Rules:
- Use `lib/gl-voucher.ts` helpers (`openGlVoucher`, `insertGlLine`) and `lib/validate-batch.ts` for
  user-selected batches. Older routes inline this SQL; don't copy that — call the helpers.
- **Debits must equal credits** within a voucher. Assert it before COMMIT.
- A user can add lines only to their **own PENDING batch for the same branch and business date**.
- A maker can never verify their own voucher.
- Batch and voucher numbers come from `gl_batch_sequences` / `voucher_sequences` inside the same transaction.
- GL account codes come from config tables (`config_share`, scheme tables, `chart_of_accounts`), never literals.

### 5.4 Day-end
`/api/fas/dayend/*` runs the day-end steps per branch and writes `dayend_log`. While a run is INITIATED /
IN_PROGRESS / FAILED the branch is write-locked; after COMPLETED, sessions on the old date are stale and must
re-login. Any new write endpoint is locked automatically by `proxy.ts`; if it is a read-only POST (search,
lookup, calculator), add it to `DAYEND_EXEMPT_READONLY_POSTS` deliberately — never to the prefix list by default.

### 5.5 Multi-branch
Almost every table is keyed by `branch_id`. Scheme IDs, batch IDs and voucher numbers **repeat across branches**.
Every query must filter on the session branch and every join must include `branch_id` where the table has it
(see `SCHEMA_NOTES.md` §2 for the exceptions and type traps).

---

## 6. Coding rules

### 6.1 Money — non-negotiable
- Do arithmetic in **integer paise** with `lib/money.ts`: `toPaise(row.amount)` on read, `parseAmountInput(body.amount)`
  on request input, `toSql(p)` for SQL params, `toRupees(p)` for JSON. Sum with `sum()`.
- **Never** do `a + b`, `a * rate`, `toFixed`, `Math.round` on rupee floats for anything that is stored, posted,
  or compared. Interest/EMI use the exact-fraction helpers and the scheme's `Rounding` mode.
- pg returns `NUMERIC` as a **string** — never compare it with `===` to a number or concatenate it.
- Note the rounding difference: PostgreSQL `ROUND()` is half-away-from-zero; `lib/money.ts` defaults to banker's
  rounding. Do rounding in one place (TypeScript), not split between SQL and TS.
- Display only via `formatCurrency` / `formatAmount` (`lib/number-format.ts`, Indian grouping `₹1,25,00,000.00`).

### 6.2 Dates
- Store and send ISO `YYYY-MM-DD`. Display `DD-MM-YYYY` via `lib/date-format.ts`. Never `new Date("YYYY-MM-DD")`
  for display (UTC shift) — use the helpers.
- Financial year = 1 April – 31 March (`lib/financial-year.ts`). "This year" in reports means FY unless stated.
- Transaction dates are the session `businessDate`, not the server clock.

### 6.3 SQL
- **Parameterized only** (`$1, $2 …`). Never interpolate user input into SQL. Dynamic identifiers (table, column,
  sort field) must come from a hard-coded whitelist/map in code — follow `lib/report-bot/builder.ts`.
- All multi-statement writes: `const client = await pool.connect()` → `BEGIN` → … → `COMMIT`, `ROLLBACK` in
  `catch`, `client.release()` in `finally`. Never leak a client.
- Lock rows you read-then-update (`SELECT … FOR UPDATE`) — balances, sequences, schedules.
- Read-only reporting: `BEGIN READ ONLY` + `SET LOCAL statement_timeout` (see Report/Claude Bot).
- `membership_no` is TEXT / BIGINT / NUMERIC in different tables — compare as `::text`. `savings_accounts.account_status`
  is mixed case — compare with `UPPER()`. Read `SCHEMA_NOTES.md` before any new join.
- Status values are UPPER_SNAKE strings (`PENDING`, `ACTIVE`, `SANCTIONED`, `OVERDUE`, `CLOSED`, `REJECTED`).

### 6.4 Migrations (`scripts/`)
- New file: next number, `scripts/111_short_description.sql` (no spaces in names).
- **PostgreSQL only** — no `NVARCHAR`, `GETDATE()`, `AUTO_INCREMENT`, `//` comments.
- Idempotent: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
  `ON CONFLICT DO NOTHING` for seed rows.
- Add indexes for new join/filter columns (`branch_id` first).
- There is no migration runner: scripts are applied manually on Supabase. State in the PR which scripts must be
  run and in what order. **Never run DDL/DML against a live database yourself.**
- If code needs a column, the migration that creates it must be in the same PR. Update `scripts/check_live_schema.sql`.

### 6.5 TypeScript & structure
- `strict` mode; no new `any` (use `unknown` + narrowing, or zod). No `@ts-ignore` without a comment saying why.
- Validate every request body with **zod** at the top of the handler; return 400 with a clear message.
- Keep business rules in **pure functions in `lib/`** (no DB, no Next APIs) so they can be unit-tested —
  e.g. `role-access.ts`, `loan-emi.ts`, `registry-core.ts`. Routes orchestrate; `lib/` decides.
- Server-only modules import `"server-only"`. Never import `lib/connection/db.ts` or `lib/auth/session.ts` from
  a `"use client"` file.
- Error responses: `{ error: string, code?: string }` with correct status (400 input, 401 no session,
  403 no permission, 404, 409 conflict/stale, 423 day-end lock, 500 unexpected). Don't leak SQL or stack traces.
- Remove debugging `console.log`. Never log amounts with member identifiers, Aadhaar/PAN, passwords, OTPs,
  session data or API keys. Use `console.error` with context for real failures.
- Match the surrounding file's style (2-space indent, double quotes, no semicolons in most files).
  Don't reformat files you aren't otherwise changing.

---

## 7. Security rules

1. **Every API route authenticates itself**, even though `proxy.ts` also does:
   ```ts
   const auth = await requirePermission("LOAN_SANCTION")   // or requireRole("admin")
   if (auth instanceof NextResponse) return auth
   const { session } = auth
   ```
   Prefer `requirePermission` (live role → `role_permissions`) for new endpoints; `getSession()` alone is only
   acceptable for genuinely any-logged-in-user reads.
2. **Branch isolation**: every read and write is filtered by `session.branch`. Fetching by ID alone
   (`WHERE id = $1`) is an IDOR bug — always add `AND branch_id = $2`.
3. **New pages/APIs and the Auditor role**: the Auditor is default-deny. If a new endpoint must be visible to
   auditors, add it explicitly (GET only) to `AUDITOR_POLICY` in `lib/auth/role-access.ts` and add a test in
   `role-access.test.ts`. The Audit module (`/audit`, `/api/audit`) is exclusive to Auditor + Admin.
4. **Maker–checker** must hold server-side; never trust a client flag for approval.
5. **KYC / PII**: Aadhaar, PAN, phone, address follow the levels in `lib/report-bot/access.ts`
   (none / masked / full, `REPORT_KYC_VIEW` / `REPORT_KYC_UNMASK`). Mask by default in lists, exports and prints.
6. **Audit trail**: user/role changes go through `logUserAdminEvent`; logins through the login log; posting
   is traceable via voucher trail. New sensitive actions need an audit write in the same transaction.
7. **Secrets** live only in `.env` / server env. Never commit `.env*`, keys, dumps, or `.claude/settings.local.json`.
   Never put a secret in a `NEXT_PUBLIC_*` variable. `SESSION_SECRET` must be ≥ 32 chars.
8. Redirect targets from query strings go through `lib/safe-redirect.ts`.
9. File uploads (customer documents, Claude Bot attachments): validate type and size server-side
   (`attachment-validate.ts` pattern); never serve user files from `public/`.
10. Claude Bot: Claude never writes SQL or sees the DB; scope is enforced in `scope.ts` before the API call.
    Don't loosen scope rules, the SELECT-only guard, or the row/timeout limits.
11. Don't weaken `proxy.ts` (public paths, exempt lists, fail-closed behaviour) without an explicit request.

---

## 8. Module notes

- **Loans**: outstanding/interest/penal come from the Loan Collection calculation (`lib/loan-dues-context.ts`,
  `loan-collection-dues.ts`), never `sanctioned − collected`. Schedule changes must keep
  `loan-schedule-reconcile` tests green.
- **Deposits**: account status codes are in `ref_account_status` (0 Pending … 11 Rejected) — use
  `lib/deposit-account-status.ts`, not magic numbers. FD interest rounding follows `fd-interest-policy.ts`.
- **Reports**: register new reports in the Report Registry (`scripts/107_*` tables + `lib/reports/registry-core.ts`).
  Each statutory report = `lib/reports/<name>.ts` (data) + `<name>-excel.ts` + `lib/print/print-<name>.ts`
  + `<name>.test.ts`. Reports count only verified vouchers unless the report says otherwise.
- **Report Bot** (`lib/report-bot/`): rule-based, no AI. Read its README. Every fix adds a case to
  `__tests__/questions.ts` first; the harness must stay 100 %.
- **Claude Bot** (`lib/claude-bot/`): separate module; reuses the report engine **read-only, one-way**
  (a test enforces that Report Bot never imports Claude Bot). Read its README.
- **Bank-level ledgers**: follow the existing four-component pattern per GL head.

---

## 9. Environment

Required in `.env` (never commit): `POSTGRES_URL` (pool), `DATABASE_URL`, `SESSION_SECRET`,
`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY` / `CLAUDE_BOT_SECRET` /
`CLAUDE_BOT_MODEL` (Claude Bot), `TZ` (should be `Asia/Kolkata`). Optional: `NEXT_PUBLIC_APP_VERSION`,
`NEXT_PUBLIC_RELEASE_NOTES_URL`. `lib/connection/db.ts` forces IPv4 resolution of the DB host.

---

## 10. UI / UX rules

- Users are branch staff on desktop browsers, often mid-queue with a customer. Optimise for **speed, keyboard
  use and zero ambiguity about money**.
- Build every page inside `<DashboardWrapper>`; compose from `components/ui/*` — don't add a new UI library or
  hand-roll a primitive that exists.
- Use theme tokens from `app/globals.css` (`--primary`, `--ardb-*`, `--chart-*`, sidebar tokens). No hard-coded
  hex colours in components. Light mode is primary; don't break `.dark`.
- **Amounts**: `<Input type="amount" />` (AmountInput) for entry, `formatCurrency` for display, right-aligned,
  tabular numbers in tables. **Dates**: the project `date-input`, shown DD-MM-YYYY.
- **Feedback**: `popup.success/error/warning/info` and `await popup.confirm({ onConfirm })` — never `alert()` /
  `confirm()` / `prompt()`. Every posting action needs a confirm step summarising amount, account and
  voucher type, and the button must be disabled while it runs (no double-posting).
- Show the generated **voucher / batch number** after a successful posting.
- Handle the 423 day-end response with its message; handle 401 by sending the user to login.
- Every data screen has loading (`loading.tsx` / skeleton), empty and error states.
- Look up members/accounts with the shared dialogs (`member-search-dialog`, `account-search-dialog`,
  `savings-account-search-dialog`) and summary cards — don't build new search UIs.
- Accessibility: labelled inputs (`<Label htmlFor>`), visible focus, Radix dialogs for modals, sufficient
  contrast, icons with `aria-label` when they're the only content.
- Labels and terminology follow banking usage already in the app (Membership No, Scheme, Sanction, Disbursement,
  Collection, Voucher, Narration). Some users type Tamil/Tanglish — don't strip non-ASCII input.
- Print layouts live in `lib/print/` and must keep the bank header/logo rules tested in `report-logo.test.ts`.

---

## 11. Testing

- Vitest, node environment, tests next to the code (`lib/x.ts` ↔ `lib/x.test.ts`).
- **Required tests** for any change to: money/interest/EMI/rounding, loan schedules & dues, role-access policy,
  voucher verification rules, report figures, Report Bot parsing, Claude Bot scope/guards.
- Test pure functions with exact expected values (paise, exact dates), including boundaries: zero, negative,
  x.xx5 ties, leap years, FY boundary (31-03 / 01-04), month-end EMI dates, inactive/closed accounts.
- For a bug fix, write the failing test first, then fix.
- Don't hit a real database in `pnpm test`. DB-dependent checks go in `zz-scratch-tests/` (or behind an env var)
  and are run manually.
- Never delete, skip or loosen an existing assertion to make a change pass. If a test is wrong, say so and why.

---

## 12. Known issues — current baseline (as of Dec 2026)

Know these so you don't mistake them for regressions — and don't "fix" them silently inside unrelated work:

- `next.config.mjs` has `typescript.ignoreBuildErrors: true`; `pnpm tsc --noEmit` reports **~37 errors**
  (mostly `app/members/page.tsx`, `app/fixed-deposits/accounts/page.tsx`). Rule: **don't add new type errors** —
  your touched files should type-check clean.
- `pnpm test`: ~930 passing; **1 known failure** (`lib/print/report-logo.test.ts` › cash book portrait header);
  `zz-scratch-tests/p26/*` fail without a live DB.
- `pnpm lint` has no ESLint installed/configured.
- Migrations don't replay cleanly on an empty DB and some live columns have no migration (`SCHEMA_NOTES.md` §4).
- Older routes (e.g. `app/api/share/deposit/route.ts`) inline GL SQL, log financial data with `console.log`,
  skip zod, and hard-code a cash GL code (`23100000`). Use the helpers in new code; refactor only when asked.
- `.claude/settings.local.json` and `tsconfig.tsbuildinfo` are committed; both should be in `.gitignore`.
- `app/layout.tsx` has `<AuthGuard>` commented out — protection relies on `proxy.ts` + route checks.

---

## 13. How Claude Code should work here

### Before coding
1. Restate the task and identify the **module, tables, GL impact and roles** involved.
2. Read the relevant route, `lib/` helpers, tests, and `SCHEMA_NOTES.md` / module README before editing.
3. For anything that posts money, changes balances, schedules, interest, day-end, roles/permissions, auth,
   or adds a migration: **propose a short plan and wait for approval** before writing code.
4. Search for an existing helper/component first (`grep -r` in `lib/` and `components/`). Reuse > rewrite.

### While coding
- Small, focused diffs. One concern per change. No drive-by refactors, renames or formatting sweeps.
- Follow §6–§7 exactly; when an existing file violates them, match it only where it's harmless (style), never for
  security or money handling.
- Add/adjust tests with the change (§11).
- Add dependencies only with `pnpm add`, only when clearly needed, and say why.

### Before saying "done" — checklist
- [ ] `pnpm vitest run <affected tests>` green, and the full `pnpm test` has no new failures
- [ ] `pnpm tsc --noEmit` shows no new errors in touched files
- [ ] Every new/changed route: auth check, zod validation, branch filter, transaction, no PII in logs
- [ ] Money via `lib/money.ts`; vouchers balance; status starts PENDING
- [ ] Day-end lock behaviour correct for new endpoints; Auditor policy updated only if intended
- [ ] Migration file added (if schema changed) and listed in the summary with run order
- [ ] UI: loading/empty/error states, popup confirm on postings, Indian number & DD-MM-YYYY formats
- [ ] Summary written: what changed, why, files touched, SQL to run, manual test steps, risks

### Never
- Push to or merge into **`main`** — it **deploys to production automatically**. Work on a branch and open a PR.
- Run SQL, scripts or `curl` that mutate a live/staging database, or read production customer data.
- Commit secrets, `.env*`, DB dumps, or customer data (including in test fixtures — use synthetic data).
- Disable auth, the day-end lock, maker–checker, branch filters, KYC masking or Claude Bot guards — even "temporarily".
- Edit `.github/workflows/` or `/usr/local/bin/deploy-ld` assumptions without an explicit request.
- Change already-applied migration files; write a new one instead.

### When unsure
Ask. A wrong guess in accounting logic costs more than a question. State assumptions explicitly in the summary.
