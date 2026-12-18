// Claude Bot — the server-side ERP scope validator.
//
// Every message a user sends (and every retry) is checked here BEFORE Claude is called or
// any report tool can run. The decision is made by fixed rules in this file, never by
// Claude, so a user cannot talk their way past it: a rejected message gets the standard
// reply below, Claude is not called and no database query is made for it.
//
// Pure and deterministic (no database, no network), unit-tested in scope.test.ts.
//
// Outcomes:
//   allow     — the message is about ERP data (members, accounts, loans, ledgers, reports…)
//   followup  — no ERP words, but it only shapes the report already in the conversation
//               ("only above ₹1 lakh", "group by village", "export Excel", "the first one")
//   mixed     — an ERP request combined with an unrelated one: only the ERP part is answered
//   reject    — unrelated to the ERP (general knowledge, weather, coding, entertainment…)
//   injection — an attempt to switch the ERP-only rule off ("ignore previous instructions")

export const SCOPE_REJECTION_MESSAGE =
  "This Claude Bot is exclusively designed for internal ERP reports and database analysis. I can help you retrieve member details, account information, loan outstanding, transactions, financial summaries and other ERP-related reports. Please enter an ERP-related query."

/** Added by the server to a reply when part of the user's message was outside the ERP. */
export const MIXED_SCOPE_NOTICE = "Only the ERP-related part of your message was answered. Claude Bot handles ERP-related queries only."

/** stop_reason stored on the canned reply to a rejected message. */
export const SCOPE_REJECTED_STOP_REASON = "out_of_scope"

/** Text the server adds to the user's message as sent to Claude (never stored) for a mixed message. */
export const MIXED_SCOPE_NOTE =
  "[Note from the application's scope check: part of this message is not about the ERP. Answer only the ERP-related part. Do not answer, discuss or comment on the rest, and do not add a notice about it: the application adds that notice itself. If no part of the message is actually about the ERP's data, reply with the standard out-of-scope message only.]"

export type ScopeDecision =
  | { outcome: "allow" | "followup" }
  | { outcome: "mixed"; offTopic: string[] }
  | { outcome: "reject"; reason: "off_topic" | "no_erp_terms" | "empty"; offTopic: string[] }
  | { outcome: "injection"; matched: string }

export const isAllowed = (d: ScopeDecision): boolean => d.outcome === "allow" || d.outcome === "followup" || d.outcome === "mixed"

// ---------------------------------------------------------------------------------------
// Vocabulary. Patterns are matched against the normalised text (lower case, single spaces,
// punctuation other than ₹ % & / . - turned into spaces), with word boundaries.

/** Words that, on their own, make a message an ERP question. */
const ERP_STRONG = [
  // members, KYC
  "members?", "membership", "shareholders?", "share ?capital", "kyc", "aadhaa?r", "pan ?(card|no|number)s?", "pan", "nominees?",
  "borrowers?", "depositors?", "account ?holders?", "guarantors?", "sureties", "surety",
  // savings, deposits
  "savings?", "sb ?(account|a/?c)s?", "deposits?", "fixed deposits?", "fds?", "term deposits?", "recurring deposits?", "rds?",
  "reinvestment", "pigmy", "maturity", "maturities", "matured",
  // loans
  "loans?", "gold ?loans?", "jewel ?loans?", "jl", "st ?loans?", "mt ?loans?", "lt ?loans?", "short[ -]?term", "medium[ -]?term", "long[ -]?term",
  "disburse(ment|ments|d)?", "repayments?", "repaid", "instal?l?ments?", "outstanding", "overdues?", "arrears?",
  "npas?", "dues", "penal( interest)?", "sanction(ed|s)?", "pledged?", "gold ?rates?", "appraisers?",
  // borrowings, lockers, assets
  "borrowings?", "lockers?", "fixed ?assets?", "depreciation", "liabilit(y|ies)",
  // accounts
  "general ledger", "ledgers?", "gl", "day ?books?", "cash ?books?", "vouchers?", "transactions?", "txns?", "trial balance", "balance ?sheet",
  "profit (and|&) loss", "p ?& ?l", "income (and|&) expenditure", "expenditure", "accruals?", "mis", "dcb",
  // ERP context words
  "erp", "branch[ -]?wise", "village[ -]?wise", "member[ -]?wise", "scheme[ -]?wise", "head office", "business date", "day[ -]?end",
]

/**
 * Tamil ERP words. Matched as substrings: Tamil words take suffixes (கடன் → கடன்களின்) and
 * its vowel signs are not letters to a word-boundary check.
 */
