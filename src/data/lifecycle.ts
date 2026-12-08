// What a controlling sentence says about time and direction, as runtime-contracts #55 (at 9edda41) reads it: the direction of a relative
// change, a date a sentence states for itself, and the strict whole-sentence lifecycle templates (a revocation, an expiry, a withdrawn
// paragraph or revocation). Defence in depth only: the server's verdict is the gate, and these checks can only withhold.

/** Direction words of a relative change's text (`_DIRECTION_NEG` / `_DIRECTION_POS`). */
export const DIRECTION_NEG = /\b(?:reduced|decreased|lowered|shortened|cut|diminished)\s+by\b|\b(?:shorter|less|lower|fewer)\b|\badjustment\s*\((?:decreased|reduced|lowered)\)|\breduction\b|\bdecrease\b/i;
export const DIRECTION_POS = /\b(?:increased|extended|raised|lengthened|augmented)\s+by\b|\b(?:longer|more|higher|greater)\b|\badjustment\s*\((?:increased|raised)\)|\bextension\b|\bincrease\b/i;
/** An option ("... or ..., at the Customer's option"): which figure applies cannot be told. */
export const OPTION = /\bor\b[^.;]*\boption\b|\boption\b[^.;]*\bor\b|\bat\s+(?:the|its|their)\s+[\w' ]{0,40}\boption\b/i;

const PUNCT: Record<string, string> = { "“": '"', "”": '"', "„": '"', "‘": "'", "’": "'", "–": "-", "—": "-", "−": "-", " ": " " };
/** NFKC, typographic quotes and dashes as plain ones, single spaces. */
export function plainSentence(text: string): string {
  return text.normalize("NFKC").replace(/[“”„‘’–—− ]/g, (c) => PUNCT[c]).split(/\s+/).filter(Boolean).join(" ");
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MON = `(?:${MONTHS.join("|")}|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)`;
const DAY = "[0-9]{1,2}(?:st|nd|rd|th)?";
const DATE = `(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|${DAY} ${MON}\\.?,? [0-9]{4}|${MON}\\.? ${DAY},? [0-9]{4})`;

/** An ISO date from a sentence's date (2023-06-01, 1 June 2023, 1st Jun 2023, June 1, 2023); "" when it is not a valid date. */
export function parseDate(text: string): string {
  const t = text.toLowerCase().replace(/(?<=[0-9])(?:st|nd|rd|th)\b/g, "").replace(/[,.]/g, " ").split(/\s+/).filter(Boolean).join(" ");
  let y: number, mo: number, d: number;
  const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(t);
  if (iso) { y = Number(iso[1]); mo = Number(iso[2]); d = Number(iso[3]); }
  else {
    const parts = t.split(" ");
    if (parts.length !== 3) return "";
    const [dd, mon, yy] = /^[0-9]+$/.test(parts[0]) ? parts : [parts[1], parts[0], parts[2]];
    mo = MONTHS.findIndex((m) => mon === m || (mon.length >= 3 && m.startsWith(mon))) + 1;
    if (!mo || !/^[0-9]+$/.test(dd) || !/^[0-9]+$/.test(yy)) return "";
    y = Number(yy); d = Number(dd);
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return "";
  return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const EFFECT_FROM = new RegExp(`\\bwith effect (?:on and )?from (?<d>${DATE})|\\bas (?:of|from) (?<d2>${DATE})|\\b(?<imm>with immediate effect|immediately|forthwith)\\b`, "gi");
/** The effective date a sentence states for itself: an ISO date, "immediate", "conflict" (two different, or one unreadable), or "". */
export function statedEffect(text: string): string {
  const found = new Set<string>();
  for (const m of plainSentence(text).matchAll(EFFECT_FROM)) {
    const g = m.groups ?? {};
    found.add(g.imm ? "immediate" : parseDate(g.d ?? g.d2 ?? "") || "unreadable");
  }
  if (!found.size) return "";
  if (found.size > 1 || found.has("unreadable")) return "conflict";
  return [...found][0];
}

const TITLE = `(?<q>['"]?)(?<t>[A-Za-z][A-Za-z0-9.'&-]*(?: [A-Za-z0-9][A-Za-z0-9.'&-]*)*?)\\k<q>`;
const NUM = "\\(?(?<n>[0-9]+(?:\\.[0-9]+)*|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\)?";
const DATED = `(?:,? dated (?<d>${DATE}),?)?`;
const EFFECT = `(?:(?:,| -)? with effect (?:on and )?from (?<e>${DATE})|(?:,| -)? as (?:of|from) (?<e1>${DATE})|,? with immediate effect)?`;
/** The lifecycle templates (#55 `LIFECYCLE_TEMPLATES`): a revocation, an expiry or a void patch is read only from a sentence that matches
 *  one IN FULL. Nothing else may be in the sentence. */
const TEMPLATES: [string, RegExp][] = ([
  ["void", `(?:paragraph|para\\.|clause|section) ${NUM} (?:of|in) (?:the )?${TITLE}${DATED} (?:is|shall be) (?:hereby )?(?:withdrawn|deleted|revoked|rescinded)(?: in (?:its|their) entirety| in full)?(?: and (?:is |shall be )?of no(?: further)? effect)?${EFFECT}\\.`],
  ["void_revocation", `the revocation of (?:the )?${TITLE}${DATED}(?: by (?:the )?(?<bq>['"]?)(?<by>[A-Za-z][A-Za-z0-9.'&-]*(?: [A-Za-z0-9][A-Za-z0-9.'&-]*)*?)\\k<bq>)? is (?:hereby )?withdrawn${EFFECT}\\.`],
  ["expiry", `(?:this|the) ${TITLE} (?:expires|will expire|shall expire|shall automatically expire|terminates|shall terminate|will terminate|lapses|shall lapse|ceases to apply|shall cease to apply|ceases to have effect|shall cease to have effect|ceases to be in force) (?:at midnight )?on (?<e>${DATE})\\.`],
  ["expiry", `(?:this|the) ${TITLE} (?:shall remain in force|remains in force|applies|shall apply) until (?<e>${DATE})\\.`],
  ["revocation", `(?:the parties agree that )?(?:the )?${TITLE}${DATED} (?:shall|will) be (?:hereby )?(?:revoked|rescinded|terminated|cancell?ed)(?: in (?:its|their) entirety)? with effect from (?<e>${DATE})\\.`],
  ["revocation", `(?:the parties agree that )?(?:with effect from (?<e0>${DATE}), )?(?:the )?${TITLE}${DATED} (?:is|are) (?:hereby )?(?:revoked|rescinded|terminated|cancell?ed|annulled|withdrawn)(?: in (?:its|their) entirety)?(?: and (?:shall|will) cease to have effect| and is of no (?:further )?effect)?${EFFECT}\\.`],
] as [string, string][]).map(([k, src]) => [k, new RegExp(`^(?:${src})$`, "i")]);
/** Only a strict clause number before the sentence is not part of it; nothing else is stripped. */
const LOCATOR = /^\s*(?:clause )?[0-9]+(?:\.[0-9]+)*\.?\s+/i;

/** The template a whole lifecycle sentence matches, with the effective date it states (ISO, or ""); null when none matches, a date cannot
 *  be read, two effective dates are stated, or a title holds a letter outside ASCII. */
export function matchLifecycle(text: string): { template: string; effective: string } | null {
  const t = plainSentence(text).replace(LOCATOR, "");
  if (!t) return null;
  for (const [template, rx] of TEMPLATES) {
    const m = rx.exec(t);
    if (!m) continue;
    const g = m.groups ?? {};
    const effs = [g.e, g.e0, g.e1].filter((x): x is string => !!x);
    if (effs.length > 1) return null;
    if ([g.t ?? "", g.by ?? ""].some((x) => /[^\x00-\x7f]/.test(x.normalize("NFKC")))) return null;
    for (const x of [g.d, ...effs]) if (x && !parseDate(x)) return null;
    return { template, effective: effs.length ? parseDate(effs[0]) : "" };
  }
  return null;
}
