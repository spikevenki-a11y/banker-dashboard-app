# Report Bot — how it works and how to train it

No AI model: the bot reads a question with fixed rules, turns it into a **report spec** (which report, groups,
columns, filters, dates, sort) and runs one read-only, branch-scoped SQL query built from a whitelist.
Training it means adding words and phrasings; nothing is ever "learned" by itself.

```
question ─► vocabulary.ts (Tamil / Tanglish / short forms → English)
         ─► taught phrases (report_bot_phrases, per bank / branch)
         ─► parser.ts + dates.ts  ─► ReportSpec ─► builder.ts ─► one SELECT
                     ▲ previous answer's spec (follow-ups: "now for Bhavani")
```

## Three ways to teach it, smallest first

| Need | Where | Example |
|---|---|---|
| A word only your bank / branch uses | **Report Bot → Teach** screen (admin, no deploy) | "kcc" → "crop loan"; "big borrowers" → outstanding > 5,00,000 |
| A Tamil / Tanglish / banking word every bank uses | `vocabulary.ts` (one line) | `["vasool", "collection"]` |
| A new column or report | `catalog.ts` / `catalog-more.ts` (field with `synonyms`) | a new "nominee name" column on Members |

**Weekly routine (10 minutes):** open Teach → *Needs attention*. It lists the last 30 days' questions that failed
or had words the bot ignored, most frequent first. Click a word to teach it. If the same word shows up for
several branches, move it into `vocabulary.ts` instead.

## Every fix gets a test

`__tests__/questions.ts` has 265 questions plus follow-up conversations, each with the expected result.
When a real question goes wrong, add it there **before** fixing it, then:

```
npx tsx lib/report-bot/__tests__/run.ts                              # parse + build
DATABASE_URL=postgres://… npx tsx lib/report-bot/__tests__/run.ts    # also runs each query READ ONLY
```

It must stay 100 %. This is what stops a new word from silently breaking an old answer.

Expectation codes: `ds=loans` report · `g:village` grouped by · `c:outstanding` column · `f:outstanding>100000`
filter (`f:x:BETWEEN:a:b`, `f:deposit_type:R` = starts with) · `from:` `to:` dates · `df:maturity_date` date column ·
`sum` totals only · `sort:field:DESC` · `lim:10` · `clean` no ignored words · `fix:word` spelling corrected ·
`follow` / `nofollow` follow-up · `nofilter:village`.

## What users can type (examples)

- **Reports:** "branch wise gold loan outstanding", "trial balance as on 31-03-2026", "rd defaulters", "vacant lockers"
- **Tamil / Tanglish:** "நகை கடன் நிலுவை கிளை வாரியாக", "indha masam vasool", "1 lakh mela nagai kadan"
- **Amounts / weights:** above · below · between · "1 to 5 lakh" · "1 lakh and above" · "50 g or less" · "5 lakh+"
- **Dates:** 31/03/2026 · 31st march 2026 · fy 2025-26 · q1 · since april · april to june 2026 · in 2025 · before 01-04-2025
- **Follow-ups** (change the last answer): "now for Bhavani", "only npa", "village wise", "as on 31-03-2026", "top 5", "and taluk wise"
- **Shapes:** "how much …", "how many …", "which villages have most overdue", "sorted by net weight descending"
- In the chat, **✕ on a chip** removes that part and runs again; **Excel / PDF** download every row.

## Rules the bot keeps

- Branch scope comes from the session, never from the question. Read-only transaction, 15 s timeout, 5,000 rows max.
- Only catalog fields reach SQL; every user value is a bind parameter.
- Words it did not use are always listed in the reply and logged (`report_bot_log.ignored_words`).
- Per-member values (share capital in a loan list) are totalled once per member.

## Members' personal data (Aadhaar, PAN, address) — Dec 2026

Every report that has a member (loans, savings, deposits, members, lockers, sureties …) offers
**Aadhaar No, PAN, Address, Permanent Address** (`person.ts` adds them to each dataset).
What a user gets depends on their role, read from the database on every request:

| Permission (`role_permissions`) | Aadhaar | PAN | Address | Search by Aadhaar / PAN |
|---|---|---|---|---|
| none | withheld | withheld | withheld | refused |
| `REPORT_KYC_VIEW` | XXXX-XXXX-1234 | XXXXXX234F | village … pincode | exact number only |
| `REPORT_KYC_UNMASK` + "show full aadhaar" + a stated purpose | full | full | with house no / street | exact number only |

Admin has both permissions, as everywhere else. Grant them per role (`scripts/101_report_bot_kyc_access.sql`).

- Masking happens **in the SQL** (`Field.sensitive`, `builder.ts`), never in the browser, so Excel / PDF /
  print hold exactly what the screen shows. A withheld column is listed in the reply; the rest of the report runs.
- Personal data is never grouped or sorted on, and only searched with the complete number (no enumeration).
- Each view / unmask / export is one row in `user_audit_logs` (entity `report_bot`) and in `report_bot_log`
  (`kyc_level`, `kyc_fields`, `purpose`). Unmasked data is not returned if that audit row can't be written.
  Questions and specs are logged with any typed Aadhaar / PAN masked.
- Customer, address and KYC are each joined as one row per member (`person.ts`, same rule as Proforma 9),
  so a second address or KYC row can never duplicate a loan or inflate a total.

## Loan figures as on the Loan Collection screen

`interest_outstanding`, `penal_outstanding`, `total_outstanding` (Loans) are `Field.compute = "loan_dues"`:
the query returns the loan no, then `loadLoanOutstanding` (`lib/loan-dues-context.ts`) works them out with the
Loan Collection calculation — `loadLoanContext` + `duesFor` + `collectionSummary` — as on the business date,
**two queries per 1,000 loans** (no N+1). The principal shown is the screen's (the loan account's outstanding).
Loans whose scheme has no loan GL account can't be worked out by the screen either: blank, and the reply says how many.
They are loan-by-loan figures: a grouped / totals report shows the principal outstanding instead.

A loan list with personal data becomes a borrower statement (`LOAN_STATEMENT` in `person-parse.ts`):
opened on, sanctioned, disbursed, principal / interest / penal / total outstanding, maturity.

```
gold loan outstanding with aadhaar, pan and address      → borrower statement, loans still owing
only show outstanding above ₹1 lakh / add mobile number   → follow-ups change it
show only Gobichettipalayam branch                        → refused unless it is the user's branch
sort by highest outstanding / show full aadhaar           → whole list ordered / asks for a purpose
members with overdue gold loans and contact details       → one row per member (gold rollup)
loans of aadhaar 1234 5678 9012 / member profile of PAN … → exact search (KYC access)
```
