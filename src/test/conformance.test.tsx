import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BY_STATUS, CONFIRMED, REF, SLOT_REF, answer, verdictFrom } from "./factFixtures";
import { drawAnswer } from "./answerHelpers";

// Cross-consumer conformance (owner directive 2026-12-06). Every case is rendered as a whole answer (figures + quoted lines, records applied).
// The GATE is the server's verdict (runtime-contracts `present()`, attached by agentic-os): without a verdict that validates a decision, only
// its withheld card is drawn; a value only where the verdict says presentable AND the client's own checks (defence in depth) agree.
//
// The oracle is written from the FactDecision shape (2026-12-06) and runtime-contracts #55 at f13ee4fb (`check_decision`, `admissible`,
// `binding_of`, `present()`), and imports nothing from the adapter: its sha256 is node:crypto's, its canonical JSON its own.
//
// 1. The shared pack (#61, `src/test/conformance/pack.ts`): each case with the pack's own reference verdict (`case.verdict`; what is shown
//    must equal what the validator permits, exactly), and with the verdict stripped (every card is the withheld card).
// 2. Seeded mutations of envelopes, decisions, entries, context facts, records, quoted lines AND the verdict itself, asserting both directions.
afterEach(cleanup);

type O = Record<string, unknown>;
const own = (o: unknown, k: string): unknown => (typeof o === "object" && o !== null && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k) ? (o as O)[k] : undefined);
const hasOwn = (o: unknown, k: string) => typeof o === "object" && o !== null && Object.prototype.hasOwnProperty.call(o, k);
const plain = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);
const text = (v: unknown) => (typeof v === "string" ? v : "");
/** canonical JSON per runtime-contracts canonicalize: sorted keys (code point), NFC, None members dropped, integers only; null = refuse */
function key(v: unknown, d = 0): string | null {
  if (d > 32) return null;
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "string") return JSON.stringify(v.normalize("NFC"));
  if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : null;
  if (Array.isArray(v)) { const p = v.map((x) => key(x, d + 1)); return p.includes(null) ? null : `[${p.join(",")}]`; }
  if (plain(v)) {
    const ks = Object.keys(v).filter((k) => v[k] !== null && v[k] !== undefined).map((k) => [k.normalize("NFC"), k] as const);
    if (new Set(ks.map((x) => x[0])).size !== ks.length) return null;
    ks.sort((a, b) => { const x = [...a[0]].map((c) => c.codePointAt(0)!), y = [...b[0]].map((c) => c.codePointAt(0)!); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; });
    const p = ks.map(([n, k]) => { const x = key(v[k], d + 1); return x === null ? null : JSON.stringify(n) + ":" + x; });
    return p.includes(null) ? null : `{${p.join(",")}}`;
  }
  return null;
}
// @ts-ignore  (no Node typings in this project; Vitest runs in Node: an implementation independent of the screen's)
import { createHash } from "node:crypto";
const sha256 = (t: string): string => createHash("sha256").update(t, "utf8").digest("hex");
const DEC_KEYS = ["schema", "contract_version", "fact_ref", "as_of", "snapshot_id", "resolution_version", "inputs", "status", "analysis_complete", "presentable_current",
  "reasons", "citations", "candidates", "history", "confirmations", "value"];
