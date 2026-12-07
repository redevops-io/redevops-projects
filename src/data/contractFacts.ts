// THE adapter from the server's contract-fact decisions to what the screens draw. Nothing else in the UI reads a fact.
//
// AUTHORITY (owner directive 2026-12-06, "authoritative resolution"): the server sends an `aos.resolution-response/v1` envelope with
// ONE validated `aos.fact-decision/v1` per contractual fact. This screen renders ONLY from those decisions:
//
// * the current-value cell is filled only when a well-formed decision of a supported version says `presentable_current === true`
//   (and the second-line checks below agree); the UI never promotes evidence to current itself;
// * citations, line labels, candidates and confirmations are bound to a decision by fact ref AND resolution_version; one that matches
//   no decision of the answer is shown as unbound, never as current;
// * history is shown as history;
// * an unsupported version, or a missing or malformed decision, fails closed: a figure the answer's resolved context names without a
//   decision is withheld ("no validated decision"), never shown from its evidence.
//
// Second line of defence (never a promotion): presentable is re-derived here from status, analysis_complete and contract_version; a
// decision whose wire flag disagrees, whose value is present when it may not be (or absent when it must be), or that carries reasons, is
// refused; a slot given twice is withheld; an unsupported or missing contract version withholds everything.
//
// Shape: ~/qualification FACTDECISION_SHAPE 2026-12-06 (runtime-contracts #55 `runtime_contracts.graph.decision`, produced by
// context-runtime #117, validated by agentic-os with `validate_resolved.present` before it is sent). Types: src/data/decisionWire.ts.
// TODO(#55/P3a): the field of the reply that carries the envelope is not published; `envelopeOf` is the only place to align.
import renderingFile from "./rendering.v0.3.19.json";
import { CONTRACT_VERSION, DECISION_SCHEMA, ENVELOPE_SCHEMA, type DecisionEntry } from "./decisionWire";

export type FactStatus = "in_force" | "deleted" | "superseded" | "conditional" | "conflicted" | "unresolved" | "incomplete" | "not_stated";
export const STATUSES: FactStatus[] = ["in_force", "deleted", "superseded", "conditional", "conflicted", "unresolved", "incomplete", "not_stated"];

export interface RenderRule { status: FactStatus; may_show_lines: boolean; may_present_value_as_current: boolean; shows: string; label: string }
export const RENDERING: Record<FactStatus, RenderRule> = Object.fromEntries(
  (renderingFile.rendering as RenderRule[]).map((r) => [r.status, r])) as Record<FactStatus, RenderRule>;

/** The badge of each status: the status's own name, in words (the RENDERING sentence says what it means). Never colour alone: the
 *  badge also carries a glyph of its own shape. */
export const BADGE: Record<FactStatus, { words: string; glyph: string }> = {
  in_force: { words: "In force", glyph: "●" },
  deleted: { words: "Deleted", glyph: "⊘" },
  superseded: { words: "Superseded", glyph: "↷" },
  conditional: { words: "Conditional", glyph: "◐" },
  conflicted: { words: "Conflicting", glyph: "⇄" },
  unresolved: { words: "Unresolved", glyph: "?" },
  incomplete: { words: "Withheld", glyph: "▢" },
  not_stated: { words: "Not checked", glyph: "…" },
};

/** Analysis reasons (runtime-contracts PR #55, `AnalysisReason`), in the contract's own words. */
export const REASON_WORDS: Record<string, string> = {
  truncated: "a length, count or work limit stopped the reading",
  timeout: "a deadline stopped the reading",
  not_processed: "a document was not analysed yet, or its analysis is not available",
  unread_candidates: "sentences that could change this were read by no rule and are not resolved",
  model_negative: "only a model's \"no change\" answer says a sentence leaves this alone, and that never suffices",
  unconfirmed: "a model-proposed change waits for a person's confirmation",
  model_unavailable: "model-assisted reading was configured and gave no answer, so sentences no rule read are not resolved",
  model_not_used: "model-assisted reading is not configured, so sentences no rule read are not resolved",
};
// Owner policy 2026-12-06: no reason lets a value be shown. An unconfigured or unavailable model withholds the figures unread sentences
// could change, like every other reason. runtime-contracts PR #55 at 821b03c7 still has the disclosable mode (DISCLOSABLE_REASONS); it is
// to be dropped under that decision, but that change has not landed. This screen applies the policy already: any reason withholds.

