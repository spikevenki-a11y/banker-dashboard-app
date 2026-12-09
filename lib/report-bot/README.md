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
