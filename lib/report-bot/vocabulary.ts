// Words the Report Bot understands beyond plain English: Tamil, Tanglish (Tamil typed in English letters)
// and banking short forms. Each entry rewrites the user's words into the English the parser knows,
// before anything else runs. Longer phrases are applied first.
//
// To add a word for every bank, add it here (and a test in __tests__/questions.ts).
// To add a word for one bank, use Report Bot → Teach instead (no code change).

/** [what users type, English meaning] */
export const VOCABULARY: [string, string][] = [
  // ---------- Tamil phrases ----------
  ["இந்த மாதம்", "this month"], ["இந்த மாத", "this month"], ["கடந்த மாதம்", "last month"], ["போன மாதம்", "last month"],
  ["அடுத்த மாதம்", "next month"], ["இந்த ஆண்டு", "this year"], ["இந்த வருடம்", "this year"], ["கடந்த ஆண்டு", "last year"],
  ["இந்த வாரம்", "this week"], ["இன்று", "today"], ["நேற்று", "yesterday"],
  ["நகை கடன்", "gold loan"], ["நகைக் கடன்", "gold loan"], ["பயிர் கடன்", "crop loan"], ["பயிர்க் கடன்", "crop loan"],
  ["கிளை வாரியாக", "branch wise"], ["கிராம வாரியாக", "village wise"], ["திட்ட வாரியாக", "scheme wise"], ["வாரியாக", "wise"],
  ["நிலுவை தொகை", "outstanding"], ["நிலுவைத் தொகை", "outstanding"], ["தவணை தவறியவர்கள்", "overdue loans"], ["தவணை தவறிய", "overdue"],
  ["முதிர்வு", "maturity"], ["வட்டி", "interest"], ["எடை", "weight"], ["நகை", "jewel"], ["கடன்", "loan"], ["கடன்கள்", "loans"],
  ["நிலுவை", "outstanding"], ["வசூல்", "collection"], ["வைப்பு", "deposit"], ["வைப்புத்தொகை", "deposit"], ["சேமிப்பு", "savings"],
  ["உறுப்பினர்கள்", "members"], ["உறுப்பினர்", "members"], ["பங்குத் தொகை", "share capital"], ["பங்கு", "share"],
  ["கிளை", "branch"], ["கிராமம்", "village"], ["வட்டம்", "taluk"], ["மாவட்டம்", "district"], ["தவணை", "instalment"],
  ["மொத்தம்", "total"], ["எத்தனை", "how many"], ["பட்டியல்", "list"], ["விவரம்", "details"], ["அறிக்கை", "report"],
  ["அடமானம்", "security"], ["லாக்கர்", "locker"], ["சொத்து", "assets"], ["ரொக்கம்", "cash"], ["மேல்", "above"], ["கீழ்", "below"],
  ["லட்சம்", "lakh"], ["கோடி", "crore"], ["கிராம்", "g"],
  ["சேர்ந்த", "joined"], ["சேர்க்கப்பட்ட", "joined"], ["தொகை", "amount"], ["திறக்கப்பட்ட", "opened"], ["மூடப்பட்ட", "closed"],
  ["வழங்கப்பட்ட", "sanctioned"], ["அனுமதிக்கப்பட்ட", "sanctioned"], ["செயலற்ற", "dormant"], ["வாராக்கடன்", "npa"],

  // ---------- Tanglish ----------
  ["indha masam", "this month"], ["intha masam", "this month"], ["indha maasam", "this month"], ["pona masam", "last month"], ["pona maasam", "last month"],
  ["adutha masam", "next month"], ["indha varusham", "this year"], ["intha varusham", "this year"], ["pona varusham", "last year"],
  ["inniku", "today"], ["innaiku", "today"], ["indru", "today"], ["nethu", "yesterday"], ["netru", "yesterday"],
  ["nagai kadan", "gold loan"], ["nagai kadhan", "gold loan"], ["payir kadan", "crop loan"], ["payir kadhan", "crop loan"],
  ["vaariyaga", "wise"], ["vaariyaaga", "wise"], ["variyaga", "wise"],
  ["thavanai thavariyavargal", "overdue loans"], ["thavanai thavariya", "overdue"],
  ["nilluvai", "outstanding"], ["niluvai", "outstanding"], ["nilluvai thogai", "outstanding"], ["baaki", "outstanding"], ["bakki", "outstanding"],
  ["vasool", "collection"], ["vasul", "collection"], ["vaippu", "deposit"], ["vaipu", "deposit"], ["semippu", "savings"], ["semipu", "savings"],
  ["uruppinar", "members"], ["uruppinargal", "members"], ["urupinar", "members"], ["pangu", "share"], ["panku", "share"],
  ["kilai", "branch"], ["oor", "village"], ["ooru", "village"], ["gramam", "village"], ["vattam", "taluk"], ["maavattam", "district"],
  ["vatti", "interest"], ["vaddi", "interest"], ["mudhirvu", "maturity"], ["mudirvu", "maturity"], ["edai", "weight"], ["yedai", "weight"],
  ["thavanai", "instalment"], ["mothham", "total"], ["motham", "total"], ["ethanai", "how many"], ["evlo", "how much"], ["evvalavu", "how much"],
  ["serndha", "joined"], ["sernda", "joined"], ["thogai", "amount"], ["thokai", "amount"], ["varakadan", "npa"], ["vaarakkadan", "npa"],
  ["mela", "above"], ["melae", "above"], ["keezha", "below"], ["kela", "below"], ["rokkam", "cash"], ["panam", "amount"],

  // ---------- banking short forms ----------
  ["dpd", "overdue days"], ["days past due", "overdue days"], ["o/d", "overdue"], ["arrear", "overdue"], ["arrears", "overdue"],
  ["principal outstanding", "outstanding"], ["outstanding balance", "outstanding"], ["loan balance", "outstanding"], ["bal", "balance"],
  ["mat date", "maturity date"], ["mat. date", "maturity date"], ["mat amt", "maturity amount"], ["maturity value", "maturity amount"],
  ["roi", "interest rate"], ["rate of interest", "interest rate"], ["int rate", "interest rate"], ["int.", "interest"],
  ["doj", "join date"], ["date of joining", "join date"], ["doo", "opening date"],
  ["cust", "member"], ["customer", "member"], ["customers", "members"], ["share holder", "members"], ["shareholders", "members"],
  ["gold", "gold"], ["ornament", "jewel"], ["ornaments", "jewel"], ["jewels", "jewel"], ["jewellery", "jewel"], ["jewelry", "jewel"],
  ["sanctioned amt", "sanctioned"], ["disb", "disbursed"], ["disbursal", "disbursement"],
  ["fixed deposits", "fd"], ["fds", "fd"], ["term deposits", "fd"], ["recurring deposits", "rd"], ["rds", "rd"],
  ["savings bank", "savings"], ["sb a/c", "savings"], ["sb acc", "savings"],
  ["p&l", "profit and loss"], ["p & l", "profit and loss"], ["i&e", "income and expense"], ["r&p", "receipts and payments"],
  ["tb", "trial balance"], ["daybook", "day book"], ["cashbook", "cash book"],
  ["nil balance", "balance = 0"], ["zero balance", "balance = 0"],
]

const isTamil = (s: string) => /[஀-௿]/.test(s)
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const RULES: [RegExp, string][] = [...VOCABULARY]
  .filter(([from, to]) => from !== to)
  .sort((a, b) => b[0].length - a[0].length)
  .map(([from, to]) => [
    // \b does not work for Tamil letters, so Tamil words are bounded by spaces / punctuation
    isTamil(from)
      ? new RegExp(`(^|[\\s,.?!])${esc(from)}(?=[\\s,.?!]|$)`, "g")
      : new RegExp(`(^|[^a-z0-9])${esc(from)}(?=[^a-z0-9]|$)`, "g"),
    to,
  ])

/** Rewrite Tamil / Tanglish / short forms into the parser's English. Input is lower-case. */
export function applyVocabulary(q: string): string {
  let out = q
  for (const [re, to] of RULES) out = out.replace(re, (_m, pre) => `${pre}${to}`)
  return out
}