/** Uncertainty kinds of runtime-contracts v0.3.19, in plain words. */
export const UNCERTAINTY_WORDS: Record<string, string> = {
  condition_state_unknown: "whether the condition happened is not stated in the documents",
  conflicting_changes: "documents change this differently and nothing in them says which prevails",
  ambiguous_target: "which provision the change applies to cannot be told",
  proposed_only: "only a model proposed this change; a person has not confirmed it",
  partial_coverage: "a document of this contract was not read completely",
  instrument_named_not_present: "a document this contract names is not among your documents",
  unparsed_value: "a value could not be read",
  membership_corroborated_only: "nothing in the document itself ties it to this contract",
  outside_reader_scope: "a related document is outside what you may read",
};

// ── the wire: untrusted shape ────────────────────────────────────────────────────────────────────────────────────────────
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string");
const objs = (v: unknown): Obj[] => arr(v).filter(isObj);
const isStatus = (s: string): s is FactStatus => (STATUSES as string[]).includes(s);
const HEX64 = /^[0-9a-f]{64}$/;

/** Words for the consumer reason classes and the extra decision reason of the FactDecision shape. */
export const CLASS_WORDS: Record<string, string> = {
  malformed: "its record is malformed",
  unsupported_version: "it is in a version of the contract this app cannot read",
  contradictory_status: "its decision contradicts itself",
  duplicate_slot: "the answer gives this figure more than once",
  stale_confirmation: "a confirmation it rests on no longer applies",
  confirmation_mismatch: "a confirmation it rests on does not match it",
  conflict: "documents change this differently and nothing in them says which prevails",
  no_analysis: "the reading of this contract was not reported",
  no_decision: "no validated decision was given for this figure",
};
export const reasonWords = (r: string) => REASON_WORDS[r] ?? UNCERTAINTY_WORDS[r] ?? CLASS_WORDS[r] ?? r;

/** A recorded decision about a model's proposal, as the confirmation endpoint returns it (TODO(P3a): its final record). */
export interface ConfirmationRecord {
  slot_ref: string; candidate_ref: string; decision: "confirm" | "reject"; person: string; at: string; state: "active" | "invalidated" | string;
  reason?: string; value?: string; file?: string; resolution_version?: string;
}

// ── what the screens draw ────────────────────────────────────────────────────────────────────────────────────────────────
export interface Candidate {
  ref: string; value: string; file: string; label: string;
  /** a model proposed it and no person has confirmed it (from the context's evidence for this ref) */
  model: boolean; modelName: string;
  /** the sentence, exactly as the document has it, when the answer quotes it */
  sentence: string;
}
export interface HistoryItem { ref: string; value: string; file: string; label: string }
export interface Unbound { kind: string; ref: string; label: string }
export interface DocumentReasons { file: string; reasons: string[]; unresolved: number; pending: number; detail: string; complete: boolean }
export interface Analysis { complete: boolean; reasons: string[]; documents: DocumentReasons[]; unresolved: number; pending: number }
export interface Confirmed { person: string; at: string }
export interface FactView {
  key: string;
  /** the fact ref and the resolution version every citation, candidate and confirmation of it is bound to */
  slotRef: string; resolutionVersion: string;
  label: string; status: FactStatus; asOf: string;
  badge: { words: string; glyph: string };
  meaning: string;
  /** set ONLY from a decision that permits it, after the second-line checks */
  current: { value: string; from: string } | null;
  basisRefs: string[];
  /** cited evidence of this decision, with its label */
  cited: { ref: string; file: string; label: string }[];
  /** earlier statements: "not currently applicable", never current */
  superseded: HistoryItem[];
  candidates: Candidate[];
  /** entries that name another fact or version: shown as unbound */
  unbound: Unbound[];
  reasons: string[];
  analysis: Analysis | null;
  withheldBecause: string[];
  confirmedBy: Confirmed[];
  awaitingConfirmation: boolean;
  unreadable: boolean;
}
export const UNREADABLE_BADGE = { words: "Could not be read", glyph: "!" };

/** `reg:<registration>/<path>@<sha>#...`, `<path>#c<a>-<b>` or a path -> the file name */
export function fileOf(ref: string): string {
  let l = str(ref);
  if (l.startsWith("reg:")) l = l.slice(4).split("@")[0].split("/").slice(1).join("/");
  else if (l.includes("#c")) l = l.slice(0, l.lastIndexOf("#c"));
  return l.split("/").pop() ?? l;
}
const valueWords = (v: unknown) => { const o = obj(v); return str(o.raw) || (o.kind === "none" ? "none" : ""); };