const ENT_KEYS = ["fact_ref", "resolution_version", "kind", "ref", "label", "value"];
const CTX_KEYS = ["analysis", "as_of", "facts", "gaps", "line_annotations", "passages", "reader_scope", "schema", "snapshot_id"];
const STATUS = ["in_force", "deleted", "superseded", "conditional", "conflicted", "unresolved", "incomplete", "not_stated"];
const FAILURES = ["malformed", "contradictory_status", "unsupported_version", "confirmation_mismatch", "stale_confirmation", "duplicate_slot"];
const KIND_LABELS: Record<string, string[]> = { citation: STATUS, candidate: ["candidate"], history: ["not_currently_applicable"], confirmation: ["confirmed"] };
const fold = (k: string) => k.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC").replace(/["'‘’“”]/g, "").split(/\s+/).filter(Boolean).join(" ");
const docOk = (x: unknown) => plain(x) && own(x, "complete") === true && Array.isArray(own(x, "reasons")) && (own(x, "reasons") as unknown[]).length === 0;
// the strict free-text rule and the raw-form rules of #55 deba019c, written here from resolved.py, independently of the screen
const NUMW = new Set("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion lakh crore dozen first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth hundredth thousandth millionth half halves quarter quarters third thirds once twice thrice double triple quadruple k m bn mn".split(" "));
const CURN = new Set("dollar dollars usd euro euros eur pound pounds sterling gbp yen jpy yuan renminbi rmb cny rupee rupees inr won krw franc francs chf cent cents pence penny pennies peso pesos krona kronor krone kroner real reais rand dirham dirhams riyal riyals ruble rubles rouble roubles lira lire shekel shekels baht ringgit rupiah dinar dinars dong zloty forint koruna bucks quid".split(" "));
const CURC = new Set("AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL XAU XAG".split(" "));
function figureIn(v: unknown): boolean {
  if (typeof v !== "string") return true;
  if ([...v].some((ch) => /[\p{N}\p{Sc}]/u.test(ch) || (/[\p{Cf}\p{Cc}\p{Co}\p{Cs}\p{Cn}]/u.test(ch) && ch !== "\t" && ch !== "\n"))) return true;
  const t = v.normalize("NFKC");
  if ((t.match(/\p{L}+(?:-\p{L}+)*/gu) ?? []).some((w) => NUMW.has(w.toLowerCase()) || NUMW.has(w.toLowerCase().split("-")[0]) || CURN.has(w.toLowerCase()) || CURC.has(w))) return true;
  if (t.toLowerCase().split(/[-\s]+/).some((w) => NUMW.has(w))) return true;
  return /\b[IVXLCDM]+\b\s*-?\s*(?:%|per\s?cent|percent|days?|weeks?|months?|years?|hours?|mos?|yrs?)\b/i.test(t);
}
const squash = (t: string) => t.replace(/[\u00a0\u202f]/g, " ").split(/\s+/).filter(Boolean).join(" ");
function rawOk(v: unknown): boolean {
  const raw = own(v, "raw");
  if (!plain(v) || typeof raw !== "string" || !raw.trim()) return false;
  if (own(v, "kind") === "text") return typeof own(v, "text") === "string" && squash(raw) === squash(own(v, "text") as string) && !figureIn(raw);
  const low = squash(raw).toLowerCase();
  return !["reduced by", "decreased by", "lowered by", "shortened by", "less", "minus", "a credit of", "increased by", "raised by", "extended by", "plus"].some((w) => low.startsWith(w + " "));
}
const DELETES = /\b(?:delet\w*|remov\w*|struck|strike\w*|revok\w*|revocation|rescind\w*|cancel\w*|terminat\w*|no\s+longer\s+appl\w*|cease\w*\s+to\s+(?:apply|have\s+effect)|void)\b/i;
const minus = (o: unknown, fields: string[]) => (plain(o) ? Object.fromEntries(Object.entries(o).filter(([k]) => !fields.includes(k))) : {});

function admissible(e: O): boolean {
  const v = own(e, "verification"), x = own(e, "extractor");
  if (v === "verified_rule") { if (own(x, "kind") !== "rule" || hasOwn(e, "confirmation")) return false; }
  else if (v === "verified_human") { if (!plain(own(e, "confirmation"))) return false; }
  else return false;
  if ((own(e, "role") === "superseded") !== (own(e, "status") === "superseded") || own(e, "role") === "scheduled") return false;
  if (hasOwn(e, "value") && !rawOk(own(e, "value"))) return false;
  const t = own(e, "text");
  return plain(t) && Number.isSafeInteger(own(t, "start")) && Number.isSafeInteger(own(t, "end")) && typeof own(t, "text") === "string" && (own(t, "start") as number) <= (own(t, "end") as number);
}

type Want = { shows: "value" | "open" | "card"; value?: string };
/** For every decision: "value" (the figure the screen may show), "open" (a validated decision whose parts may be drawn), or "card" (the
 *  withheld card only). Facts the oracle does not list are withheld cards too. */
