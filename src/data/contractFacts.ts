// THE adapter from the contract-facts wire form to what the screens draw. Nothing else in the UI reads a resolved fact.
//
// Source of truth: the runtime-contracts `ResolvedContext` a document answer carries (`resolved_context`, schema
// aos.resolved-context/v1, v0.3.19), plus the optional fields of runtime-contracts PR #55 (fact.analysis, evidence.confirmation,
// context.analysis). Every status, value and label comes from it; the UI never works a status out of text.
//
// Rendering follows resolved.RENDERING (copied verbatim in rendering.v0.3.19.json): only `in_force` and `deleted` may present a value
// as current. Every other status shows its candidates and evidence LABELLED, never in the current-value position, and `incomplete`
// shows no line at all.
//
// TODO(P5): when runtime-contracts PR #55 is released, drop the optional-field guards below for `analysis` and `confirmation`
// (marked TODO(P5)); when Context Runtime's person-confirmation API exists, `records` (agentic-os /api/knowledge/fact-confirmations)
// may be replaced by what the contract itself carries.
import renderingFile from "./rendering.v0.3.19.json";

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
// could change, like every other reason (runtime-contracts PR #55 drops the "in force with a stated limit" mode).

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

// ── the wire (subset; unknown fields are ignored, missing ones are treated as absent, never as "fine") ──────────────────────────
interface WValue { kind?: string; raw?: string }
interface WConfirmation { person?: string; at?: string; binding?: string; verifier_version?: string; documents?: string[] }
interface WEvidence {
  ref: string; role: string; status: string; kind?: string; source_id?: string; source_version?: string;
  span?: { locator?: string; quote_hash?: string }; extractor?: { kind?: string; id?: string; version?: string }; verification?: string;
  value?: WValue; effective_from?: string; superseded_by?: string; scope?: { subject?: string };
  confirmation?: WConfirmation;                                  // TODO(P5): runtime-contracts PR #55
}
interface WDocAnalysis { source_id?: string; source_version?: string; path?: string; reasons?: string[]; complete?: boolean; unresolved_candidates?: number; pending_confirmations?: number; detail?: string }
interface WFact {
  slot: { family: string; key: string; label: string }; as_of: string; status: string; value?: WValue; evidence?: WEvidence[];
  chain?: { change: string; op: string; effective_from?: string; condition_state?: string; verification?: string;
    confirmation?: WConfirmation }[];                              // TODO(P5): runtime-contracts PR #55 (requested: a relationship's confirmation)
  alternatives?: { refs?: string[]; basis?: string; value?: WValue; applies_from?: string }[]; uncertainty?: string[]; gaps?: string[];
  completeness?: { complete?: boolean };
  analysis?: { documents?: WDocAnalysis[]; reasons?: string[]; complete?: boolean };   // TODO(P5): runtime-contracts PR #55
}
export interface WireContext { schema?: string; as_of?: string; snapshot_id?: string; facts?: WFact[]; analysis?: WDocAnalysis[] }

/** A recorded decision, as agentic-os /api/knowledge/fact-confirmations returns it. */
export interface ConfirmationRecord {
  slot_ref: string; candidate_ref: string; decision: "confirm" | "reject"; person: string; at: string; state: "active" | "invalidated" | string;
  reason?: string; value?: string; file?: string;
}

// ── what the screens draw ────────────────────────────────────────────────────────────────────────────────────────────────
export interface Candidate {
  ref: string; value: string; file: string; appliesFrom: string; basis: string;
  /** a model proposed it and no person has confirmed it */
  model: boolean; modelName: string; verification: string;
  /** the sentence, exactly as the document has it, when the answer quoted it */
  sentence: string;
}
export interface DocumentReasons { file: string; reasons: string[]; unresolved: number; pending: number; detail: string }
export interface Analysis { complete: boolean; reasons: string[]; documents: DocumentReasons[]; unresolved: number; pending: number }
export interface Confirmed { person: string; at: string }
export interface FactView {
  slotRef: string; label: string; status: FactStatus; asOf: string;
  badge: { words: string; glyph: string };
  /** the RENDERING sentence of the status, filled from the fact's own fields */
  meaning: string;
  /** set ONLY for a status whose rule allows a value as current (in force, deleted) */
  current: { value: string; from: string } | null;
  chain: { op: string; value: string; from: string; file: string }[];
  superseded: { value: string; file: string; by: string; from: string }[];
  candidates: Candidate[];
  uncertainty: string[];
  gaps: string[];
  analysis: Analysis | null;
  /** who confirmed the model-proposed item the value rests on (runtime-contracts PR #55 `evidence.confirmation`) */
  confirmedBy: Confirmed[];
  /** a model's proposal waits for a person */
  awaitingConfirmation: boolean;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isStatus = (s: string): s is FactStatus => (STATUSES as string[]).includes(s);
/** `<path>#c<start>-<end>` (Context Runtime's span locator) -> the file name */
export function fileOf(locator: string): string {
  const path = locator.includes("#c") ? locator.slice(0, locator.lastIndexOf("#c")) : locator;
  return path.split("/").pop() ?? path;
}
const valueWords = (v?: WValue) => (v ? (str(v.raw) || (v.kind === "none" ? "none" : "")) : "");

/** The person's name as a person reads it: the installed app's own person is "you". */
export function personWords(p: string): string { return p === "local-owner" ? "you" : p; }
/** "2026-12-06T10:00:00Z" -> "2026-12-06" */
export const dateWords = (at: string) => (typeof at === "string" ? at.slice(0, 10) : "");

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] || `(${k.replace(/_/g, " ")} not stated)`);
}