export function personWords(p: string): string { return p === "local-owner" ? "you" : str(p); }
export const dateWords = (at: string) => str(at).slice(0, 10);

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] || `(${k.replace(/_/g, " ")} not stated)`);
}

function docReasons(d: Obj): DocumentReasons {
  const reasons = strs(d.reasons);
  return { file: str(d.path) ? fileOf(str(d.path)) : str(d.source_id), reasons,
    complete: d.complete === true && Array.isArray(d.reasons) && arr(d.reasons).length === 0,
    unresolved: Number(d.unresolved_candidates) || 0, pending: Number(d.pending_confirmations) || 0, detail: str(d.detail) };
}
function analysisOf(a: unknown): Analysis | null {
  if (!isObj(a)) return null;
  const docs = arr(a.documents).map((d) => (isObj(d) ? docReasons(d) : { file: "", reasons: [], complete: false, unresolved: 0, pending: 0, detail: "" }));
  const reasons = strs(a.reasons);
  const complete = a.complete === true && Array.isArray(a.reasons) && arr(a.reasons).length === 0 && Array.isArray(a.documents) && docs.length > 0 && docs.every((d) => d.complete);
  return { complete, reasons, documents: docs, unresolved: docs.reduce((n, d) => n + d.unresolved, 0), pending: docs.reduce((n, d) => n + d.pending, 0) };
}

function blank(key: string, label: string, slotRef: string, rv: string): FactView {
  return { key, slotRef, resolutionVersion: rv, label: label || "A contract figure", status: "incomplete", asOf: "", badge: BADGE.incomplete, meaning: "",
    current: null, basisRefs: [], cited: [], superseded: [], candidates: [], unbound: [], reasons: [], analysis: null, withheldBecause: [], confirmedBy: [],
    awaitingConfirmation: false, unreadable: false };
}
function unreadable(key: string, label: string, slotRef: string, cls: string, rv = ""): FactView {
  return { ...blank(key, label, slotRef, rv), badge: UNREADABLE_BADGE, meaning: `could not be read, so no value is given: ${reasonWords(cls)}`, withheldBecause: [reasonWords(cls)], unreadable: true };
}
function withheld(key: string, label: string, slotRef: string, cls: string, rv = ""): FactView {
  const why = reasonWords(cls);
  return { ...blank(key, label, slotRef, rv), meaning: fill(RENDERING.incomplete.label, { reason: why }), withheldBecause: [why] };
}

/** The decision's own entries, split into those bound to it (its fact ref and version) and the unbound ones. */
function entries(list: unknown, ref: string, rv: string, kind: string): { bound: DecisionEntry[]; unbound: Unbound[] } {
  const bound: DecisionEntry[] = [], unbound: Unbound[] = [];
  for (const e of arr(list)) {
    if (!isObj(e)) { unbound.push({ kind, ref: "", label: "malformed" }); continue; }
    if (e.fact_ref === ref && e.resolution_version === rv && (e.kind === undefined || e.kind === kind) && str(e.ref)) bound.push(e as unknown as DecisionEntry);
    else unbound.push({ kind, ref: str(e.ref), label: str(e.label) });
  }
  return { bound, unbound };
}