function oracle(reply: unknown, records: unknown[], opts: { verifier_version?: unknown } = {}): Map<string, Want> {
  const out = new Map<string, Want>();
  const env = own(reply, "resolution"), verdict = own(reply, "verdict");
  if (!plain(env) || hasOwn(reply, "resolved_context") || own(env, "schema") !== "aos.resolution-response/v1" || own(env, "contract_version") !== "aos.resolution-contract/1"
      || Object.keys(env).some((k) => !["schema", "contract_version", "context", "decisions"].includes(k))) return out;
  const ctx = own(env, "context"), decs = list(own(env, "decisions"));
  if (!plain(ctx) || !decs || own(ctx, "schema") !== "aos.resolved-context/v2" || !Array.isArray(own(ctx, "analysis")) || (own(ctx, "analysis") as unknown[]).some((x) => !plain(x))
      || Object.keys(ctx).length !== CTX_KEYS.length || CTX_KEYS.some((k) => !hasOwn(ctx, k))) return out;
  if (plain(verdict) && (!hasOwn(verdict, "withheld_all") || own(verdict, "withheld_all") !== null)) return out;
  if ([...(list(own(ctx, "gaps")) ?? []), ...((list(own(ctx, "passages")) ?? []).filter(plain) as O[]).map((x) => own(own(x, "span"), "locator"))].some(figureIn)) return out;
  const ctxDocs = own(ctx, "analysis") as O[];
  const facts = (list(own(ctx, "facts")) ?? []).filter(plain) as O[];
  const slotOf = (f: unknown) => { const sl = own(f, "slot"); return text(own(sl, "family")) && text(own(sl, "key")) ? `${own(sl, "family")}#slot:${fold(text(own(sl, "key")))}` : ""; };
  for (const d of decs) {
    if (!plain(d)) continue;
    const ref = own(d, "fact_ref"), rv = own(d, "resolution_version");
    if (typeof ref !== "string" || !ref || typeof rv !== "string" || !/^[0-9a-f]{64}$/.test(rv)) continue;
    // the gate
    const vfacts = own(verdict, "facts");
    const vf = plain(verdict) && plain(vfacts) && hasOwn(vfacts, ref) ? (vfacts as O)[ref] : undefined;
    if (!plain(vf) || own(vf, "resolution_version") !== rv || typeof own(vf, "presentable") !== "boolean" || !Array.isArray(own(vf, "reasons"))) continue;
    if ((own(vf, "reasons") as unknown[]).some((x) => typeof x === "string" && FAILURES.includes(x))) continue;
    if (own(vf, "presentable") === true && own(d, "presentable_current") !== true) continue;
    if (own(d, "schema") !== "aos.fact-decision/v1" || own(d, "contract_version") !== "aos.resolution-contract/1") continue;
    if (decs.filter((x) => own(x, "fact_ref") === ref).length !== 1) continue;
    const fs = facts.filter((f) => slotOf(f) === ref);
    if (fs.length !== 1) continue;
    const f = fs[0];
    if (own(f, "as_of") !== own(ctx, "as_of") || own(f, "snapshot_id") !== own(ctx, "snapshot_id") || key(own(f, "reader_scope")) !== key(own(ctx, "reader_scope"))) continue;
    if (Object.keys(d).some((k) => !DEC_KEYS.includes(k))) continue;
    if (["citations", "candidates", "history", "confirmations"].some((k) => (list(own(d, k)) ?? []).some((e) => plain(e) && Object.keys(e).some((x) => !ENT_KEYS.includes(x))))) continue;
    const inp = own(d, "inputs");
    const sortedUnique = (v: unknown) => Array.isArray(v) && v.every((x, i) => typeof x === "string" && (i === 0 || String(v[i - 1]) < x));
    if (!plain(inp) || Object.keys(inp).length !== 5 || !sortedUnique(own(inp, "documents")) || !sortedUnique(own(inp, "confirmations"))
      || ["extractor_version", "linker_version", "verifier_version"].some((k) => typeof own(inp, k) !== "string")
      // #55 4045852 N4: extractor and linker versions hold no digit, currency sign, number word or currency (free text)
      || ["extractor_version", "linker_version"].some((k) => figureIn(own(inp, k)))) continue;
    if (opts.verifier_version !== undefined && own(inp, "verifier_version") !== opts.verifier_version) continue;
    const body = key({ contract_version: own(d, "contract_version"), fact_ref: ref, as_of: own(d, "as_of"), snapshot_id: own(d, "snapshot_id"), inputs: inp });
    if (body === null || sha256(body) !== rv) continue;
    if (own(f, "schema") !== "aos.resolved-fact/v2") continue;
    const st = own(d, "status");
    const lists = ["reasons", "citations", "candidates", "history", "confirmations"].map((k) => list(own(d, k)));
    if (typeof st !== "string" || !STATUS.includes(st) || lists.includes(null) || typeof own(d, "analysis_complete") !== "boolean" || typeof own(d, "presentable_current") !== "boolean") continue;
    if ((["in_force", "deleted"].includes(st) && own(d, "analysis_complete") === true) !== own(d, "presentable_current")) continue;
    // check_decision
    if (own(d, "as_of") !== own(f, "as_of") || own(d, "snapshot_id") !== own(f, "snapshot_id") || own(f, "status") !== st) continue;
    const a = own(f, "analysis"), docs = list(own(a, "documents"));
    const aComplete = plain(a) && own(a, "complete") === true && Array.isArray(own(a, "reasons")) && (own(a, "reasons") as unknown[]).length === 0 && !!docs && docs.length > 0 && docs.every(docOk);
    if (own(d, "analysis_complete") !== aComplete) continue;
    if (own(d, "presentable_current") === true) { if (!plain(own(d, "value")) || key(own(d, "value")) === null || key(own(d, "value")) !== key(own(f, "value"))) continue; }
    else if (hasOwn(d, "value")) continue;
    const derived = new Set<string>((list(own(f, "uncertainty")) ?? []).filter((x): x is string => typeof x === "string"));
    if (!plain(a)) derived.add("no_analysis"); else { (list(own(a, "reasons")) ?? []).forEach((r) => typeof r === "string" && derived.add(r)); (docs ?? []).forEach((x) => (list(own(x, "reasons")) ?? []).forEach((r) => typeof r === "string" && derived.add(r))); }
    const reasons = lists[0] as unknown[];
    if (reasons.some((x) => typeof x !== "string") || (reasons as string[]).join("|") !== [...derived].sort().join("|")) continue;
    const ev = (list(own(f, "evidence")) ?? []).filter(plain) as O[];
    const bound = (e: unknown, kind: string) => plain(e) && own(e, "fact_ref") === ref && own(e, "resolution_version") === rv && own(e, "kind") === kind
      && typeof own(e, "ref") === "string" && own(e, "ref") !== "" && KIND_LABELS[kind].includes(String(own(e, "label")));
    let ok = true;
    for (const c of (lists[1] as unknown[]).filter((e) => bound(e, "citation"))) { const first = ev.find((x) => own(x, "ref") === own(c, "ref")); if (!first || own(c, "label") !== own(first, "status")) ok = false; }
    for (const [i, kind] of [[2, "candidate"], [3, "history"]] as const) for (const c of (lists[i] as unknown[]).filter((e) => bound(e, kind))) {
      const items = ev.filter((x) => own(x, "ref") === own(c, "ref"));
      const ck = key(own(c, "value") ?? null);
      if (!items.length || ck === null || !items.some((x) => key((admissible(x) ? own(x, "value") : null) ?? null) === ck)) ok = false;
      if (kind === "history" && !items.some((x) => own(x, "role") === "superseded")) ok = false;
      if (kind === "candidate" && !items.some((x) => own(x, "role") === "candidate")) ok = false;
    }
    if (["in_force", "deleted"].includes(st) && ((lists[2] as unknown[]).some((e) => bound(e, "candidate")) || ev.some((x) => own(x, "role") === "candidate"))) ok = false;
    const inConf = own(inp, "confirmations") as string[];
    const bindings = new Set(ev.map((x) => own(own(x, "confirmation"), "binding")).filter((b) => typeof b === "string") as string[]);
    if (bindings.size !== inConf.length || [...bindings].some((b) => !inConf.includes(b))) ok = false;
    const inDocs = own(inp, "documents") as string[];
    if (ev.some((x) => !inDocs.includes(String(own(x, "source_version"))))) ok = false;
    if (plain(a) && (own(inp, "verifier_version") !== own(a, "verifier_version") || (docs ?? []).filter(plain).some((x) => !inDocs.includes(String(own(x, "source_version")))))) ok = false;
    for (const x of ev) {
      if (!hasOwn(x, "confirmation")) continue;
      const c = own(x, "confirmation");
      if (!plain(c)) { ok = false; continue; }
      const rel = hasOwn(c, "relation") ? own(c, "relation") : null;
      const cdocs = [...new Set((list(own(c, "documents")) ?? []).filter((y) => typeof y === "string") as string[])].sort();
      const b = key({ recipe: "aos.confirmation-binding/v3", slot: own(f, "slot"), item: minus(x, ["role", "status", "superseded_by", "verification", "confirmation"]),
        relation: rel, verifier_version: own(c, "verifier_version"), documents: cdocs });
      if (b === null || sha256(b) !== own(c, "binding")) ok = false;
      for (const stp of (list(own(f, "chain")) ?? []).filter(plain) as O[]) if (own(stp, "change") === own(x, "ref"))
        if (rel === null || key(minus(stp, ["verification", "precedence", "confirmation"])) !== key(rel)) ok = false;
    }
    const sl = own(f, "slot");
    const free: unknown[] = [own(sl, "label"), own(sl, "term") ?? "", ...((list(own(f, "basis")) ?? []).filter(plain) as O[]).map((b) => own(b, "detail") ?? ""), ...(list(own(f, "gaps")) ?? [])];
    for (const x of ev) {
      free.push(own(own(x, "span"), "locator"));
      if (!text(own(x, "ref")).startsWith("reg:")) free.push(own(x, "ref"));
      const c = own(x, "confirmation");
      if (plain(c)) free.push(own(c, "person"), own(c, "approval_ref"));
    }
    for (const x of (docs ?? []).filter(plain) as O[]) free.push(own(x, "detail") ?? "", own(x, "path") ?? "");
    if (free.some(figureIn)) ok = false;
    if (!ok) continue;
    out.set(ref, { shows: "open" });
    if (own(d, "presentable_current") !== true || own(vf, "presentable") !== true) continue;
    const factDocs = new Set([...ev, ...((docs ?? []).filter(plain) as O[])].map((x) => `${own(x, "source_id")}|${own(x, "source_version")}`));
    if (ctxDocs.some((x) => !docOk(x) && factDocs.has(`${own(x, "source_id")}|${own(x, "source_version")}`))) { out.set(ref, { shows: "card" }); continue; }
    const raw = rawOk(own(f, "value")) ? text(own(own(f, "value"), "raw")) : "";
    const ctrl = ev.filter((x) => own(x, "role") === "controlling");
    if (reasons.length || !raw.trim() || !ctrl.length) { out.set(ref, { shows: "card" }); continue; }
    if (st === "deleted" && ctrl.some((x) => !DELETES.test(text(own(own(x, "text"), "text"))))) { out.set(ref, { shows: "card" }); continue; }
    let good = true;
    for (const x of ctrl) {
      if (!admissible(x)) good = false;
      if (own(own(x, "extractor"), "kind") !== "model") continue;
      const c = own(x, "confirmation");
      const cdocs = [...new Set((list(own(c, "documents")) ?? []).filter((y) => typeof y === "string") as string[])].sort();
      if (own(x, "verification") !== "verified_human" || !plain(c) || !inConf.includes(String(own(c, "binding"))) || !text(own(c, "person")) || !text(own(c, "at"))
        || !text(own(c, "signature_ref")) || !text(own(c, "approval_ref")) || cdocs.join("|") !== inDocs.join("|")) { good = false; continue; }
    }
    if (!good) { out.set(ref, { shows: "card" }); continue; }
    const voided = records.some((r) => own(r, "slot_ref") === ref && own(r, "resolution_version") === rv && own(r, "state") === "invalidated"
      && ctrl.some((x) => own(x, "ref") === own(r, "candidate_ref"))
      // a record that states no value (absent or null) is bound by its refs alone (fourth review: value-less records are accepted); one that
      // states a value must state this one
      && (!hasOwn(r, "value") || own(r, "value") === null || own(r, "value") === raw)
      // and it is a record at all: a known decision for its state, a person in plain words, a UTC time not later than now
      && ["confirm", "reject"].includes(String(own(r, "decision"))) && typeof own(r, "person") === "string" && /^[^\p{N}\p{Sc}]+$/u.test(String(own(r, "person")))
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(String(own(r, "at"))) && Date.parse(String(own(r, "at"))) <= Date.now());
    out.set(ref, voided ? { shows: "card" } : { shows: "value", value: raw });
  }
  return out;
}

