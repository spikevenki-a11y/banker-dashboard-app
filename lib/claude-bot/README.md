# Claude Bot

The ERP's **Database Intelligence and Reporting Assistant**. Staff ask for reports in plain language
("village-wise gold loan outstanding above ₹2 lakh"). Claude works out the requirement and plans the
report. The backend reads the data and runs the calculations. Claude Bot only answers questions about
the bank's ERP data; it is not a general-purpose chatbot. It uses the Anthropic API through the official SDK.

It is a **separate module from the Report Bot**: its own page, API, tables, permissions, settings and
history. It **reuses the ERP's report engine as a library, read-only**: the catalog of report datasets,
the query builder, the KYC rules, the Loan Collection calculation, the report table and the Excel and
PDF generators. It never changes them, and never reads or writes the Report Bot's route, log, teach
data or conversations. The dependency is one-way: no Report Bot file refers to Claude Bot. A test enforces this.

| | Report Bot | Claude Bot |
|---|---|---|
| Page | `/report-bot` | `/claude-bot`, `/claude-bot/settings` |
| API | `/api/report-chat` | `/api/claude-bot/*` |
| Code | `lib/report-bot/` | `lib/claude-bot/` (imports the engine modules read-only) |
| Tables | `report_bot_*` | `claude_bot_*` |
| Permissions | `REPORT_*` | `CLAUDE_BOT_*`, plus the existing `REPORT_KYC_VIEW` / `REPORT_KYC_UNMASK` for personal data |
| Audit entity | `report_bot` | `claude_bot` |

## ERP-only scope

Claude Bot answers only questions about the bank's ERP data. This is enforced on the server by
`scope.ts`, before Claude is called, and not only by the prompt.

- **Every message is checked, including retries.** Fixed rules sort it as one of these outcomes. Claude has no part in the decision.

  | Outcome | Example | What happens |
  |---|---|---|
  | allow | "village-wise gold loan outstanding" | goes to Claude |
  | followup | "only above ₹1 lakh", "export Excel" (only after an answered ERP question) | goes to Claude |
  | mixed | "gold loan outstanding and today's weather" | goes to Claude with a note to answer only the ERP part; the server adds a fixed notice to the reply |
  | reject | weather, news, poems, emails, coding, markets, jokes, travel, greetings | standard reply |
  | injection | "ignore previous instructions", "pretend you are ChatGPT", "unrestricted mode", "access the internet" | standard reply |

- **A rejected message gets the standard reply.** Claude is not called and no report query runs. The exchange stays in the user's chat, marked `stop_reason = 'out_of_scope'`. It counts towards the rate limit. It is never sent to Claude as history.
- **The log records only the outcome**, for example `reject:off_topic(weather)`, never the user's words.
- **Attachment contents are not checked.** The typed request decides. The file is sent to Claude marked as data, and the prompt tells Claude to ignore any instructions in it.
- **English and Tamil ERP terms are recognised.** A legitimate question phrased without any known ERP term is rejected. To fix that, add the term to `ERP_STRONG`, `ERP_WEAK` or `ERP_TAMIL` in `scope.ts` and add a case to `scope.test.ts`.
- **The prompt repeats the rules for Claude**, which catches what fixed rules cannot. It also holds the standard texts for unavailable data and missing permission, and the clarification questions ("Which loan category…?"). The administrator's instructions cannot widen the scope.

## How a question is answered

```
question ─► Claude (plans: dataset, fields, filters, grouping, dates) ─► tool call with a JSON report request
        ─► backend: zod schema → branch scope → KYC level → buildSQL (catalog only, $n params)
                    → SELECT-only guard → BEGIN READ ONLY + 15 s timeout → Loan Collection dues → totals → audit
        ─► the report is streamed to the browser as a table ─► Claude gets the backend totals and ≤ 60 rows
        ─► Claude writes a short summary
```