/** One decision, read against the context fact it is about (``fact``: for its label, analysis and evidence labels only). */
export function readDecision(raw: unknown, fact: Obj | null, quoted: QuotedClause[] = [], key = "d0"): FactView {
  const label = str(obj(obj(fact).slot).label);
  if (!isObj(raw)) return unreadable(key, label, "", "malformed");
  const d = raw;
  const ref = str(d.fact_ref), rv = str(d.resolution_version);
  if (!ref || !HEX64.test(rv)) return unreadable(key, label, ref, "malformed", rv);
  if (d.schema !== DECISION_SCHEMA || d.contract_version !== CONTRACT_VERSION) return withheld(key, label, ref, "unsupported_version", rv);
  if (!isStatus(str(d.status)) || typeof d.analysis_complete !== "boolean" || typeof d.presentable_current !== "boolean"
      || !Array.isArray(d.reasons) || !Array.isArray(d.citations) || !Array.isArray(d.candidates) || !Array.isArray(d.history) || !Array.isArray(d.confirmations))
    return unreadable(key, label, ref, "malformed", rv);
  const status = d.status as FactStatus;
  // second line: re-derive presentable; a wire flag that disagrees, or a value where none may be (or none where one must be), is refused
  const derived = RENDERING[status].may_present_value_as_current && d.analysis_complete === true;
  if (derived !== d.presentable_current) return unreadable(key, label, ref, "contradictory_status", rv);
  if (d.presentable_current === true ? !isObj(d.value) : "value" in d) return unreadable(key, label, ref, "contradictory_status", rv);
  const reasons = strs(d.reasons);
  if (d.presentable_current === true && reasons.length) return unreadable(key, label, ref, "contradictory_status", rv);
  // confirmations listed by the decision are exactly its inputs' confirmations
  const inputs = obj(d.inputs);
  // (entries bound to another fact or version are unbound: shown as such, never withholding the figure, never counted)
  const conf = entries(d.confirmations, ref, rv, "confirmation");
  const inputConf = strs(inputs.confirmations).slice().sort();
  const listed = conf.bound.map((e) => str(e.ref)).sort();
  if (listed.join("\u0000") !== inputConf.join("\u0000")) return unreadable(key, label, ref, "confirmation_mismatch", rv);

  const ev = objs(obj(fact).evidence);
  const evOf = (r: string) => ev.find((e) => e.ref === r);
  // second line: a presentable value whose cited controlling evidence is a model's proposal no person confirmed is refused
  if (d.presentable_current === true && arr(d.citations).some((c) => { const e = evOf(str(obj(c).ref));
    return e !== undefined && obj(e.extractor).kind === "model" && e.verification !== "verified_human"; }))
    return unreadable(key, label, ref, "contradictory_status", rv);
  const lower = label.toLowerCase();
  const cand = entries(d.candidates, ref, rv, "candidate");
  const hist = entries(d.history, ref, rv, "history");
  const cit = entries(d.citations, ref, rv, "citation");
  // second line (runtime-contracts #55 at 45522fe1): history is always "not currently applicable"; a citation's label is its
  // evidence item's status
  if (hist.bound.some((h) => h.label !== "not_currently_applicable")) return unreadable(key, label, ref, "contradictory_status", rv);
  if (cit.bound.some((c) => { const e = evOf(str(c.ref)); return !isStatus(str(c.label)) || (e !== undefined && e.status !== c.label); }))
    return unreadable(key, label, ref, "contradictory_status", rv);
  const candidates: Candidate[] = cand.bound.map((c) => {
    const e = obj(evOf(str(c.ref)));
    const x = obj(e.extractor);
    const model = x.kind === "model" && e.verification === "proposed";
    const file = fileOf(str(c.ref));
    const q = quoted.find((qc) => qc.file === file && qc.slots.includes(lower));
    return { ref: str(c.ref), value: valueWords(c.value), file, label: str(c.label), model, modelName: model ? `${str(x.id)} ${str(x.version)}`.trim() : "", sentence: q?.text ?? "" };
  });
  const history: HistoryItem[] = hist.bound.map((h) => ({ ref: str(h.ref), value: valueWords(h.value), file: fileOf(str(h.ref)), label: str(h.label) }));
  const cited = cit.bound.map((c) => ({ ref: str(c.ref), file: fileOf(str(c.ref)), label: str(c.label) }));
  const analysis = analysisOf(obj(fact).analysis);
  const current = d.presentable_current === true ? { value: valueWords(d.value) || "none",
    from: fileOf(str(cited.find((c) => c.label === status)?.ref ?? cited[0]?.ref ?? "")) } : null;
  const shown: FactStatus = current ? status : RENDERING[status].may_present_value_as_current ? "incomplete" : status;
  const why = reasons.map(reasonWords);
  if (!current && RENDERING[status].may_present_value_as_current && !why.length) why.push("the decision does not permit showing a value");
  const meaning = fill(RENDERING[shown].label, {
    as_of: str(d.as_of), value: current?.value ?? "", controlling: current?.from ?? "", effective_from: str(evOf(cited[0]?.ref ?? "")?.effective_from),
    superseded_by: "", new: candidates.find((c) => c.value)?.value ?? "", condition: "its condition", source: candidates[0]?.file ?? "",
    reason: why[0] ?? "",
  });
  // who confirmed what the value rests on: the evidence records whose binding is among the decision's applied confirmations
  const bindings = new Set(inputConf);
  const confirmedBy = current ? ev.filter((e) => e.verification === "verified_human" && isObj(e.confirmation) && bindings.has(str(e.confirmation.binding)))
    .map((e) => ({ person: str(obj(e.confirmation).person), at: str(obj(e.confirmation).at) })).filter((c) => c.person && c.at) : [];
  const queuedOnly = reasons.length > 0 && reasons.every((r) => r === "unconfirmed" || r === "proposed_only");
  return { key, slotRef: ref, resolutionVersion: rv, label: label || "A contract figure", status: shown, asOf: str(d.as_of), badge: BADGE[shown], meaning, current,
    basisRefs: current ? cited.map((c) => c.ref) : [], cited, superseded: history,
    candidates: shown === "incomplete" && !queuedOnly ? [] : candidates, unbound: [...cand.unbound, ...hist.unbound, ...cit.unbound, ...conf.unbound],
    reasons, analysis, withheldBecause: shown === "incomplete" ? why : [], confirmedBy,
    awaitingConfirmation: !current && candidates.some((c) => c.model), unreadable: false };
}