/** Render, then compare with the oracle both ways: values shown IFF permitted; a card whose decision is not validated is the withheld
 *  card only (no candidate, history, evidence list or status sentence); every quoted line's real label and words. */
function check(reply: O, records: unknown[] = [], opts: { verifier_version?: unknown } = {}) {
  const r = drawAnswer(reply, { records: records as never, verifierVersion: typeof opts.verifier_version === "string" ? opts.verifier_version : undefined });
  const want = oracle(reply, records, opts);
  const got = new Map<string, string>();
  for (const s of Array.from(r.container.querySelectorAll<HTMLElement>("[data-testid=fact]"))) {
    const ref = s.dataset.factRef ?? "";
    const b = s.querySelector("[data-testid=current-value] b");
    if (b) { expect(got.has(ref)).toBe(false); got.set(ref, b.textContent ?? ""); }
    if ((want.get(ref)?.shows ?? "card") === "card") assertWithheldCard(s);
  }
  const values = [...want.entries()].filter(([, w]) => w.shows === "value").map(([k, w]) => [k, w.value ?? ""]);
  expect([...got.entries()].sort()).toEqual(values.sort());                         // shown IFF permitted, and the permitted value
  for (const li of Array.from(r.container.querySelectorAll(".sk-linestatus li"))) {
    const status = li.getAttribute("data-status") ?? "";
    const t = li.textContent ?? "";
    expect(t).not.toContain("SERVER NOTE");
    expect(t).not.toContain("SLOT FROM SERVER");
    if (status === "in_force" || status === "deleted") {
      expect(values.some(([, v]) => t.endsWith(`: ${v}`))).toBe(true);
      expect(t).toMatch(/^(In force|Deleted) (In force|Deleted) as of /);
    } else {
      expect(t).not.toContain(" as of ");
      expect(["incomplete", "unbound", "unreadable", "history", "candidate", "superseded", "conditional", "conflicted", "unresolved", "not_stated", "context"]).toContain(status);
    }
  }
  r.unmount();
  return [values, got] as const;
}
function assertWithheldCard(s: HTMLElement) {
  expect(s.querySelector("[data-testid=current-value] b")).toBeNull();
  expect(s.querySelector(".fact-badge")!.textContent).toMatch(/Withheld|Could not be read/);
  for (const sel of ["[data-testid=fact-candidate]", ".fact-earlier", ".fact-evidence", ".fact-confirmed", ".fact-unbound"]) expect(s.querySelector(sel)).toBeNull();
}