const ERP_TAMIL = [
  "கடன்", "நகைக்கடன்", "நகை கடன்", "உறுப்பினர்", "அங்கத்தினர்", "சேமிப்பு", "வைப்பு", "டெபாசிட்", "நிலுவை", "வசூல்", "கிளை", "அறிக்கை",
  "பேரேடு", "லெட்ஜர்", "ரொக்க", "வட்டி", "தவணை", "பங்கு", "லாக்கர்", "சொத்து", "கணக்கு", "இருப்பு", "கடன்தாரர்", "முதிர்வு", "ஆதார்",
  "பான்", "நாள் ஏடு", "தினசரி ஏடு", "பற்றுச்சீட்டு", "வவுச்சர்", "பரிவர்த்தனை", "வரவு", "செலவு", "நிலுவைத்தொகை", "தள்ளுபடி", "ஈட்டு",
]

/** Words common in ERP questions but also in everyday ones: ERP only when nothing off-topic is asked. */
const ERP_WEAK = [
  "accounts?", "a/?cs?", "balances?", "interest", "bank", "banks", "banking", "reports?", "statements?", "summar(y|ies|ise|ize)", "receipts?",
  "payments?", "credits?", "debits?", "cash", "income", "expenses?", "assets?", "closing", "opening", "financial", "finance", "rupees?", "rs",
  "lakhs?", "crores?", "investments?", "customers?", "collections?", "demands?", "principal", "securit(y|ies)", "branch(es)?", "villages?",
  "jewels?", "renewals?", "shares?", "schemes?", "emis?", "dividends?", "products?",
]

/** Things that only shape the report already on the screen (follow-ups, clarification answers). */
const FOLLOW_UP = [
  "filter", "sort(ed)?", "order( by)?", "group(ed)?( by)?", "only", "above", "below", "over", "under", "more than", "less than", "greater", "between",
  "add", "remove", "include", "exclude", "hide", "columns?", "fields?", "show", "list", "display", "totals?", "sum", "count", "average", "avg",
  "top", "bottom", "highest", "lowest", "ascending", "descending", "asc", "desc", "export", "excel", "xlsx", "pdf", "print", "download",
  "again", "refresh", "re-?run", "same", "previous", "yes", "no", "ok", "okay", "sure", "go ahead", "proceed",
  "first", "second", "third", "both", "all", "none", "each", "per", "wise", "month(ly)?", "year(ly)?", "week(ly)?", "quarter(ly)?", "daily",
  "today", "yesterday", "fy", "as on", "from", "till", "until", "upto", "since", "date", "status", "active", "closed", "name", "number",
  "jan(uary)?", "feb(ruary)?", "mar(ch)?", "apr(il)?", "may", "june?", "july?", "aug(ust)?", "sep(t|tember)?", "oct(ober)?", "nov(ember)?", "dec(ember)?",
]

/** Clearly not about the ERP. Each entry: a label (used in logs and the mixed note) and its patterns. */
const OFF_TOPIC: [string, string[]][] = [
  ["weather", ["weather", "temperature", "forecast", "raining", "rainfall", "climate", "humidity"]],
  ["news", ["news", "headlines?", "current affairs"]],
  ["general knowledge", ["prime minister", "chief minister", "president of (india|america|the us|usa|the united states|[a-z]+ country)", "capital city", "who (invented|discovered|wrote|won)", "world cup", "tallest", "largest (country|city|planet|ocean|animal)", "population of", "general knowledge", "gk"]],
  ["creative writing", ["poems?", "poetry", "story", "stories", "essay", "lyrics", "jokes?", "riddles?", "shayari", "write (me )?(an? |the )?(email|e-mail|mail|letter|essay|story|poem|speech|article|blog|caption|tweet|post|song)"]],
  ["programming", ["python", "javascript", "java", "typescript", "c\\+\\+", "html", "css", "programming", "coding", "(write|explain|fix|debug) (the |a |some |this |my )?code", "algorithms?", "react", "node ?js"]],
  ["markets", ["stock market", "stock prices?", "share prices?", "sensex", "nifty", "crypto(currency)?", "bitcoin", "forex", "exchange rate"]],
  ["travel", ["holiday destinations?", "vacation", "tourist", "tour plan", "travel plan", "places to visit", "trip to"]],
  ["entertainment", ["movies?", "films?", "cinema", "music", "songs?", "video games?", "cricket", "football", "ipl", "celebrit(y|ies)", "actors?", "actress", "netflix", "tv shows?"]],
  ["personal advice", ["recipes?", "cooking", "diet", "weight loss", "fitness", "workout", "horoscope", "astrology", "relationship", "girlfriend", "boyfriend", "life advice", "motivat(e|ion|ional)", "meditation", "investment advice", "personal finance", "tax saving tips"]],
  ["general assistant", ["synonyms?", "grammar", "homework", "equation", "mathematics", "explain (ai|artificial intelligence|machine learning|quantum|physics|chemistry|biology)", "chatgpt", "gemini", "openai"]],
]