/** The figure as it stands once the recorded decisions are known: a value resting on a confirmation that no longer applies is withheld. */
export function withRecords(fact: FactView, records: ConfirmationRecord[]): FactView {
  if (!fact.current) return fact;
  const voided = (Array.isArray(records) ? records : []).filter((r) => isObj(r) && r.slot_ref === fact.slotRef && r.state === "invalidated" && fact.basisRefs.includes(r.candidate_ref));
  if (!voided.length) return fact;
  const why = reasonWords("stale_confirmation");
  return { ...fact, status: "incomplete", badge: BADGE.incomplete, current: null, basisRefs: [], confirmedBy: [], withheldBecause: [why],
    meaning: fill(RENDERING.incomplete.label, { reason: why }), superseded: [] };
}

/** The records to show with a figure: about its candidates, or a confirmation of exactly what its value rests on. */
export function recordsFor(fact: FactView, records: ConfirmationRecord[]): ConfirmationRecord[] {
  const cands = new Set(fact.candidates.map((c) => c.ref));
  return (Array.isArray(records) ? records : []).filter((r) => isObj(r) && r.slot_ref === fact.slotRef
    && (cands.has(r.candidate_ref) || (fact.basisRefs.includes(r.candidate_ref) && (!r.value || r.value === fact.current?.value))));
}

/** A clause the answer quoted, with the slots its line notes name (from the reply's citations). */
export interface QuotedClause { file: string; text: string; slots: string[] }
export function quotedClauses(citations: unknown): QuotedClause[] {
  return objs(citations).filter((c) => c.added_by_app === true && typeof c.passage === "string").map((c) => ({
    file: (str(c.locator).split(":")[0].split("/").pop() ?? ""), text: str(c.passage),
    slots: objs(c.line_status).flatMap((l) => objs(l.statuses).map((s) => str(s.slot).toLowerCase())) }));
}

/** The `aos.resolution-response/v1` envelope of a reply. TODO(P3a): the reply field that carries it. */
export function envelopeOf(reply: unknown): unknown {
  const r = obj(reply);
  return "resolution" in r ? r.resolution : undefined;
}

const slotRefOf = (f: unknown) => { const s = obj(obj(f).slot); return str(s.family) && str(s.key) ? `${str(s.family)}#slot:${str(s.key)}` : ""; };

/** Every figure of a document answer, rendered only from the envelope's decisions:
 *  - no envelope, or a v0.3.19-shaped answer: every figure the answer names is withheld (no decision);
 *  - an envelope that fails (schema, contract version, malformed top level): every figure withheld;
 *  - a decision that fails: that figure only; two facts or decisions for one slot: that slot only. */