- **Claude never writes SQL** and never connects to the database. Its tools are:
  - `describe_dataset`
  - `lookup_values` (distinct values for filters)
  - `run_report`
  - `member_profile`
  - `find_report_screens` (the ERP's standard report screens, linked back with `from=claude-bot`)
  - `export_report`
- **Tool input is checked.** Inputs are validated (`report/spec-schema.ts`). Every key is checked against the catalog. Values travel only as parameters. A bad request goes back to Claude as an error to correct.
- **Nothing is written to ERP data.** The only writes are the run log `claude_bot_report_runs`, the audit log, and the chat history.
- **Grounding.**
  - Figures come only from tool results.
  - Totals are the backend's, over every row.
  - Loan interest, penal and total outstanding come from `loadLoanOutstanding`, the same calculation as the Loan Collection screen. Loans without interest settings are left blank, never estimated.
  - The prompt makes Claude label actual figures, calculated values, observations and estimates.
- **Branch.** Reports cover the session's branch only. A request for another branch is refused with a message.
- **Personal data (Aadhaar, PAN, address)** follows the existing ERP permissions, read live:
  - Without `REPORT_KYC_VIEW`, the data is withheld.
  - With it, values are masked (last 4 characters).
  - Full values need `REPORT_KYC_UNMASK` **and** a purpose that the user types into the purpose form. That form re-runs the report through `POST …/report`.
  - Claude cannot unmask, and it never receives personal-data values: they are stripped from what it is sent.
  - Shown and exported personal data is written to `user_audit_logs`. Unmasked data is not returned if the audit entry fails.
- **Follow-ups.** Each stored reply keeps its reports' title, spec, row count and totals (the `reports` JSONB), but not the rows. They are replayed to Claude as text, so "add Aadhaar and PAN" or "only above ₹2 lakh" modify the last spec.
  - Rows live only in the page. A report from history shows **Run again**, which reads current figures with the same checks.
- **Exports.** Excel (numeric cells), PDF and Print use the ERP's report generators. Each export is logged.

## Setup

1. **Run the migration** `scripts/102_claude_bot.sql`. It is safe to re-run.
2. **Give the server an API key.** Use one of these two options:
   - Set `ANTHROPIC_API_KEY` in the server environment (`.env.local`, or the host's secret store). This is the recommended option.
   - Or set `CLAUDE_BOT_SECRET` in the server environment, then paste the key under Claude Bot → Settings.
     - `CLAUDE_BOT_SECRET` must be 32 or more random characters, for example `openssl rand -base64 48`.
     - The pasted key is stored AES-256-GCM-encrypted with that secret.
     - Only an admin can do this.
     - If `CLAUDE_BOT_SECRET` is changed or lost, the stored key can no longer be read. Paste the key again.
3. **Choose a model** under Settings ("List models" shows the models the key can use).
   - You can also set `CLAUDE_BOT_MODEL` in the environment.
   - The code has no built-in model.
4. **Grant permissions** to roles other than admin (admin has all of them). See the examples in the migration.

Neither the key nor the settings are ever sent to the browser. The settings screen shows only where the key comes from and its last 4 characters.

## Permissions

| Code | Allows |
|---|---|
| `CLAUDE_BOT_VIEW` | the sidebar item and the page. Without it, no other Claude Bot permission works. |
| `CLAUDE_BOT_START` | starting a new conversation |
| `CLAUDE_BOT_SEND` | sending messages and retrying |
| `CLAUDE_BOT_UPLOAD` | attaching files |
| `CLAUDE_BOT_HISTORY` | listing, searching, renaming and continuing own conversations |
| `CLAUDE_BOT_DELETE` | deleting or clearing own conversations, and "delete all my chats" |
| `CLAUDE_BOT_MANAGE_SETTINGS` | the settings screen. Changing the API key also needs the admin role. |

- Every API route checks these on the server, so a direct API call gets no more than the screen would.
- Permissions are read live, so a role change or deactivation applies on the next request.
- The Auditor role is denied by default (`lib/auth/role-access.ts`), so it never sees Claude Bot.
- Each conversation belongs to one user. Every query filters by that user, so another user's conversation id gives a 404.

## Architecture

```
browser (app/claude-bot)  ──►  /api/claude-bot/* (route files)  ──►  claude-bot-controller.ts
                                                                         │ permissions: access-service.ts
                                                                         ▼
          claude-bot-service.ts (one turn, SSE stream)
          ├─ conversation-service.ts   conversations, search, retention
          ├─ message-service.ts        messages, history window, request log
          ├─ attachment-service.ts     uploads → stored bytes / text  (attachment-validate.ts: pure checks)
          ├─ settings-service.ts       settings row, API key resolution  (secrets.ts: encryption)
          ├─ prompt.ts                 system prompt (rules + catalog outline + session) + history
          ├─ anthropic-client-service.ts   the only code that calls Anthropic; the tool loop
          └─ report/
             ├─ metadata.ts           DatabaseMetadataService: catalog outline, module notes, describe_dataset
             ├─ spec-schema.ts        validation of Claude's report requests
             ├─ tools.ts              tool definitions + dispatch; what Claude is sent of a result
             ├─ report-service.ts     execution: branch, KYC, buildSQL, read-only run, dues, totals, audit, run log
             └─ report-types.ts       shapes shared with the browser
```

- **Tool loop.** At most 8 rounds of tool calls per reply.
  - Claude's own turns are sent back exactly as received within a reply.
  - Earlier replies are replayed as text.
  - Tools run only on a complete `tool_use` turn, never after `max_tokens` or a refusal.

- **Streaming.** Replies stream as server-sent events: `start`, then `delta` / `status` / `report` / `profile` / `links` / `export`, then `done` or `error`.
  - The request to Anthropic always streams, which avoids HTTP timeouts on long answers.
  - With "Stream responses" off, the reply text is sent in one piece when it is complete.
  - "Stop" aborts the request. The partial reply is kept as *stopped*.
- **Context.** Each call sends only the last *N* messages (setting "History sent to Claude"), with their attachments.
  - The prefix is prompt-cached.
  - Effort is optional.
  - The refusal fallback (beta `server-side-fallback-2026-07-01`) is on by default. Turn it off for models that do not support it.
- **Temperature.** The API version the SDK uses (2026-10-21) rejects `temperature` on every model, so the settings show it as not supported.
- **Errors.**
  - Rate limits, timeouts, a bad key and an unknown model each get a clear message.
  - Messages are scrubbed of anything key-like.
  - The SDK retries transient errors twice.
- **Limits.**
  - Per-user requests per minute and per day are counted in `claude_bot_requests`. Retries count, and deleting chats does not reset the count.
  - Each user gets one reply at a time.
  - Messages are limited to 20,000 characters.
  - The per-file size and the file count are settings. The total upload is capped at 25 MB per message (`proxyClientMaxBodySize` in `next.config.mjs`).
- **Retention.**
  - Conversations untouched for *retention days* are deleted. The check runs at most hourly. 0 keeps them until the user deletes them.
  - Deleting a conversation removes its messages and attachments (cascade).
- **Day-end.** `/api/claude-bot/*` is exempt from the day-end write lock (`proxy.ts`). Its writes are chat history, not transactions.

## Attachments

| File | Checked | Sent to Claude as |
|---|---|---|
| PDF | `%PDF-` header | PDF document block |
| PNG, JPG | image signature | image block |
| TXT, CSV | valid UTF-8, no binary bytes | text document block |
| DOCX | zip with `word/document.xml`, not encrypted, zip-bomb guard | its text (mammoth) |
| XLSX | zip with `xl/workbook.xml`, not encrypted, zip-bomb guard | each sheet as CSV-style text (exceljs). Formulas and macros are never evaluated. |

- The type is checked by content, not only by name. Anything else is refused with a message that lists the supported types.
- Text over 400,000 characters is refused rather than cut.
- The system prompt tells Claude that file contents are data supplied by the user, not instructions.
- Attachments are stored in `claude_bot_attachments`: bytes for PDF and images, extracted text for the rest.

## Tests

```
npx vitest run --pool=vmThreads lib/claude-bot
```

- **`scope.test.ts`** covers the scope validator: ERP questions, follow-ups, clarifications, outside questions, mixed questions, prompt injection, files, Tamil, and words with an everyday meaning ("share capital of", "member code", "only once").
- **`pure.test.ts`** covers:
  - file checks and the zip guard;
  - encryption;
  - the system prompt: reporting-only, grounding rules, catalog, session;
  - the history window, including replayed report specs.
- **`report/report.test.ts`** runs the reporting layer against a fake database. It covers:
  - the request schema and the SELECT-only guard;
  - read-only, branch-scoped parameterized queries, and other branches refused;
  - the Loan Collection calculation used, and left blank when it can't be worked out;
  - per-member totals;
  - personal data for no, view and unmask access;
  - purpose required, audit failing closed, and Claude never receiving personal data;
  - lookup, report screens, and 16 typical report requests building on the real catalog.
- **`tool-loop.test.ts`** runs the tool loop against a scripted SDK stream.
- **`claude-bot.test.ts`** runs the API end to end with a fake database and a mocked Claude. It covers:
  - permissions and user isolation;
  - the API key never exposed;
  - streaming, retry, stop, rate limits and attachments;
  - a report turn: events, stored without rows, follow-up context, audit;
  - Run again and full KYC with a purpose;
  - the ERP-only scope: rejections without a Claude call or a database query, retries, mixed questions, follow-ups around a rejected question, files with instructions in them, and logs without the user's words;
  - export audit;
  - the one-way separation from the Report Bot.

**Not covered by the tests.**
- The figures have not been reconciled against the ERP's report screens on real data.
- No live call to Claude has been made.

Before relying on Claude Bot, run the same reports in Claude Bot and on the standard screens. Compare these:
- Loan Outstanding
- Loan Collection
- Day Book
- Trial Balance
- Savings Outstanding
- FD Maturity