function analysisOf(f: WFact): Analysis | null {
  const a = f.analysis;                                                     // TODO(P5): always present once PR #55 is released
  if (!a || typeof a !== "object") return null;
  const docs = (Array.isArray(a.documents) ? a.documents : []).map((d) => ({
    file: str(d.path) ? fileOf(str(d.path)) : str(d.source_id), reasons: (d.reasons ?? []).filter((r) => typeof r === "string"),
    unresolved: Number(d.unresolved_candidates) || 0, pending: Number(d.pending_confirmations) || 0, detail: str(d.detail) }));
  const factReasons = (a.reasons ?? []).filter((r) => typeof r === "string");
  const all = Array.from(new Set([...factReasons, ...docs.flatMap((d) => d.reasons)])).sort();
  return { complete: all.length === 0, reasons: factReasons, documents: docs, unresolved: docs.reduce((n, d) => n + d.unresolved, 0),
    pending: docs.reduce((n, d) => n + d.pending, 0) };
}

/** One fact for the screen. ``quoted``: the passages the answer quoted (to show a candidate's sentence when it was quoted). */
export function factView(f: WFact, quoted: QuotedClause[] = []): FactView | null {
  if (!f || typeof f !== "object" || !f.slot || !isStatus(str(f.status))) return null;
  const analysis = analysisOf(f);
  // fail closed: a value status on a partial analysis breaks the contract's rule (owner policy: no value with a caveat); it is drawn as
  // withheld, with its reasons, never as in force without a value
  const status: FactStatus = RENDERING[f.status as FactStatus].may_present_value_as_current && analysis !== null && !analysis.complete
    ? "incomplete" : f.status as FactStatus;
  const rule = RENDERING[status];
  const ev = Array.isArray(f.evidence) ? f.evidence : [];
  const byRef = new Map(ev.map((e) => [e.ref, e]));
  const fileOfRef = (ref: string) => fileOf(str(byRef.get(ref)?.span?.locator) || ref.split("#")[0].split("@")[0]);
  const controlling = ev.filter((e) => e.role === "controlling");
  // the contract's own rule decides; a value is never taken from a candidate, an alternative or a superseded item
  // a value only for a status whose rule allows it, and never on a partial analysis, whatever the reason
  const mayShow = rule.may_present_value_as_current && (analysis === null || analysis.complete);
  const current = mayShow && f.value ? { value: valueWords(f.value) || "none", from: controlling.length ? fileOf(str(controlling[controlling.length - 1].span?.locator)) : "" } : null;
  const candEv = ev.filter((e) => e.role === "candidate");
  const candidates: Candidate[] = [];
  for (const e of candEv) {
    const alt = (f.alternatives ?? []).find((a) => (a.refs ?? []).includes(e.ref));
    const file = fileOf(str(e.span?.locator));
    const model = e.extractor?.kind === "model" && e.verification === "proposed";
    const q = quoted.find((c) => c.file === file && c.slots.includes(f.slot.label.toLowerCase()));
    candidates.push({ ref: e.ref, value: valueWords(e.value) || valueWords(alt?.value), file, appliesFrom: str(alt?.applies_from) || str(e.effective_from),
      basis: str(alt?.basis), model, modelName: model ? `${str(e.extractor?.id)} ${str(e.extractor?.version)}`.trim() : "", verification: str(e.verification), sentence: q?.text ?? "" });
  }
  // an alternative with no candidate item of its own is still a candidate value (before/after a condition)
  for (const a of f.alternatives ?? []) {
    if ((a.refs ?? []).some((r) => candEv.some((e) => e.ref === r))) continue;
    const ref = (a.refs ?? [])[0] ?? "";
    candidates.push({ ref, value: valueWords(a.value), file: ref ? fileOfRef(ref) : "", appliesFrom: str(a.applies_from), basis: str(a.basis), model: false, modelName: "", verification: "", sentence: "" });
  }
  const uncertainty = (f.uncertainty ?? []).filter((u) => typeof u === "string");
  const awaitingConfirmation = candidates.some((c) => c.model) && (uncertainty.includes("proposed_only") || candidates.some((c) => c.model));
  const reasonText = [...(f.gaps ?? []), ...(analysis ? [...new Set([...analysis.reasons, ...analysis.documents.flatMap((d) => d.reasons)])].map((r) => REASON_WORDS[r] ?? r) : []),
    ...uncertainty.map((u) => UNCERTAINTY_WORDS[u] ?? u)].filter(Boolean)[0] ?? "";
  const superseded = ev.filter((e) => e.role === "superseded").map((e) => ({ value: valueWords(e.value), file: fileOf(str(e.span?.locator)),
    by: e.superseded_by ? fileOfRef(e.superseded_by) : "", from: str(byRef.get(str(e.superseded_by))?.effective_from) }));
  const firstCand = candidates[0];
  const meaning = fill(rule.label, {
    as_of: f.as_of, value: current?.value ?? "", controlling: current?.from ?? "", effective_from: str(controlling[0]?.effective_from) || str(superseded[0]?.from),
    superseded_by: superseded[0]?.by ?? "", new: (candidates.find((c) => c.value && c.appliesFrom) ?? candidates.find((c) => c.value && byRef.get(c.ref)?.kind === "change") ?? candidates.find((c) => c.value))?.value ?? "",
    condition: ev.some((e) => e.role === "condition") ? `the condition in ${fileOf(str(ev.find((e) => e.role === "condition")!.span?.locator))}` : "its condition",
    source: firstCand?.file ?? "", reason: reasonText,
  });
  const chain = (f.chain ?? []).map((s) => ({ op: str(s.op), value: valueWords(byRef.get(s.change)?.value), from: str(s.effective_from), file: fileOfRef(s.change) }));
  // who confirmed what the value rests on: a controlling item's, or an applied relationship's, recorded confirmation (TODO(P5): PR #55 fields)
  const seen = new Set<string>();
  const confirmedBy = current ? [...controlling.filter((e) => e.verification === "verified_human").map((e) => e.confirmation),
    ...(f.chain ?? []).filter((s) => s.verification === "verified_human").map((s) => s.confirmation)]
    .filter((c): c is WConfirmation => !!c && typeof c === "object")
    .map((c) => ({ person: str(c.person), at: str(c.at) }))
    .filter((c) => { const k = `${c.person}\u0000${c.at}`; if (seen.has(k)) return false; seen.add(k); return true; }) : [];
  return { slotRef: `${f.slot.family}#slot:${f.slot.key}`, label: str(f.slot.label), status, asOf: str(f.as_of), badge: BADGE[status], meaning,
    current, chain, superseded, candidates, uncertainty, gaps: (f.gaps ?? []).filter((g) => typeof g === "string"), analysis, confirmedBy,
    awaitingConfirmation: awaitingConfirmation && status !== "in_force" && status !== "deleted" };
}