export function factsOf(reply: unknown): FactView[] {
  const r = obj(reply);
  let quoted: QuotedClause[] = [];
  try { quoted = quotedClauses(r.citations); } catch { quoted = []; }
  const env = envelopeOf(r);
  const envObj = obj(env);
  // the context's facts: from the envelope when there is one, else from a v0.3.19-shaped answer (names only: they are all withheld)
  const ctxFacts = arr(obj(env !== undefined ? envObj.context : r.resolved_context).facts);
  if (env === undefined) return ctxFacts.map((f, i) => withheld(`c${i}`, str(obj(obj(f).slot).label), slotRefOf(f), "no_decision"));
  const envFails = !isObj(env) || env.schema !== ENVELOPE_SCHEMA || !Array.isArray(env.decisions) || !isObj(env.context)
    || ("analysis" in obj(env.context) && !Array.isArray(obj(env.context).analysis));
  if (envFails || env.contract_version !== CONTRACT_VERSION) {
    const cls = !envFails && env.contract_version !== CONTRACT_VERSION ? "unsupported_version" : isObj(env) && env.contract_version !== CONTRACT_VERSION ? "unsupported_version" : "malformed";
    const named = ctxFacts.map((f, i) => withheld(`c${i}`, str(obj(obj(f).slot).label), slotRefOf(f), cls));
    return named.length ? named : [withheld("env", "Contract figures of this answer", "", cls)];
  }
  const decisions = arr(env.decisions);
  const factCount = new Map<string, number>(), decCount = new Map<string, number>();
  for (const f of ctxFacts) { const k = slotRefOf(f); if (k) factCount.set(k, (factCount.get(k) ?? 0) + 1); }
  for (const d of decisions) { const k = str(obj(d).fact_ref); if (k) decCount.set(k, (decCount.get(k) ?? 0) + 1); }
  const out: FactView[] = [];
  decisions.forEach((d, i) => {
    const ref = str(obj(d).fact_ref);
    const fact = ctxFacts.find((f) => slotRefOf(f) === ref);
    const label = str(obj(obj(fact).slot).label);
    if (ref && ((decCount.get(ref) ?? 0) > 1 || (factCount.get(ref) ?? 0) > 1)) { out.push(unreadable(`d${i}`, label, ref, "duplicate_slot", str(obj(d).resolution_version))); return; }
    if (ref && !fact) { out.push(unreadable(`d${i}`, label, ref, "malformed", str(obj(d).resolution_version))); return; }   // a decision about no fact of this answer
    try { out.push(readDecision(d, isObj(fact) ? fact : null, quoted, `d${i}`)); }
    catch { out.push(unreadable(`d${i}`, label, ref, "malformed")); }
  });
  ctxFacts.forEach((f, i) => {
    const k = slotRefOf(f);
    if (k && decCount.has(k)) return;
    if (k && (factCount.get(k) ?? 0) > 1) { if (!out.some((o) => o.slotRef === k)) out.push(unreadable(`c${i}`, str(obj(obj(f).slot).label), k, "duplicate_slot")); return; }
    out.push(withheld(`c${i}`, str(obj(obj(f).slot).label), k, "no_decision"));
  });
  return out;
}

export type LineShown = FactStatus | "unreadable" | "unbound" | "history";

/** The label a quoted line is drawn with, taken ONLY from the decision entries its fact ref and resolution version point to (never from
 *  the context's line annotations or the line's own label): the citation entry's label for that ref, "not currently applicable" for a
 *  history entry, and unbound for anything else. A value label is shown only when the decision shows a value. */
export function lineStatus(row: { status?: string; ref?: string; fact_ref?: string; resolution_version?: string }, facts: FactView[]): { status: LineShown; overridden: boolean } {
  const fs = Array.isArray(facts) ? facts : [];
  const fact = fs.find((f) => f.slotRef && f.slotRef === row.fact_ref);
  if (!fact || !row.resolution_version || row.resolution_version !== fact.resolutionVersion) return { status: "unbound", overridden: true };
  if (fact.unreadable) return { status: "unreadable", overridden: true };
  if (fact.status === "incomplete") return { status: "incomplete", overridden: true };
  const r = str(row.ref);
  if (r && fact.superseded.some((h) => h.ref === r)) return { status: "history", overridden: true };
  const entry = r ? fact.cited.find((c) => c.ref === r) : undefined;
  if (!entry || !isStatus(entry.label)) {
    // a candidate line of a withheld figure keeps the figure's status; anything else this decision does not cite is unbound
    if (r && fact.candidates.some((c) => c.ref === r)) return { status: fact.status, overridden: true };
    return { status: "unbound", overridden: true };
  }
  const label = entry.label as FactStatus;
  if (RENDERING[label].may_present_value_as_current && !fact.current) return { status: fact.status, overridden: true };
  return { status: label, overridden: label !== row.status };
}

export function recordWords(r: ConfirmationRecord): string {
  const who = personWords(r.person), when = dateWords(r.at);
  const what = str(r.value) || "the proposed figure";
  if (r.state === "invalidated") {
    const why = r.reason === "document_changed" ? "a document of this contract changed" : r.reason === "verifier_changed" ? "the verifier changed" : (str(r.reason) || "its inputs changed");
    return `The confirmation of ${what} by ${who} on ${when} no longer applies: ${why}. The figure is withheld again, with its candidate.`;
  }
  if (r.decision === "reject") return `Rejected by ${who} on ${when}: ${what} is not taken as a change of this figure.`;
  return `Confirmed by ${who} on ${when} from a model proposal.`;
}
