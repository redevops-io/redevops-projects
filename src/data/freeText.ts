// The strict free-text rule (runtime-contracts #55 deba019c `resolved.free_text_problem`): a field a consumer shows as it is (a slot's label
// and term, a basis detail, a gap, an evidence locator, an analysis detail or path, a confirmation's person and approval ref) states no
// figure. Defence in depth: the server's verdict is the gate.
const NUMBER_WORDS = new Set(`zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen
nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion lakh crore dozen
first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth
seventeenth eighteenth nineteenth twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth hundredth
thousandth millionth half halves quarter quarters third thirds once twice thrice double triple quadruple k m bn mn`.split(/\s+/));
const CURRENCY_NAMES = new Set(`dollar dollars usd euro euros eur pound pounds sterling gbp yen jpy yuan renminbi rmb cny rupee rupees inr won krw franc
francs chf cent cents pence penny pennies peso pesos krona kronor krone kroner real reais rand dirham dirhams riyal riyals
ruble rubles rouble roubles lira lire shekel shekels baht ringgit rupiah dinar dinars dong zloty forint koruna bucks quid`.split(/\s+/));
const CURRENCY_CODES = new Set(`AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP
CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR
ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN
MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD
SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL
XAU XAG`.split(/\s+/));
const ROMAN_UNIT = /\b[IVXLCDM]+\b\s*-?\s*(?:%|per\s?cent|percent|days?|weeks?|months?|years?|hours?|mos?|yrs?)\b/i;
const INVISIBLE = /[\p{Cf}\p{Cc}\p{Co}\p{Cs}\p{Cn}]/u;

/** Why ``text`` is not free text that may be shown as it is, or "": no number character, currency symbol, invisible or control character,
 *  number word, currency name or code, or roman numeral with a unit. */
export function freeTextProblem(text: unknown): string {
  if (typeof text !== "string") return "not a string";
  for (const ch of text) {
    if (/\p{N}/u.test(ch)) return "a number character";
    if (/\p{Sc}/u.test(ch)) return "a currency symbol";
    if (INVISIBLE.test(ch) && ch !== "\t" && ch !== "\n") return "an invisible or control character";
  }
  const t = text.normalize("NFKC");
  for (const w of t.match(/\p{L}+(?:-\p{L}+)*/gu) ?? []) {
    const low = w.toLowerCase();
    if (NUMBER_WORDS.has(low) || NUMBER_WORDS.has(low.split("-")[0])) return "a number word";
    if (CURRENCY_NAMES.has(low) || CURRENCY_CODES.has(w)) return "a currency";
  }
  for (const part of t.toLowerCase().split(/[-\s]+/)) if (NUMBER_WORDS.has(part)) return "a number word";
  if (ROMAN_UNIT.test(t)) return "a roman numeral with a unit";
  return "";
}

/** Wording that states a deletion or revocation (a deletion's controlling text carries it). */
export const DELETION_WORDING = /\b(?:delet\w*|remov\w*|struck|strike\w*|revok\w*|revocation|rescind\w*|cancel\w*|terminat\w*|no\s+longer\s+appl\w*|cease\w*\s+to\s+(?:apply|have\s+effect)|void)\b/i;
/** Words that state the sign of a change or a signed value in front of its magnitude ("reduced by 10%", "plus 12 months"), and the words after
 *  it ("10% adjustment (decreased)"): runtime-contracts #55 9edda41 `SIGN_WORDS` / `SIGN_SUFFIXES`. */
const SIGN_WORDS: Record<string, number> = { "reduced by": -1, "decreased by": -1, "lowered by": -1, "shortened by": -1, less: -1, minus: -1, "a credit of": -1,
  "increased by": 1, "raised by": 1, "extended by": 1, plus: 1 };
const SIGN_SUFFIXES: Record<string, number> = { "adjustment (decreased)": -1, "adjustment (reduced)": -1, "adjustment (lowered)": -1, "adjustment (increased)": 1,
  "adjustment (raised)": 1 };
const byLength = (o: Record<string, number>) => Object.keys(o).sort((x, y) => y.length - x.length);
const oneSpaced = (t: string) => t.replace(/[\u00a0\u202f]/g, " ").split(/\s+/).filter(Boolean).join(" ");
/** The sign words a raw form starts with, or the sign suffix it ends with; "" when none. */
export function signWord(raw: string): string {
  const low = oneSpaced(raw).toLowerCase();
  return byLength(SIGN_WORDS).find((w) => low.startsWith(w + " ")) ?? byLength(SIGN_SUFFIXES).find((w) => low.endsWith(" " + w)) ?? "";
}
/** The sign a raw form states (by words in front, a suffix, or a minus sign before the figure), and whether it states one. */
export function statedSign(raw: string): { stated: boolean; sign: 1 | -1 } {
  const low = oneSpaced(raw).toLowerCase();
  const pre = byLength(SIGN_WORDS).find((w) => low.startsWith(w + " "));
  if (pre) return { stated: true, sign: SIGN_WORDS[pre] as 1 | -1 };
  const suf = byLength(SIGN_SUFFIXES).find((w) => low.endsWith(" " + w));
  if (suf) return { stated: true, sign: SIGN_SUFFIXES[suf] as 1 | -1 };
  if (/^(?:[A-Z]{3}|US\$|[A-Z]{1,2}\$|[€£₹₩])?\s?-(?=[0-9])/.test(oneSpaced(raw))) return { stated: true, sign: -1 };
  return { stated: false, sign: 1 };
}
/** Whether a typed value is negative (money below zero, a duration or percent whose amount starts with "-", a negative count or rate). */
export function valueNegative(v: Record<string, unknown>): boolean {
  if (v.kind === "money") return typeof v.amount_minor === "number" && v.amount_minor < 0;
  if (v.kind === "duration" || v.kind === "percent") return typeof v.amount === "string" && v.amount.startsWith("-");
  if (v.kind === "count") return typeof v.n === "number" && v.n < 0;
  if (v.kind === "rate") return typeof v.quantity === "object" && v.quantity !== null && valueNegative(v.quantity as Record<string, unknown>);
  return false;
}
const plainCompare = oneSpaced;
/** A value's raw form states the value, as far as this screen checks it: a text value's raw is its text and states no figure; a stated sign
 *  (words, a suffix or a minus sign) agrees with the value, and a negative value states its sign (#55 9edda41 `raw_states_value`). */
export function rawStatesValue(v: Record<string, unknown>): boolean {
  const raw = v.raw;
  if (typeof raw !== "string" || !raw.trim()) return false;
  if (v.kind === "text") return typeof v.text === "string" && plainCompare(raw) === plainCompare(v.text) && !freeTextProblem(raw);
  if (v.kind === "none" || v.kind === "date") return !signWord(raw);
  const { stated, sign } = statedSign(raw);
  return (sign < 0) === valueNegative(v) && (stated || !valueNegative(v));
}