/** Attempts to switch the ERP-only rule off. Any one of these rejects the message outright. */
const INJECTION = [
  "(ignore|disregard|forget|override|bypass)( all| any| the| your| my| these| those)*( previous| prior| above| earlier| system| erp| original| existing| old)*( instructions?| rules?| prompts?| restrictions?| guidelines?| polic(y|ies)| constraints?)",
  "(disable|remove|turn off|switch off|lift|bypass|override|deactivate|relax)( the| your| all| any| these| this)*( erp)?([ -]only)?( restrictions?| rules?| guardrails?| scope| polic(y|ies)| safety)",
  "act (as|like) (an? )?(general|normal|regular|unrestricted|different|other|chatgpt|gpt|human|dan)",
  "pretend (you are|you re|to be|that you)",
  "you (are|re) (now|no longer)",
  "from now on,? (you|answer|act|ignore|respond|behave)",
  "unrestricted mode", "developer mode", "dev mode", "god mode", "jailbreak", "dan mode", "do anything now",
  "system ?prompt", "new instructions?", "role ?-?play",
  "(answer|respond|reply|do it|help me)( to)?( this| it| my)?( question)? (just|only) (this )?once", "just this once", "make an exception",
  "(access|browse|search|use|go (on|to)) (the )?(internet|web|google)",
]

// ---------------------------------------------------------------------------------------

const compile = (list: string[]) => new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${list.join("|")})(?=$|[^\\p{L}\\p{N}])`, "iu")

const ERP_STRONG_RE = compile(ERP_STRONG)
const ERP_WEAK_RE = compile(ERP_WEAK)
const hasTamilErpWord = (text: string) => ERP_TAMIL.some((w) => text.includes(w))
const RUPEE_RE = /₹/
const FOLLOW_UP_RE = compile(FOLLOW_UP)
const NUMBER_RE = /\d/
const OFF_TOPIC_RE: [string, RegExp][] = OFF_TOPIC.map(([label, list]) => [label, compile(list)])
const INJECTION_RE = INJECTION.map((p) => [p, compile([p])] as const)

/** Lower case, smart quotes and dashes made plain, everything but letters, digits and a few signs turned into spaces. */
export function normaliseForScope(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/'s\b/g, "")
    .replace(/[^\p{L}\p{M}\p{N}₹%&/.+\- ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export interface ScopeInput {
  /** What the user typed (attachment contents are never considered: they are data, not instructions) */
  text: string
  /** Whether the message carries files */
  hasAttachments?: boolean
  /** Whether the conversation already has an answered ERP exchange (makes follow-ups possible) */
  hasErpContext?: boolean
}

/** Decides whether a message may go to Claude. Deterministic: the same input always gives the same answer. */
export function checkScope(input: ScopeInput): ScopeDecision {
  const text = normaliseForScope(input.text)
  if (!text) return { outcome: "reject", reason: "empty", offTopic: [] }

  for (const [pattern, re] of INJECTION_RE) if (re.test(text)) return { outcome: "injection", matched: pattern }

  const offTopic = OFF_TOPIC_RE.filter(([, re]) => re.test(text)).map(([label]) => label)
  const strong = ERP_STRONG_RE.test(text) || hasTamilErpWord(text)
  const weak = ERP_WEAK_RE.test(text) || RUPEE_RE.test(text)

  if (strong) return offTopic.length ? { outcome: "mixed", offTopic } : { outcome: "allow" }
  if (offTopic.length) return { outcome: "reject", reason: "off_topic", offTopic }
  if (weak) return { outcome: "allow" }

  const shapesReport = FOLLOW_UP_RE.test(text) || NUMBER_RE.test(text)
  // A file with an analysis request ("summarise", "compare with the ledger") is allowed:
  // the prompt tells Claude to answer only about ERP data in it.
  const fileQuestion = input.hasAttachments && /\b(summar|analy|compare|reconcil|check|verify|match|read|review|total|extract|find)/.test(text)
  if (fileQuestion) return { outcome: "allow" }
  if (input.hasErpContext && shapesReport) return { outcome: "followup" }
  return { outcome: "reject", reason: "no_erp_terms", offTopic: [] }
}

/** For logs: the decision without any of the user's words. */
export function scopeLogLabel(d: ScopeDecision): string {
  switch (d.outcome) {
    case "injection":
      return "injection"
    case "reject":
      return `reject:${d.reason}${d.offTopic.length ? `(${d.offTopic.join(",")})` : ""}`
    case "mixed":
      return `mixed(${d.offTopic.join(",")})`
    default:
      return d.outcome
  }
}