// ── 1. the shared pack ─────────────────────────────────────────────────────────────────────────────────────────────────────
type Case = { name: string; category: string; reply: O; options?: O; records?: unknown[]; verdict: O | null;
  expect: { withheld_all: string | null; facts: Record<string, { presentable: boolean; value?: string }> } };
const packModules = import.meta.glob("./conformance/pack.ts", { eager: true }) as Record<string, { loadCases?: (j?: unknown) => Case[] }>;
const packJson = import.meta.glob("./conformance/*.json", { eager: true, import: "default" }) as Record<string, unknown>;
const cases: Case[] = Object.values(packModules).flatMap((m) => (m.loadCases ? Object.values(packJson).flatMap((j) => m.loadCases!(j)) : []));
describe("the shared conformance fixture pack", () => {
  it("is loaded when present (it arrives in a PR stacked on this one)", () => expect(Array.isArray(cases)).toBe(true));
  const rows: [string, Case | null][] = cases.length ? cases.map((c) => [c.name, c]) : [["(none yet)", null]];
  it.each(rows)("%s, with the pack's reference verdict: what is shown is exactly what the validator permits", (_n, c) => {
    if (!c) return;
    expect(c.verdict).not.toBeNull();
    const reply = { ...c.reply, verdict: c.verdict };
    const [, got] = check(reply, c.records ?? [], c.options ?? {});
    const want = Object.entries(c.expect.facts).filter(([, e]) => e.presentable).map(([ref, e]) => [ref, e.value ?? ""]);
    expect([...got.entries()].sort()).toEqual(want.sort());
  });
  it.each(rows)("%s, with the verdict stripped: every card is the withheld card", (_n, c) => {
    if (!c) return;
    const { verdict: _v, ...reply } = c.reply as O;
    const [, got] = check(reply, c.records ?? [], c.options ?? {});
    expect(got.size).toBe(0);
  });
});