/** A clause the answer quoted, with the slots its line notes name (from the reply's citations). */
export interface QuotedClause { file: string; text: string; slots: string[] }
interface WCitation { locator?: string; passage?: string; added_by_app?: boolean; why?: string; line_status?: { line?: string; statuses?: { slot?: string; status?: string }[] }[] }

export function quotedClauses(citations: unknown): QuotedClause[] {
  if (!Array.isArray(citations)) return [];
  return (citations as WCitation[]).filter((c) => c && c.added_by_app && typeof c.passage === "string").map((c) => ({
    file: (str(c.locator).split(":")[0].split("/").pop() ?? ""), text: str(c.passage),
    slots: (c.line_status ?? []).flatMap((l) => (l.statuses ?? []).map((s) => str(s.slot).toLowerCase())) }));
}

/** Every fact of a document answer, from its `resolved_context` (the contract). An answer without one has no facts to draw. */
export function factsOf(reply: { resolved_context?: unknown; citations?: unknown } | null | undefined): FactView[] {
  const ctx = reply?.resolved_context as WireContext | null | undefined;
  if (!ctx || typeof ctx !== "object" || !Array.isArray(ctx.facts)) return [];
  const quoted = quotedClauses(reply?.citations);
  return ctx.facts.map((f) => factView(f, quoted)).filter((x): x is FactView => x !== null);
}

/** The words for a recorded decision's state. */
export function recordWords(r: ConfirmationRecord): string {
  const who = personWords(r.person), when = dateWords(r.at);
  const what = r.value ? `${r.value}` : "the proposed figure";
  if (r.state === "invalidated") {
    const why = r.reason === "document_changed" ? "a document of this contract changed" : r.reason === "verifier_changed" ? "the verifier changed" : (r.reason || "its inputs changed");
    return `The confirmation of ${what} by ${who} on ${when} no longer applies: ${why}. The figure is withheld again, with its candidate.`;
  }
  if (r.decision === "reject") return `Rejected by ${who} on ${when}: ${what} is not taken as a change of this figure.`;
  return `Confirmed by ${who} on ${when} from a model proposal.`;
}