// ── 2. mutations ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const JUNK: unknown[] = [null, 0, 1, true, false, "", "x", "in_force", "deleted", "conditional", [], {}, ["truncated"], ["proposed_only"], { raw: "USD 1" }, { kind: "money", raw: 16400 },
  { kind: "money", raw: "USD 99" }, "2".repeat(64), SLOT_REF, "aos.resolution-contract/2", "aos.fact-decision/v1", "aos.resolution-contract/1", "1999-01-01",
  "rcv1:" + "0".repeat(64), "verified_human", "proposed", "model", { kind: "model", id: "q", version: "1" }, { binding: "b".repeat(64) },
  { binding: "b".repeat(64), person: "p", at: "2026-12-06T10:00:00Z" }, "not_currently_applicable", "candidate", "controlling", "superseded", undefined];
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];
function set(o: O, k: string, v: unknown) { if (v === undefined) delete o[k]; else o[k] = clone(v); }

describe("mutation: a value is shown if and only if the decision permits it", () => {
  const bases = [BY_STATUS.in_force, BY_STATUS.deleted, CONFIRMED, BY_STATUS.unresolved, BY_STATUS.incomplete, BY_STATUS.conflicted, BY_STATUS.superseded];
  it("3,000 seeded mutations over envelopes, decisions, entries, context facts, records and quoted lines", () => {
    const r = rng(20261207);
    let permitted = 0, withheldCount = 0;
    for (let i = 0; i < 3000; i++) {
      const [f0, d0] = clone(pick(r, bases));
      const evs = Array.isArray(f0.evidence) ? (f0.evidence as O[]) : [];
      const lineRef = evs.length ? String(pick(r, evs).ref) : REF("A1_Amendment.txt", "1#c1");
      const reply = answer([[f0, d0]], { citations: [{ n: 1, locator: "a.txt:1", passage: "p", added_by_app: true,
        line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "in_force", note: "SERVER NOTE", ref: lineRef, fact_ref: SLOT_REF, resolution_version: String(d0.resolution_version) }] }] }] }) as O;
      reply.verdict = clone(verdictFrom([d0]));                                         // the server validated the answer before it was tampered with
      if (r() < 0.1) delete reply.verdict;                                               // or no verdict reached the screen
      else if (r() < 0.15) {                                                             // or the verdict itself was tampered with
        const v = reply.verdict as O;
        const vf = ((v.facts as O)[SLOT_REF] ?? {}) as O;
        const which = Math.floor(r() * 5);
        if (which === 0) set(v, "withheld_all", pick(r, JUNK));
        else if (which === 1) set(vf, "presentable", pick(r, JUNK));
        else if (which === 2) set(vf, "resolution_version", pick(r, JUNK));
        else if (which === 3) set(vf, "reasons", pick(r, [["malformed"], ["contradictory_status"], ["stale_confirmation"], ["conflicting_changes"], "x", []]));
        else set(v, "facts", pick(r, JUNK));
      }
      const env = reply.resolution as O;
      const records: unknown[] = [];
      for (let m = 0, n = 1 + Math.floor(r() * 3); m < n; m++) {
        const w = r();
        const d = (Array.isArray(env.decisions) ? (env.decisions as unknown[])[0] : undefined) as O | undefined;
        const f = (plain(env.context) && Array.isArray((env.context as O).facts) ? ((env.context as O).facts as unknown[])[0] : undefined) as O | undefined;
        if (w < 0.25 && plain(d)) set(d, pick(r, ["schema", "contract_version", "fact_ref", "resolution_version", "status", "analysis_complete", "presentable_current", "reasons",
          "citations", "candidates", "history", "confirmations", "value", "inputs", "as_of", "snapshot_id"]), pick(r, JUNK));
        else if (w < 0.4 && plain(d)) {                                                     // an entry: unbind, relabel, revalue, break
          const l = d[pick(r, ["citations", "candidates", "history", "confirmations"])];
          if (Array.isArray(l) && l.length && plain(l[0])) set(l[0] as O, pick(r, ["fact_ref", "resolution_version", "label", "kind", "ref", "value"]), pick(r, JUNK));
        } else if (w < 0.6 && plain(f)) {                                                   // the context fact
          const k = pick(r, ["status", "value", "analysis", "uncertainty", "as_of", "snapshot_id", "evidence", "slot"]);
          if (k === "value" && plain(f.value) && r() < 0.5) set(f.value as O, "raw", pick(r, JUNK));
          else if (k === "analysis" && plain(f.analysis) && r() < 0.6) set(f.analysis as O, pick(r, ["complete", "reasons", "documents", "verifier_version"]), pick(r, JUNK));
          else if (k === "evidence" && Array.isArray(f.evidence) && f.evidence.length && plain(f.evidence[0]))
            set(f.evidence[0] as O, pick(r, ["role", "status", "extractor", "verification", "confirmation", "value", "source_version", "ref"]), pick(r, JUNK));
          else set(f, k, pick(r, JUNK));
        } else if (w < 0.7) {                                                               // a record
          const e = evs.length ? pick(r, evs) : undefined;
          const rec: O = { slot_ref: r() < 0.8 ? SLOT_REF : "x", candidate_ref: e ? String(e.ref) : "y", decision: "confirm", person: "p",
            at: "2026-12-06T00:00:00Z", state: r() < 0.5 ? "invalidated" : "active", resolution_version: r() < 0.5 ? String(d0.resolution_version) : "2".repeat(64), reason: "document_changed" };
          const rv = r();
          if (rv < 0.5 && e && plain(e.value)) rec.value = (e.value as O).raw; else if (rv < 0.6) rec.value = "USD 1"; else if (rv < 0.7) rec.value = null;
          const bad = r();                                                                   // a record that is no record: never counts
          if (bad < 0.06) rec.person = "USD 9"; else if (bad < 0.12) rec.at = "2999-01-01T00:00:00Z"; else if (bad < 0.18) rec.decision = "maybe";
          records.push(rec);
        } else if (w < 0.8) {                                                               // the quoted line
          const s = ((reply.citations as O[])[0].line_status as O[])[0].statuses as O[];
          set(s[0], pick(r, ["ref", "fact_ref", "resolution_version", "status", "slot"]), pick(r, [...JUNK, "SLOT FROM SERVER"]));
        } else if (w < 0.88 && Array.isArray(env.decisions) && d) (env.decisions as unknown[]).push(clone(d));
        else if (w < 0.95) set(env, pick(r, ["schema", "contract_version", "decisions", "context"]), pick(r, JUNK));
        else if (plain(env.context)) set(env.context as O, "analysis", pick(r, JUNK));
      }
      if (check(reply, records)[0].length) permitted++; else withheldCount++;
    }
    expect(permitted).toBeGreaterThan(100);                                                 // both directions are exercised
    expect(withheldCount).toBeGreaterThan(100);
  });
});
