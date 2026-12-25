// THE adapter from the server's contract-fact decisions to what the screens draw. Nothing else in the UI reads a fact.
//
// ONE VIEW MODEL PER FIGURE. `buildViews(reply, records)` derives, per figure, everything any part of the screen draws: the card, the
// evidence list, every quoted line's label and text (`lines`), and the confirmation records shown with it. The card and the citations
// render from the same view, so they cannot disagree.
//
// AUTHORITY (owner directive 2026-12-06, "authoritative resolution"): the server sends an `aos.resolution-response/v1` envelope with
// ONE validated `aos.fact-decision/v1` per figure (runtime-contracts #55 `runtime_contracts.graph.decision`). A value is shown only
// when the decision says `presentable_current === true` AND the decision checks out against its own fact the way the server's
// `presentable_value(decision, fact)` checks it (`check_decision`): same fact ref, as-of and snapshot; same status; analysis_complete
// equal to the fact's analysis; the decision's value equal to the fact's value in full (raw text included); the reasons the fact
// gives; citations labelled with their evidence's status; candidate and history entries carrying their evidence's value; the
// confirmation set equal to the fact's; the documents covered. The value shown is the FACT's value, after those checks.
// The screen never promotes: anything missing, malformed, unsupported or contradictory withholds that figure (or, for the envelope,
// every figure); records can only withhold; quoted lines never show server text.
//
// Shape: the FactDecision shape of 2026-12-06 (runtime-contracts #55). Types: src/data/decisionWire.ts.
// TODO(#55/P3a): the reply field that carries the envelope (`envelopeOf`), the line fields P3a sends (`ref`, `fact_ref`,
// `resolution_version`), and the confirmation record of the P3a endpoint (`ConfirmationRecord`).
import renderingFile from "./rendering.json";
import { CONTRACT_VERSION, DECISION_SCHEMA, ENVELOPE_SCHEMA } from "./decisionWire";
import { canonicalJson, sha256Hex } from "./sha256";
import { bindingOf, stepsMatchRelation } from "./binding";
import { DELETION_WORDING, freeTextProblem, rawStatesValue, signWord, statedSign, valueNegative } from "./freeText";
import { DIRECTION_NEG, DIRECTION_POS, OPTION, matchLifecycle, plainSentence, statedEffect } from "./lifecycle";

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
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** a field of a wire object, read as an OWN property only (never `__proto__`, `constructor` or anything inherited) */
const get = (o: unknown, k: string): unknown => (isObj(o) && has(o, k) ? o[k] : undefined);
const isStatus = (s: string): s is FactStatus => (STATUSES as string[]).includes(s);
const HEX64 = /^[0-9a-f]{64}$/;
const VALUE_STATUSES = new Set(["in_force", "deleted"]);
const MAX_DEPTH = 32;

/** A canonical, depth-bounded JSON key of a wire value (sorted keys); null when it is too deep or not plain JSON. */
export function canon(v: unknown, depth = 0): string | null {
  if (depth > MAX_DEPTH) return null;
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "string") return JSON.stringify(v.normalize("NFC"));
  if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : null;       // the contract carries no floats
  if (Array.isArray(v)) { const parts = v.map((x) => canon(x, depth + 1)); return parts.some((x) => x === null) ? null : `[${parts.join(",")}]`; }
  if (isObj(v)) {
    const keys = Object.keys(v).sort();
    const parts = keys.map((k) => { const c = canon(v[k], depth + 1); return c === null ? null : `${JSON.stringify(k)}:${c}`; });
    return parts.some((x) => x === null) ? null : `{${parts.join(",")}}`;
  }
  return null;
}

const lookup = (table: Record<string, string>, k: string) => (has(table, k) ? table[k] : undefined);
/** Words for the consumer reason classes of the FactDecision shape, and the decision reason no_analysis. */
export const CLASS_WORDS: Record<string, string> = {
  malformed: "its record is malformed",
  unsupported_version: "it is in a version of the contract this app cannot read",
  contradictory_status: "its decision does not match the figure it is about",
  duplicate_slot: "the answer gives this figure more than once",
  stale_confirmation: "a confirmation it rests on no longer applies",
  confirmation_mismatch: "a confirmation it rests on does not match it",
  unconfirmed_model: "it rests on a model's proposal without a recorded confirmation by a person",
  conflict: "documents change this differently and nothing in them says which prevails",
  no_analysis: "the reading of this contract was not reported",
  no_decision: "no validated decision was given for this figure",
  no_verdict: "the server's check of this figure is missing or did not permit showing it",
  partial_context: "a document of this contract was not read completely",
  // owner decision D6 (agentic-os knowledge/coverage.py): a part the app could not read may bear on the figure; and, while one figure of an
  // answer is withheld for that, the server sends no checked decision (no envelope) for the others either
  access_incomplete: "something the app could not read may bear on it",
  d6_no_decision: "while another figure of this answer is withheld for what the app could not read, the app sends no checked decision for this one",
  legacy_member: "the answer mixes an older form with the checked one",
  // the whole answer withheld before any figure was checked (agentic-os knowledge/facts.py FactsUnavailable.WORDS, the same words)
  not_indexed: "a registered folder has not been read completely",
  not_processed: "a document of your folders changed and is being read again; ask again in a moment",
  timeout: "reading the facts of your documents took too long",
  snapshot_changed: "your documents or your access changed twice while this answer was prepared; ask again",
  not_installed: "the contract-facts component is not installed in this build",
  error: "the contract facts of your documents could not be resolved",
};

/** The reasons the server withholds every figure of an answer for before it checks any (agentic-os knowledge/facts.py FactsUnavailable). */
const SERVER_WITHHELD = new Set(["not_indexed", "not_processed", "timeout", "snapshot_changed", "not_installed", "error"]);
/** Why the server withheld every figure of this answer, in its own words, and what the person does about it. */
export interface ServerWithheld { reason: string; words: string; recovery: string }
/** From reply.contract_facts_withheld (nothing quoted) or reply.contract_facts_partial (passages quoted only from folders read in full),
 *  else from the verdict's withheld_all or contract_facts.unavailable. The words and the recovery are the server's own sentences; one that
 *  states a number (free text never may) is not drawn, and the reason's known words stand in for missing words. null when the server did
 *  not withhold the answer for one of these reasons. */
export function serverWithheldOf(reply: unknown): ServerWithheld | null {
  const whole = get(reply, "contract_facts_withheld"), part = get(reply, "contract_facts_partial");
  const src = isObj(whole) ? whole : isObj(part) ? part : undefined;
  const v = get(reply, "verdict"), cf = get(reply, "contract_facts");
  const reason = [src ? get(src, "reason") : undefined, isObj(v) ? get(v, "withheld_all") : undefined, isObj(cf) ? get(cf, "unavailable") : undefined]
    .find((r): r is string => typeof r === "string" && SERVER_WITHHELD.has(r));
  if (!reason) return null;
  const own = src !== undefined && get(src, "reason") === reason;
  const said = (x: unknown) => { const t = typeof x === "string" ? x.trim() : ""; return t && !freeTextProblem(t) ? t : ""; };
  return { reason, words: (own && said(get(src, "words"))) || CLASS_WORDS[reason], recovery: (own && said(get(src, "recovery"))) || "" };
}

/** A file of a registered folder that was not read, as the server names it (reply.contract_facts_withheld.unread, or
 *  reply.contract_facts_partial.unread when passages from other folders are quoted). */
export interface UnreadFile { folder: string; file: string; why: string; words: string }
const MAX_UNREAD = 20;
/** The unread files the server names when it withheld as not_indexed; only well-formed entries, at most 20. */
export function unreadFilesOf(reply: unknown): UnreadFile[] {
  const whole = get(reply, "contract_facts_withheld");
  const w = isObj(whole) ? whole : get(reply, "contract_facts_partial");
  if (!isObj(w) || get(w, "reason") !== "not_indexed") {
    // no record of its own (some figures are shown): the files and parts of folders that reply.coverage says were not read
    const cov = coverageOf(reply);
    return (cov ? cov.notRead : []).filter((p) => p.kind === "file" && p.part)
      .map((p) => ({ folder: p.folder, file: p.part, why: p.why, words: p.whyWords })).slice(0, MAX_UNREAD);
  }
  return objs(get(w, "unread")).map((u) => ({ folder: str(get(u, "folder")), file: str(get(u, "file")), why: str(get(u, "why")), words: str(get(u, "why_words")) }))
    .filter((u) => u.file !== "").slice(0, MAX_UNREAD);
}

// ── owner decision D6: what could not be read, and which figures it withholds (agentic-os knowledge/coverage.py, reply.coverage) ──────────
// "For authoritative document-derived figures, incomplete access could conceal an amendment, superseding agreement or contradictory
// evidence." The server decides (RULE d6/4); this screen only says what it decided, in its words, and withholds every figure it names.
/** A part the app did not read: a registered folder it cannot read now (folder), a file or subfolder of one (file), a folder whose reading
 *  did not complete (incomplete), or the check itself failing (error). The names are the person's own (shown as names); the sentences are
 *  the server's (shown only when, outside the names, they state no figure). */
export interface CoveragePart { kind: string; folder: string; part: string; why: string; whyWords: string; message: string }
/** A figure the coverage names: withheld (`words`: why, in the server's sentence) or shown despite parts that cannot bear on it. */
export interface CoverageFigure { factRef: string; slot: string; words: string; parts: { part: CoveragePart; why: string }[] }
export interface Coverage { notRead: CoveragePart[]; withheld: CoverageFigure[]; shownDespite: CoverageFigure[]; searched: string }
/** The server's words for what a part that was not read could contain (coverage.WITHHELD_TAIL). */
export const WITHHELD_TAIL = "could contain a later amendment or a superseding agreement of this contract";
const PART_KINDS = new Set(["folder", "file", "incomplete", "error"]);
const MAX_COVERAGE = 200;
/** The figure classes that are withheld for what could not be read: nothing a person confirmed earlier can change them. */
export const COVERAGE_CLASSES = new Set(["access_incomplete", "d6_no_decision"]);

/** A part's name, as the server's sentences give it (coverage.Part.label). */
export function partLabel(p: CoveragePart): string {
  if (p.kind === "error") return "what the app read";
  if (p.kind === "file") return `${p.part} in ${p.folder}`;
  return p.folder || "a registered folder";
}
/** "<part> could not be read" and the like: true of the part (coverage.Part.phrase, the server's words). */
export function partPhrase(p: CoveragePart): string {
  if (p.kind === "folder") return `${partLabel(p)} could not be read`;
  if (p.kind === "error") return "the app could not check what it read against what it could not read";
  if (p.kind === "incomplete") return `${partLabel(p)} was not read completely`;
  if (p.why === "pages_unread") return `${partLabel(p)} was only partly read (${p.whyWords || "some pages could not be read"})`;
  return `${partLabel(p)} was not read (${p.whyWords || "it could not be read"})`;
}
const joinPhrases = (xs: string[]) => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join("; ")}; and ${xs[xs.length - 1]}`);

/** A sentence of the server, or "" when, once the names it carries are taken out, it states a figure (the free-text rule). */
function sentence(text: unknown, names: string[]): string {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return "";
  let rest = t;
  // only a name with a letter in it is taken out: a folder called "2023" never lets "2023" through
  for (const n of [...names].filter((x) => /\p{L}/u.test(x)).sort((a, b) => b.length - a.length)) rest = rest.split(n).join(" ");
  return freeTextProblem(rest) ? "" : t;
}

/** reply.coverage. undefined: the reply has none (every registered folder was read in full). null: it has one this screen cannot read,
 *  so which figures it withholds cannot be told (every figure is then withheld). Otherwise the parts not read, the figures withheld with the
 *  server's reason, the figures shown despite parts that cannot bear on them with why, and the folders searched in full. */
export function coverageOf(reply: unknown): Coverage | null | undefined {
  if (!isObj(reply) || !has(reply, "coverage") || reply.coverage === undefined) return undefined;
  const c = reply.coverage;
  if (!isObj(c) || get(c, "complete") !== false || !["not_read", "withheld", "shown_despite"].every((k) => Array.isArray(get(c, k)))) return null;
  const lists = ["not_read", "withheld", "shown_despite"].map((k) => arr(get(c, k)));
  if (lists.some((l) => l.length > MAX_COVERAGE || l.some((x) => !isObj(x)))) return null;
  const [rawParts, rawHeld, rawShown] = lists as Obj[][];
  const names: string[] = [];
  const name = (v: unknown) => { const t = str(v); if (t) names.push(t, ...t.split("/").filter(Boolean)); return t; };
  for (const p of rawParts) { name(get(p, "folder")); name(get(p, "part")); }
  const notRead: CoveragePart[] = [];
  for (const p of rawParts) {
    const kind = str(get(p, "kind"));
    if (!PART_KINDS.has(kind)) return null;
    notRead.push({ kind, folder: str(get(p, "folder")), part: str(get(p, "part")), why: str(get(p, "why")),
      whyWords: sentence(get(p, "why_words"), names), message: sentence(get(p, "message"), names) });
  }
  if (notRead.length === 0) return null;                                    // incomplete, yet nothing named as not read
  const find = (x: Obj): CoveragePart | null => {
    const kind = str(get(x, "kind")), folder = str(get(x, "folder")), part = str(get(x, "part"));
    return notRead.find((p) => p.kind === kind && p.folder === folder && p.part === part) ?? null;
  };
  const figure = (f: Obj, list: string, whyKey: string): CoverageFigure | null => {
    const factRef = str(get(f, "fact_ref")), slot = str(get(f, "slot"));
    const refs = arr(get(f, list));
    // a figure is named by its canonical fact ref (the slot key as runtime-contracts normalises it): one spelled otherwise could name the
    // same figure twice, withheld and shown, and is a record this screen cannot read
    if (!factRef || factRef !== canonRef(factRef) || !refs.length || refs.some((x) => !isObj(x))) return null;
    const parts: CoverageFigure["parts"] = [];
    for (const x of refs as Obj[]) { const part = find(x); if (!part) return null; parts.push({ part, why: sentence(get(x, whyKey), names) }); }
    // a name the free-text rule refuses as a whole (a number in its contract's title, say) keeps the figure's own name before " (", when
    // that can be shown
    const base = slot.split(" (")[0];
    return { factRef, slot: !freeTextProblem(slot) ? slot : !freeTextProblem(base) ? base : "", words: "", parts };
  };
  const withheld: CoverageFigure[] = [];
  for (const w of rawHeld) {
    const f = figure(w, "because", "related");
    if (!f) return null;
    // the server's sentence; when it cannot be shown, the same sentence made from the parts (coverage.Judgement.reason)
    const phrases = [...new Set(f.parts.map((x) => partPhrase(x.part)))];
    const made = f.parts.every((x) => x.part.kind === "error") ? `not shown because ${joinPhrases(phrases)}`
      : `not shown because ${joinPhrases(phrases)}, and what was not read ${WITHHELD_TAIL}`;
    withheld.push({ ...f, words: sentence(get(w, "words"), names) || made });
  }
  const shownDespite: CoverageFigure[] = [];
  for (const s of rawShown) { const f = figure(s, "unrelated", "unrelated"); if (!f) return null; shownDespite.push(f); }
  const held = new Set(withheld.map((w) => w.factRef));
  if (shownDespite.some((s) => held.has(s.factRef))) return null;           // one figure both withheld and shown: contradictory
  // the folders searched in full: the server's own line of the reply (it names folders only)
  const line = str(get(reply, "text")).split("\n").map((l) => l.trim()).find((l) => /^Searched in full: .+\.$/.test(l)) ?? "";
  return { notRead, withheld, shownDespite, searched: line.length <= 2000 ? line : "" };
}
export const reasonWords = (r: string) => lookup(REASON_WORDS, r) ?? lookup(UNCERTAINTY_WORDS, r) ?? lookup(CLASS_WORDS, r) ?? "a reason this app does not know";

/** A recorded decision about a model's proposal, as agentic-os returns it (#1070 `RECORD_FIELDS`); state active | rejected | invalidated. */
export interface ConfirmationRecord {
  slot_ref: string; candidate_ref: string; decision: "confirm" | "reject"; person: string; at: string; state: "active" | "invalidated" | string;
  reason?: string; value?: string | null; file?: string; resolution_version?: string; fact_ref?: string; id?: string;
  /** the resolution version the decision was taken at (history); `resolution_version` is the current one the record is bound to */
  decided_at_resolution_version?: string;
  /** the confirmation's binding, and the item it made of the proposal (`relation.change`) */
  binding?: string; relation?: { change?: string };
}

// ── the view model ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Candidate { ref: string; value: string; file: string; model: boolean; modelName: string; sentence: string }
export interface HistoryItem { ref: string; value: string; file: string }
export interface Unbound { kind: string; ref: string }
export interface DocumentReasons { file: string; reasons: string[]; unresolved: number; pending: number; detail: string; complete: boolean }
export interface Analysis { complete: boolean; reasons: string[]; documents: DocumentReasons[]; unresolved: number; pending: number }
export interface Confirmed { person: string; at: string }
export type LineShown = FactStatus | "unreadable" | "unbound" | "history" | "context" | "candidate";
export interface LineView { status: LineShown; text: string }
export interface FactView {
  key: string;
  slotRef: string; resolutionVersion: string;
  label: string; status: FactStatus; asOf: string;
  badge: { words: string; glyph: string };
  meaning: string;
  /** set ONLY when the decision permits it and checks out against its fact; the value is the fact's own */
  current: { value: string; from: string } | null;
  /** refs the current value rests on (the controlling evidence) */
  basisRefs: string[];
  /** for each controlling item a person's confirmation produced: its ref and that confirmation's binding (a record of the proposal it came
   *  from is bound to the item only through this exact pair) */
  basisBindings: { ref: string; binding: string }[];
  /** the decision's citations, labelled for THIS view: a value label only beside a current value, else "historical" */
  cited: { ref: string; file: string; shown: string }[];
  superseded: HistoryItem[];
  candidates: Candidate[];
  unbound: Unbound[];
  reasons: string[];
  analysis: Analysis | null;
  withheldBecause: string[];
  confirmedBy: Confirmed[];
  /** records bound to this figure (fact ref, resolution version, candidate or basis ref, value), and invalidations that withheld it */
  records: ConfirmationRecord[];
  awaitingConfirmation: boolean;
  unreadable: boolean;
  /** every quoted line's label and text, by evidence ref (citations, candidates, history); anything else is unbound */
  lines: Record<string, LineView>;
  /** the reason class a withheld card was drawn for (no_verdict, unsupported_version, ...), when it was withheld as a whole */
  withheldClass?: string;
  /** when the server withheld the whole answer before checking any figure: what the person does about it, in the server's words */
  recovery?: string;
}
export const UNREADABLE_BADGE = { words: "Could not be read", glyph: "!" };

export function fileOf(ref: string): string {
  let l = str(ref);
  if (l.startsWith("reg:")) l = l.slice(4).split("@")[0].split("/").slice(1).join("/");
  else if (l.includes("#c")) l = l.slice(0, l.lastIndexOf("#c"));
  return l.split("/").pop() ?? l;
}
/** A value's words: its raw text, which must be a non-empty string (no fallback). */
const rawOf = (v: unknown): string => { const r = get(v, "raw"); return typeof r === "string" && r.trim() ? r : ""; };

export function personWords(p: string): string { return p === "local-owner" ? "you" : str(p); }
export const dateWords = (at: string) => str(at).slice(0, 10);
/** A RENDERING sentence with its placeholders filled. A clause whose value is absent is left out (never a "not stated" placeholder). */
function fill(template: string, values: Record<string, string>): string {
  const v = (k: string) => (has(values, k) ? values[k] : "");
  let t = template;
  // clauses that disappear with their value
  for (const [re, k] of [[/ \(from \{controlling\}\)/, "controlling"], [/ from \{effective_from\}/g, "effective_from"], [/ by \{superseded_by\}/, "superseded_by"],
    [/ by \{controlling\}/, "controlling"], [/ in \{source\}/, "source"], [/: \{reason\}/, "reason"]] as [RegExp, string][])
    if (!v(k)) t = t.replace(re, "");
  if (!v("new")) t = t.replace("{new}", "a change");
  if (!v("condition")) t = t.replace(/\{condition\}/g, "its condition");
  return t.replace(/\{(\w+)\}/g, (_, k: string) => v(k));
}

function docReasons(d: Obj): DocumentReasons {
  const reasons = strs(get(d, "reasons"));
  return { file: str(get(d, "path")) ? fileOf(str(get(d, "path"))) : str(get(d, "source_id")), reasons,
    complete: get(d, "complete") === true && Array.isArray(get(d, "reasons")) && arr(get(d, "reasons")).length === 0,
    unresolved: Number(get(d, "unresolved_candidates")) || 0, pending: Number(get(d, "pending_confirmations")) || 0, detail: str(get(d, "detail")) };
}
function analysisOf(a: unknown): Analysis | null {
  if (!isObj(a)) return null;
  const docs = arr(get(a, "documents")).map((d) => (isObj(d) ? docReasons(d) : { file: "", reasons: [], complete: false, unresolved: 0, pending: 0, detail: "" }));
  const reasons = strs(get(a, "reasons"));
  const complete = get(a, "complete") === true && Array.isArray(get(a, "reasons")) && arr(get(a, "reasons")).length === 0
    && Array.isArray(get(a, "documents")) && docs.length > 0 && docs.every((d) => d.complete);
  return { complete, reasons, documents: docs, unresolved: docs.reduce((n, d) => n + d.unresolved, 0), pending: docs.reduce((n, d) => n + d.pending, 0) };
}
/** The reasons a fact gives (check_decision's derived_reasons): analysis reasons, uncertainty, and no_analysis without an analysis. */
function derivedReasons(f: Obj, a: Analysis | null): string[] {
  const rs = new Set<string>(strs(get(f, "uncertainty")));
  if (a === null) rs.add("no_analysis"); else { a.reasons.forEach((r) => rs.add(r)); a.documents.forEach((d) => d.reasons.forEach((r) => rs.add(r))); }
  return [...rs].sort();
}

function blank(key: string, label: string, slotRef: string, rv: string): FactView {
  return { key, slotRef, resolutionVersion: rv, label: label || "A contract figure", status: "incomplete", asOf: "", badge: BADGE.incomplete, meaning: "",
    current: null, basisRefs: [], basisBindings: [], cited: [], superseded: [], candidates: [], unbound: [], reasons: [], analysis: null, withheldBecause: [], confirmedBy: [],
    records: [], awaitingConfirmation: false, unreadable: false, lines: {} };
}
function unreadable(key: string, label: string, slotRef: string, cls: string, rv = ""): FactView {
  return { ...blank(key, label, slotRef, rv), badge: UNREADABLE_BADGE, meaning: `could not be read, so no value is given: ${reasonWords(cls)}`, withheldBecause: [reasonWords(cls)], unreadable: true,
    withheldClass: cls };
}
function withheld(key: string, label: string, slotRef: string, cls: string, rv = "", words = "", recovery = ""): FactView {
  const why = words || reasonWords(cls);
  return { ...blank(key, label, slotRef, rv), meaning: fill(RENDERING.incomplete.label, { reason: why }), withheldBecause: [why], withheldClass: cls,
    ...(recovery ? { recovery } : {}) };
}

const ENTRY_KINDS: Record<string, string> = { citations: "citation", candidates: "candidate", history: "history", confirmations: "confirmation" };
/** A decision's list, split into entries bound to it (its fact ref, its version, the list's kind, a ref) and unbound ones. */
/** Entry labels: a fixed vocabulary (runtime-contracts #55 `ENTRY_LABELS`), and per kind the labels it may carry. */
const LABELS_OF: Record<string, Set<string>> = {
  citation: new Set(["in_force", "deleted", "superseded", "conditional", "conflicted", "unresolved", "not_stated", "incomplete"]),
  candidate: new Set(["candidate"]), history: new Set(["not_currently_applicable"]), confirmation: new Set(["confirmed"]),
};
function entries(d: Obj, list: string, ref: string, rv: string): { bound: Obj[]; unbound: Unbound[] } {
  const kind = ENTRY_KINDS[list];
  const bound: Obj[] = [], unbound: Unbound[] = [];
  for (const e of arr(get(d, list))) {
    if (isObj(e) && get(e, "fact_ref") === ref && get(e, "resolution_version") === rv && get(e, "kind") === kind && str(get(e, "ref"))
        && LABELS_OF[kind].has(str(get(e, "label")))) bound.push(e);
    else unbound.push({ kind, ref: str(get(e, "ref")) });
  }
  return { bound, unbound };
}

/** runtime-contracts `resolved.admissible`, mirrored: may this evidence item take part in computing anything (a value, a candidate's or a
 *  history entry's value)? Verified (rule by a rule extractor without a confirmation, or a person's confirmation), role and status agree
 *  on superseded, not scheduled, its value's raw text stated, and (v2) its controlling text present. */
function admissible(e: Obj): boolean {
  const v = get(e, "verification"), x = get(e, "extractor");
  if (v === "verified_rule") { if (get(x, "kind") !== "rule" || has(e, "confirmation")) return false; }
  else if (v === "verified_human") { if (!isObj(get(e, "confirmation"))) return false; }
  else return false;
  if ((get(e, "role") === "superseded") !== (get(e, "status") === "superseded")) return false;
  if (get(e, "role") === "scheduled") return false;
  if (has(e, "value") && !(isObj(get(e, "value")) && rawStatesValue(get(e, "value") as Obj))) return false;
  return evidenceText(e) !== null;
}
/** an evidence item's own text (v2 `text: {start, end, text}`), or null */
function evidenceText(e: Obj): string | null {
  const t = get(e, "text");
  return isObj(t) && Number.isSafeInteger(get(t, "start")) && Number.isSafeInteger(get(t, "end")) && typeof get(t, "text") === "string"
    && (get(t, "start") as number) <= (get(t, "end") as number) ? get(t, "text") as string : null;
}

/** The rules #55 (9edda41) reads from a fact's controlling sentences, mirrored: sign words state a relative change only; a relative step's raw
 *  states its sign, which agrees with the direction its text states (both directions, an option or the figure twice: unresolved); a date a
 *  sentence states for itself is the item's effective date, on every item; a revocation, expiry or void patch is read only from a sentence
 *  that matches a lifecycle template in full, dated as its step. "" when they hold. */
function relativeAndLifecycle(f: Obj): string {
  const ev = objs(get(f, "evidence"));
  const chain = objs(get(f, "chain"));
  const byRef = new Map<string, Obj>(); for (const e of ev) { const r = str(get(e, "ref")); if (r && !byRef.has(r)) byRef.set(r, e); }
  const textOf = (e: Obj | undefined) => (e && isObj(get(e, "text")) && typeof get(get(e, "text"), "text") === "string" ? str(get(get(e, "text"), "text")) : null);
  const rawOf_ = (v: unknown) => (isObj(v) ? str(get(v, "raw")) : "");
  // a fact's value is a value, never a change of one
  if (isObj(get(f, "value")) && signWord(rawOf_(get(f, "value")))) return "contradictory_status";
  const ops = new Map<string, Set<string>>();
  for (const st of chain) { const c = str(get(st, "change")); if (!ops.has(c)) ops.set(c, new Set()); ops.get(c)!.add(str(get(st, "op"))); }
  for (const e of ev) {
    const w = signWord(rawOf_(get(e, "value")));
    if (!w) continue;
    const o = ops.get(str(get(e, "ref"))) ?? new Set<string>();
    if (get(e, "kind") !== "change" || o.has("set") || o.has("patch")) return "contradictory_status";
    if (w === "a credit of" && get(get(f, "slot"), "signed") !== true) return "contradictory_status";
  }
  // the controlling text of a value that no relative step computed states the value, not a change of it
  const last = chain.length ? chain[chain.length - 1] : undefined;
  if (isObj(get(f, "value")) && !(last && ["relative", "setref"].includes(str(get(last, "op"))))) {
    for (const c of ev.filter((e) => get(e, "role") === "controlling")) {
      const t = textOf(c), raw = rawOf_(get(c, "value"));
      if (t === null || !raw) continue;
      const lt = oneLine(t).toLowerCase(), lr = oneLine(raw).toLowerCase();
      if (SIGN_FRONT.some((w) => lt.includes(`${w} ${lr}`)) || SIGN_AFTER.some((w) => lt.includes(`${lr} ${w}`))) return "contradictory_status";
    }
  }
  if (isObj(get(f, "analysis"))) {
    for (const st of chain) {
      const e = byRef.get(str(get(st, "change"))), t = textOf(e);
      if (str(get(st, "op")) !== "relative" || !e || !isObj(get(e, "value")) || t === null) continue;
      const v = get(e, "value") as Obj, raw = rawOf_(v);
      const nt = t.normalize("NFKC");
      const neg = DIRECTION_NEG.test(nt), pos = DIRECTION_POS.test(nt);
      if ((neg && pos) || OPTION.test(nt)) return "contradictory_status";
      const w = signWord(raw);
      // the figure without its sign words (in front, or after it)
      const r1 = oneLine(raw);
      const figure = (!w ? r1 : SIGN_FRONT.includes(w) ? r1.slice(w.length) : r1.slice(0, r1.length - w.length)).trim().toLowerCase();
      if (figure && oneLine(t).toLowerCase().split(figure).length - 1 > 1) return "contradictory_status";
      if (!statedSign(raw).stated) return "contradictory_status";              // a relative delta's raw always states its sign
      if ((neg || pos) && valueNegative(v) !== neg) return "contradictory_status";
    }
    // a date a sentence states for itself binds the item's own effective date, on every item
    for (const e of ev) {
      const t = textOf(e);
      if (t === null) continue;
      const stated = statedEffect(t), eff = str(get(e, "effective_from")), signed = str(get(e, "signed"));
      if (stated === "immediate") { if (signed && eff && eff !== signed) return "contradictory_status"; }
      else if (stated && eff !== stated) return "contradictory_status";
    }
    // a revocation, an expiry or a void patch: read from its sentence by a template, in full, dated as its step
    for (const st of chain) {
      const e = byRef.get(str(get(st, "change")));
      if (!e) continue;
      const op = str(get(st, "op"));
      const voidPatch = op === "patch" && !has(e, "value");
      if (op !== "revoke" && !voidPatch) continue;
      if (op === "revoke" && has(e, "value")) return "contradictory_status";
      if (!str(get(st, "effective_from"))) return "contradictory_status";
      const got = matchLifecycle(textOf(e) ?? "");
      if (!got) return "contradictory_status";
      if (got.effective && got.effective !== str(get(st, "effective_from"))) return "contradictory_status";
      if (op === "revoke" ? !["revocation", "expiry"].includes(got.template) : !["void", "void_revocation"].includes(got.template)) return "contradictory_status";
    }
  }
  return "";
}
const oneLine = (t: string) => plainSentence(t);
const SIGN_FRONT = ["reduced by", "decreased by", "lowered by", "shortened by", "less", "minus", "a credit of", "increased by", "raised by", "extended by", "plus"];
const SIGN_AFTER = ["adjustment (decreased)", "adjustment (reduced)", "adjustment (lowered)", "adjustment (increased)", "adjustment (raised)"];

/** check_decision, mirrored: does this decision follow from its fact? (Empty: yes.) Any answer but yes withholds the figure. */
function mismatch(d: Obj, f: Obj, a: Analysis | null, slotRef: string, lists: Record<string, Obj[]>): string {
  if (get(d, "fact_ref") !== slotRef || get(d, "as_of") !== get(f, "as_of") || get(d, "snapshot_id") !== get(f, "snapshot_id")) return "contradictory_status";
  if (get(d, "status") !== get(f, "status")) return "contradictory_status";
  if (get(d, "analysis_complete") !== (a !== null && a.complete)) return "contradictory_status";
  const fv = get(f, "value");
  if (get(d, "presentable_current") === true) {
    const dk = canon(get(d, "value")), fk = canon(fv);
    if (!isObj(get(d, "value")) || dk === null || dk !== fk) return "contradictory_status";
  } else if (has(d, "value")) return "contradictory_status";
  if (strs(get(d, "reasons")).join("\u0000") !== derivedReasons(f, a).join("\u0000") || arr(get(d, "reasons")).length !== strs(get(d, "reasons")).length) return "contradictory_status";
  const ev = objs(get(f, "evidence"));
  const firstOf = new Map<string, Obj>(); for (const e of ev) { const r = str(get(e, "ref")); if (r && !firstOf.has(r)) firstOf.set(r, e); }
  for (const c of lists.citations) { const e = firstOf.get(str(get(c, "ref"))); if (!e || get(c, "label") !== get(e, "status")) return "contradictory_status"; }
  // candidate and history entries: an evidence item of the fact; their value is the item's value when the item is admissible, else none
  for (const name of ["candidates", "history"]) for (const c of lists[name]) {
    const items = ev.filter((e) => get(e, "ref") === get(c, "ref"));
    if (!items.length) return "contradictory_status";
    const ck = canon(get(c, "value") ?? null);
    if (ck === null || !items.some((e) => canon((admissible(e) ? get(e, "value") : null) ?? null) === ck)) return "contradictory_status";
    if (name === "history" && (get(c, "label") !== "not_currently_applicable" || !items.some((e) => get(e, "role") === "superseded"))) return "contradictory_status";
    if (name === "candidates" && !items.some((e) => get(e, "role") === "candidate")) return "contradictory_status";
  }
  // a value status lists no candidates (resolved.py: an in-force or deleted fact has no candidate)
  if (VALUE_STATUSES.has(str(get(d, "status"))) && (lists.candidates.length || ev.some((e) => get(e, "role") === "candidate"))) return "contradictory_status";
  // every confirmation: bound (v3, data/binding.ts) to this slot, the item's content, its relation, the verifier and the documents; every
  // chain step that applies the confirmed item is exactly the confirmed relation
  for (const e of ev) {
    const c = get(e, "confirmation");
    if (c === undefined) continue;
    if (!isObj(c)) return "confirmation_mismatch";
    const b = bindingOf({ slot: get(f, "slot"), item: e, relation: has(c, "relation") ? c.relation : null, verifierVersion: get(c, "verifier_version"), documents: strs(get(c, "documents")) });
    if (b === null || b !== get(c, "binding")) return "confirmation_mismatch";
    if (!stepsMatchRelation(arr(get(f, "chain")), str(get(e, "ref")), has(c, "relation") ? c.relation : null)) return "confirmation_mismatch";
  }
  // the strict free-text rule: what is shown as it is states no figure
  const slot = get(f, "slot");
  const free: unknown[] = [get(slot, "label"), get(slot, "term") ?? "", ...objs(get(f, "basis")).map((b) => get(b, "detail") ?? ""), ...arr(get(f, "gaps"))];
  for (const e of ev) {
    free.push(get(get(e, "span"), "locator"));
    if (!str(get(e, "ref")).startsWith("reg:")) free.push(get(e, "ref"));
    const c = get(e, "confirmation");
    if (isObj(c)) free.push(get(c, "person"), get(c, "approval_ref"));
  }
  for (const x of objs(get(get(f, "analysis"), "documents"))) free.push(get(x, "detail") ?? "", get(x, "path") ?? "");
  if (free.some((t) => freeTextProblem(t))) return "malformed";
  const timeAndSign = relativeAndLifecycle(f);
  if (timeAndSign) return timeAndSign;
  const bindings = new Set(ev.map((e) => get(get(e, "confirmation"), "binding")).filter((b): b is string => typeof b === "string"));
  const inputs = get(d, "inputs");
  const inConf = strs(get(inputs, "confirmations"));
  if (bindings.size !== new Set(inConf).size || [...bindings].some((b) => !inConf.includes(b))) return "confirmation_mismatch";
  const docs = new Set(strs(get(inputs, "documents")));
  if (ev.some((e) => !docs.has(str(get(e, "source_version"))))) return "contradictory_status";
  const fa = get(f, "analysis");
  if (isObj(fa)) {
    if (get(inputs, "verifier_version") !== get(fa, "verifier_version")) return "contradictory_status";
    if (objs(get(fa, "documents")).some((x) => !docs.has(str(get(x, "source_version"))))) return "contradictory_status";
  }
  return "";
}

/** One figure's view, from its decision and its fact. */
const DECISION_KEYS = new Set(["schema", "contract_version", "fact_ref", "as_of", "snapshot_id", "resolution_version", "inputs", "status", "analysis_complete",
  "presentable_current", "reasons", "citations", "candidates", "history", "confirmations", "value"]);
const ENTRY_KEYS = new Set(["fact_ref", "resolution_version", "kind", "ref", "label", "value"]);
const INPUT_KEYS = ["documents", "extractor_version", "linker_version", "verifier_version", "confirmations"];
const extra = (o: Obj, allowed: Set<string>) => Object.keys(o).some((k) => !allowed.has(k));
/** a list of strings, sorted and without duplicates (the canonical form of the inputs' lists) */
const canonicalList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string") && v.every((x, i) => i === 0 || (v[i - 1] as string) < (x as string));

/** The server's verdict on one figure (agentic-os runs runtime-contracts `present()` and attaches it): the gate. */
export interface Verdict { withheld_all: string | null; facts: Record<string, { presentable: boolean; reasons: string[]; resolution_version: string }> }
export interface ViewOptions { /** the verifier version this app accepts, when it pins one */ verifierVersion?: string }

/** Reasons of a verdict that say the decision itself failed validation: such a figure is drawn as the withheld card only. */
const FAILURE_CLASSES = new Set(["malformed", "contradictory_status", "unsupported_version", "confirmation_mismatch", "stale_confirmation", "duplicate_slot"]);
/** The verdict's entry for a fact ref: own properties only, a plain object, under a verdict whose withheld_all is exactly null. */
function verdictFor(verdict: unknown, ref: string): Obj | null {
  if (!isObj(verdict) || !has(verdict, "withheld_all") || verdict.withheld_all !== null) return null;
  const facts = get(verdict, "facts");
  if (!isObj(facts) || !has(facts, ref)) return null;
  const e = facts[ref];
  return isObj(e) ? e : null;
}

function viewOf(d: unknown, f: Obj | null, _quoted: QuotedClause[], key: string, verdict: unknown, opts: ViewOptions, ctxDocs: Obj[]): FactView {
  const label = str(get(get(f, "slot"), "label"));
  if (!isObj(d)) return unreadable(key, label, "", "malformed");
  const ref = str(get(d, "fact_ref")), rv = str(get(d, "resolution_version"));
  if (!ref || !HEX64.test(rv)) return unreadable(key, label, ref, "malformed", rv);
  // THE GATE, before anything is read from the decision: the server's verdict for this fact AND this resolution version. Without one, or
  // with a failure class, only the withheld card is drawn: no status sentence, candidate, history, citation or line label.
  const vf = verdictFor(verdict, ref);
  if (vf === null || get(vf, "resolution_version") !== rv || typeof get(vf, "presentable") !== "boolean" || !Array.isArray(get(vf, "reasons")))
    return withheld(key, label, ref, "no_verdict", rv);
  const failure = strs(get(vf, "reasons")).find((r) => FAILURE_CLASSES.has(r));
  if (failure) return withheld(key, label, ref, failure, rv);
  if (get(vf, "presentable") === true && get(d, "presentable_current") !== true) return withheld(key, label, ref, "contradictory_status", rv);
  if (get(d, "schema") !== DECISION_SCHEMA || get(d, "contract_version") !== CONTRACT_VERSION) return withheld(key, label, ref, "unsupported_version", rv);
  if (!f) return unreadable(key, label, ref, "malformed", rv);
  // defence in depth: no extra members; canonical inputs; the resolution version derives from them; the fact is a v2 fact
  if (extra(d, DECISION_KEYS) || ["citations", "candidates", "history", "confirmations"].some((k) => arr(get(d, k)).some((e) => isObj(e) && extra(e, ENTRY_KEYS))))
    return unreadable(key, label, ref, "malformed", rv);
  const inputs = get(d, "inputs");
  if (!isObj(inputs) || Object.keys(inputs).length !== INPUT_KEYS.length || INPUT_KEYS.some((k) => !has(inputs, k))
      || !canonicalList(get(inputs, "documents")) || !canonicalList(get(inputs, "confirmations"))
      || ["extractor_version", "linker_version", "verifier_version"].some((k) => typeof get(inputs, k) !== "string")
      // #55 4045852 (N4): the extractor and linker versions are shown like free text, so they carry no figure (a producer spells digits
      // with resolved.digit_free)
      || ["extractor_version", "linker_version"].some((k) => freeTextProblem(get(inputs, k))))
    return unreadable(key, label, ref, "malformed", rv);
  if (opts.verifierVersion !== undefined && get(inputs, "verifier_version") !== opts.verifierVersion) return withheld(key, label, ref, "unsupported_version", rv);
  const body = canonicalJson({ contract_version: get(d, "contract_version"), fact_ref: ref, as_of: get(d, "as_of"), snapshot_id: get(d, "snapshot_id"), inputs });
  if (body === null || sha256Hex(body) !== rv) return unreadable(key, label, ref, "contradictory_status", rv);
  if (get(f, "schema") !== "aos.resolved-fact/v2") return withheld(key, label, ref, "unsupported_version", rv);
  const status = str(get(d, "status"));
  if (!isStatus(status) || typeof get(d, "analysis_complete") !== "boolean" || typeof get(d, "presentable_current") !== "boolean"
      || ["reasons", "citations", "candidates", "history", "confirmations"].some((k) => !Array.isArray(get(d, k))) || !isObj(get(d, "inputs")))
    return unreadable(key, label, ref, "malformed", rv);
  // presentable is derived, never free
  if ((VALUE_STATUSES.has(status) && get(d, "analysis_complete") === true) !== get(d, "presentable_current")) return unreadable(key, label, ref, "contradictory_status", rv);
  const lists = { citations: entries(d, "citations", ref, rv), candidates: entries(d, "candidates", ref, rv), history: entries(d, "history", ref, rv),
    confirmations: entries(d, "confirmations", ref, rv) };
  const bound = { citations: lists.citations.bound, candidates: lists.candidates.bound, history: lists.history.bound, confirmations: lists.confirmations.bound };
  const analysis = analysisOf(get(f, "analysis"));
  const why = mismatch(d, f, analysis, ref, bound);
  if (why) return unreadable(key, label, ref, why, rv);
  const ev = objs(get(f, "evidence"));
  const inConf = new Set(strs(get(get(d, "inputs"), "confirmations")));
  const controlling = ev.filter((e) => get(e, "role") === "controlling");
  let current: FactView["current"] = null;
  let confirmedBy: Confirmed[] = [];
  const reasons = strs(get(d, "reasons"));
  // a value only when the verdict for this version says presentable
  const permitted = get(vf, "presentable") === true;
  // and a document of this figure that the context reports as analysed in part withholds it
  const docsOfFact = new Set([...ev.map((e) => `${str(get(e, "source_id"))}\u0000${str(get(e, "source_version"))}`),
    ...objs(get(get(f, "analysis"), "documents")).map((x) => `${str(get(x, "source_id"))}\u0000${str(get(x, "source_version"))}`)]);
  const ctxPartial = ctxDocs.some((x) => !docReasons(x).complete && docsOfFact.has(`${str(get(x, "source_id"))}\u0000${str(get(x, "source_version"))}`));
  if (get(d, "presentable_current") === true && (!permitted || ctxPartial))
    return withheld(key, label, ref, !permitted ? "no_verdict" : "partial_context", rv);
  if (get(d, "presentable_current") === true) {
    // a value status carries no uncertainty and no reason (the contract refuses an in-force fact with one): withhold
    if (reasons.length) return unreadable(key, label, ref, "contradictory_status", rv);
    const value = isObj(get(f, "value")) && rawStatesValue(get(f, "value") as Obj) && !signWord(rawOf(get(f, "value"))) ? rawOf(get(f, "value")) : "";
    if (!value) return unreadable(key, label, ref, "malformed", rv);                                             // no "none" fallback
    if (!controlling.length) return unreadable(key, label, ref, "contradictory_status", rv);
    // every controlling item is admissible; a model-made one needs an applied confirmation by a named person at a stated time, whose
    // binding (recomputed, binding.ts) and documents match, and which names its approval and signature (the server verifies those)
    for (const e of controlling) {
      if (!admissible(e)) return unreadable(key, label, ref, "contradictory_status", rv);
      if (get(get(e, "extractor"), "kind") !== "model") continue;
      const c = get(e, "confirmation");
      const docs = strs(get(get(d, "inputs"), "documents"));
      if (get(e, "verification") !== "verified_human" || !isObj(c) || !inConf.has(str(get(c, "binding"))) || !str(get(c, "person")) || !str(get(c, "at"))
          || !str(get(c, "signature_ref")) || !str(get(c, "approval_ref"))
          || [...new Set(strs(get(c, "documents")))].sort().join("\u0000") !== docs.join("\u0000"))
        return withheld(key, label, ref, "unconfirmed_model", rv);
      // (the binding itself, v3, and the relation of every step that applies the item, are checked for every confirmed item in mismatch())
      confirmedBy.push({ person: str(get(c, "person")), at: str(get(c, "at")) });
    }
    const main = controlling[controlling.length - 1];
    // a deletion's controlling text states a deletion
    if (status === "deleted" && controlling.some((e) => !DELETION_WORDING.test(evidenceText(e) ?? ""))) return unreadable(key, label, ref, "contradictory_status", rv);
    current = { value, from: fileOf(str(get(main, "ref"))) };
  }
  const shown: FactStatus = current ? (status as FactStatus) : VALUE_STATUSES.has(status) ? "incomplete" : (status as FactStatus);
  const evOf = (r: string) => ev.find((e) => get(e, "ref") === r);
  const candidates: Candidate[] = bound.candidates.map((c) => {
    const e = obj(evOf(str(get(c, "ref"))));
    const x = get(e, "extractor");
    const model = get(x, "kind") === "model" && get(e, "verification") === "proposed";
    const file = fileOf(str(get(c, "ref")));
    // the sentence, exactly as the document has it: the evidence item's own text (v2 `text: {start, end, text}`), nothing else
    return { ref: str(get(c, "ref")), value: rawOf(get(c, "value")), file, model, modelName: model ? `${str(get(x, "id"))} ${str(get(x, "version"))}`.trim() : "",
      sentence: evidenceText(e) ?? "" };
  });
  const history: HistoryItem[] = bound.history.map((h) => ({ ref: str(get(h, "ref")), value: rawOf(get(h, "value")), file: fileOf(str(get(h, "ref"))) }));
  const cited = bound.citations.map((c) => {
    const l = str(get(c, "label"));
    return { ref: str(get(c, "ref")), file: fileOf(str(get(c, "ref"))), shown: current ? l : VALUE_STATUSES.has(l) ? "historical" : l };
  });
  const whyWords = reasons.map(reasonWords);
  if (!current && VALUE_STATUSES.has(status) && !whyWords.length) whyWords.push("the decision does not permit showing a value");
  const queuedOnly = reasons.length > 0 && reasons.every((r) => r === "unconfirmed" || r === "proposed_only");
  const showCands = shown !== "incomplete" || queuedOnly;
  const view: FactView = { key, slotRef: ref, resolutionVersion: rv, label: label || "A contract figure", status: shown, asOf: str(get(d, "as_of")), badge: BADGE[shown],
    meaning: fill(RENDERING[shown].label, { as_of: str(get(d, "as_of")), value: current?.value ?? "", controlling: current?.from ?? "",
      effective_from: str(get(controlling[0], "effective_from")), superseded_by: "",
      // the conditional change's value (the candidate that is a change), never just the first candidate
      new: candidates.find((c) => c.value && get(evOf(c.ref), "kind") === "change")?.value ?? "", condition: "",
      source: candidates[0]?.file ?? "", reason: whyWords[0] ?? "" }),
    current, basisRefs: current ? controlling.map((e) => str(get(e, "ref"))) : [],
    basisBindings: current ? controlling.filter((e) => str(get(get(e, "confirmation"), "binding"))).map((e) => ({ ref: str(get(e, "ref")), binding: str(get(get(e, "confirmation"), "binding")) })) : [],
    cited, superseded: history,
    candidates: showCands ? candidates : [], unbound: [...lists.candidates.unbound, ...lists.history.unbound, ...lists.citations.unbound, ...lists.confirmations.unbound],
    reasons, analysis, withheldBecause: shown === "incomplete" ? whyWords : [], confirmedBy, records: [],
    awaitingConfirmation: !current && candidates.some((c) => c.model), unreadable: false, lines: {} };
  view.lines = linesOf(view);
  return view;
}

/** The label and text of every line of this figure, built only from the view's decision entries (never from text the server sent: no
 *  line number, slot name or note of a quoted line is ever drawn). A candidate's line is labelled "candidate", never a status. */
function linesOf(v: FactView): Record<string, LineView> {
  const out: Record<string, LineView> = Object.create(null);
  if (v.unreadable) return out;                                   // every line of an unreadable figure is unbound (see lineFor)
  const put = (ref: string, lv: LineView) => { if (ref && !(ref in out)) out[ref] = lv; };
  if (v.status === "incomplete") {
    for (const r of [...v.cited.map((c) => c.ref), ...v.candidates.map((c) => c.ref), ...v.superseded.map((h) => h.ref)]) put(r, { status: "incomplete", text: WITHHELD_LINE });
    return out;
  }
  for (const h of v.superseded) put(h.ref, { status: "history", text: `An earlier statement${h.value ? ` (${h.value})` : ""}; not currently applicable` });
  for (const c of v.candidates) put(c.ref, { status: "candidate", text: `A candidate${c.value ? ` (${c.value})` : ""}; not the current value` });
  for (const c of v.cited) {
    if (v.current && v.basisRefs.includes(c.ref) && VALUE_STATUSES.has(c.shown))
      put(c.ref, { status: c.shown as FactStatus, text: `${v.status === "deleted" ? "Deleted" : "In force"} as of ${v.asOf}: ${v.current.value}` });
    else if (c.shown === "historical") put(c.ref, { status: "history", text: "An earlier statement; not currently applicable" });
    else put(c.ref, { status: isStatus(c.shown) && !VALUE_STATUSES.has(c.shown) ? c.shown : "context", text: `${cap(STATUS_WORD[c.shown] ?? "context")}; not the current value` });
  }
  return out;
}
const WITHHELD_LINE = "Withheld; no value is given";
const UNBOUND_LINE = "Not bound to a checked figure of this answer; not the current value";
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const STATUS_WORD: Record<string, string> = { superseded: "superseded", conditional: "conditional", conflicted: "conflicting", unresolved: "unresolved", not_stated: "not checked", incomplete: "withheld" };

/** The figure once the recorded decisions are known. A record counts only when it is bound to this figure: its fact ref, this resolution
 *  version, a candidate or basis ref of this decision, and that item's value. Nothing of an unbound record (its value, its person) is ever
 *  drawn. An invalidated confirmation of what the value rests on withholds the figure everywhere (card, evidence, quoted lines); an
 *  invalidated record of a candidate of a current figure says nothing beside the current value. */
export function applyRecords(view: FactView, given: unknown): FactView {
  if (view.unreadable || (view.status === "incomplete" && !view.candidates.length)) return { ...view, records: [] };
  const rs = readableRecords(given);
  const candVal = new Map(view.candidates.map((c) => [c.ref, c.value]));
  // the record's value must be the value this decision gives the item (none when the decision gives none), so no value is ever taken
  // from a record; a record that states no value (absent or null) is bound by its refs alone and shows its person, never a value
  const val = (r: ConfirmationRecord) => (has(r as unknown as object, "value") && r.value !== null ? r.value : "");
  const factOf = (r: ConfirmationRecord) => (has(r as unknown as object, "fact_ref") ? get(r, "fact_ref") : get(r, "slot_ref"));
  // what a record rests on, among the current value's basis: the proposal itself, or the item a person's confirmation made of it (the
  // record's relation.change), and then only when that item carries this record's own binding
  const onBasis = (r: ConfirmationRecord) => view.basisRefs.includes(str(r.candidate_ref)) || (str(r.binding) !== ""
    && view.basisBindings.some((b) => b.ref === str(get(get(r, "relation"), "change")) && b.binding === str(r.binding)));
  const bound = rs.filter((r) => factOf(r) === view.slotRef && get(r, "slot_ref") === view.slotRef && get(r, "resolution_version") === view.resolutionVersion && (
      // a candidate's record: its value must be the decision's value for it; when the decision gives none (a proposal's value is not
      // admissible), the record's value is never drawn
      (candVal.has(str(r.candidate_ref)) && (val(r) === "" || candVal.get(str(r.candidate_ref)) === val(r) || candVal.get(str(r.candidate_ref)) === ""))
      || (view.current !== null && onBasis(r) && (val(r) === "" || val(r) === view.current.value))))
    .map((r) => (candVal.get(str(r.candidate_ref)) === "" || val(r) === "" ? { ...r, value: undefined } : r));
  if (view.current && bound.some((r) => r.state === "invalidated" && onBasis(r))) {
    const why = reasonWords("stale_confirmation");
    const w: FactView = { ...view, status: "incomplete", badge: BADGE.incomplete, current: null, basisRefs: [], basisBindings: [], confirmedBy: [], withheldBecause: [why], withheldClass: "stale_confirmation",
      meaning: fill(RENDERING.incomplete.label, { reason: why }), superseded: [], cited: [], candidates: [], unbound: [], analysis: null, awaitingConfirmation: false,
      records: bound.filter((r) => r.state === "invalidated") };
    w.lines = linesOf(w);
    return w;
  }
  // beside a current value, only a confirmation of exactly what it rests on; otherwise the candidates' records
  return { ...view, records: view.current ? bound.filter((r) => r.state === "active" && onBasis(r)) : bound };
}

const UTC_SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
/** A recorded time: a valid UTC timestamp that is not later than now (the server's clock wrote it). */
export function recordTime(at: unknown, now = Date.now()): boolean {
  if (typeof at !== "string" || !UTC_SECOND.test(at)) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 19) === at.slice(0, 19) && t <= now;
}
const STATE_DECISIONS: Record<string, string[]> = { active: ["confirm"], rejected: ["reject"], invalidated: ["confirm", "reject"] };
/** The records that can be drawn at all, before they are bound to a figure: a known state that agrees with its decision, a person and a
 *  reason in plain words (never a figure), a valid UTC time not later than now, a value that is a string or none. One record per id (the
 *  first); a record without an id counts once for the same candidate, decision, person, time and state. */
export function readableRecords(given: unknown, now = Date.now()): ConfirmationRecord[] {
  const seen = new Set<string>();
  const out: ConfirmationRecord[] = [];
  for (const r of objs(given) as unknown as ConfirmationRecord[]) {
    const state = str(get(r, "state")), decision = get(r, "decision");
    if (!has(STATE_DECISIONS, state) || typeof decision !== "string" || !STATE_DECISIONS[state].includes(decision)) continue;
    const person = get(r, "person");
    if (typeof person !== "string" || !person.trim() || freeTextProblem(person)) continue;
    if (!recordTime(get(r, "at"), now)) continue;
    if (has(r as unknown as object, "value") && r.value !== null && typeof r.value !== "string") continue;
    if (has(r as unknown as object, "value") && typeof r.value === "string" && r.value !== "" && !r.value.trim()) continue;
    const at = get(r, "decided_at_resolution_version");
    if (at !== undefined && (typeof at !== "string" || !HEX64.test(at))) continue;
    if (has(r as unknown as object, "reason") && r.reason !== null && r.reason !== undefined && (typeof r.reason !== "string" || freeTextProblem(r.reason))) continue;
    const id = get(r, "id");
    const k = typeof id === "string" && id ? `id:${id}` : `r:${JSON.stringify([str(get(r, "candidate_ref")), decision, person, get(r, "at"), state])}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/** Reasons that mean the app does not read this kind of document or change yet (as opposed to something a person can check). */
const NOT_SUPPORTED = new Set(["unsupported_version", "legacy_member", "no_decision", "lifecycle_wording_unparsed", "unparsed_value", "ambiguous_target",
  "unread_candidates", "model_not_used", "model_negative", "membership_corroborated_only"]);
/** Reasons a person settles by deciding on a proposal (again). */
const CONFIRMATION = new Set(["proposed_only", "unconfirmed", "unconfirmed_model", "stale_confirmation", "confirmation_mismatch"]);
/** What a person can do about a figure that has no current value, in plain words: "unsupported" (the app does not read this kind of document
 *  or change yet) or "check" (something needs checking), pointing to the evidence and, where one applies, the confirmation. null for a
 *  figure with a value, or one whose status already says all there is (superseded, not stated). Words only: nothing here can show a value. */
export function nextStep(v: FactView, opts: { canReview: boolean }): { kind: "unsupported" | "check"; text: string } | null {
  if (v.current || ["superseded", "not_stated", "in_force", "deleted"].includes(v.status) || v.withheldClass === "records_pending") return null;
  if (v.recovery) return { kind: "check", text: v.recovery };            // the server said what to do: the changed document is read again, ask again
  if (v.withheldClass && COVERAGE_CLASSES.has(v.withheldClass))
    return { kind: "check", text: "Needs checking: what the app could not read, and what to do about it, is listed with this answer. Then ask again." };
  const codes = new Set<string>([...(v.withheldClass ? [v.withheldClass] : []), ...v.reasons, ...(v.analysis?.reasons ?? []),
    ...(v.analysis?.documents ?? []).flatMap((d) => d.reasons)]);
  if (v.status === "conflicted") codes.add("conflicting_changes");
  if (v.status === "conditional") codes.add("condition_state_unknown");
  const evidence = v.cited.length > 0 || v.candidates.length > 0;
  const where = evidence ? " The evidence is listed with this figure: each document and the clause it comes from." : " Look at the clause in the document itself.";
  if (v.withheldClass === "records_failed") return { kind: "check", text: "Needs checking: what was confirmed earlier could not be read. Ask again to see the figure as it stands." };
  const review = opts.canReview && v.awaitingConfirmation && v.candidates.some((c) => c.model);
  if (review) return { kind: "check", text: `Needs checking: a model proposed a change that a person has not confirmed. Use "Review to confirm or reject" below to see its evidence and decide.` };
  if ([...codes].some((c) => CONFIRMATION.has(c)))
    return { kind: "check", text: `Needs checking: ${v.withheldClass === "stale_confirmation" || codes.has("stale_confirmation") ? "a confirmation it rested on no longer applies, so a person needs to confirm it again" : "a model's proposal waits for a person to confirm it"}${opts.canReview ? "; open the proposal's review to decide" : "; someone who may confirm figures in this app can decide"}.${where}` };
  if ([...codes].some((c) => NOT_SUPPORTED.has(c)) || v.unreadable && !codes.size)
    return { kind: "unsupported", text: `Not supported yet: the app does not give a figure for this kind of document or change.${where}` };
  if (codes.has("conflicting_changes")) return { kind: "check", text: `Needs checking: your documents change this figure differently, and nothing in them says which prevails.${where}` };
  if (codes.has("condition_state_unknown")) return { kind: "check", text: `Needs checking: the figure depends on a condition, and your documents do not say whether it was met.${where}` };
  if (["partial_context", "partial_coverage", "truncated", "timeout", "not_processed", "model_unavailable"].some((c) => codes.has(c)))
    return { kind: "check", text: `Needs checking: not every document of this contract was read completely. Ask again later, or check the documents.${where}` };
  return { kind: "check", text: `Needs checking: the app could not confirm this figure from your documents.${where}` };
}

/** A clause the answer quoted, with the slots its line notes name (from the reply's citations). */
export interface QuotedClause { file: string; text: string; slots: string[] }
export function quotedClauses(citations: unknown): QuotedClause[] {
  return objs(citations).filter((c) => get(c, "added_by_app") === true && typeof get(c, "passage") === "string").map((c) => ({
    file: (str(get(c, "locator")).split(":")[0].split("/").pop() ?? ""), text: str(get(c, "passage")),
    slots: objs(get(c, "line_status")).flatMap((l) => objs(get(l, "statuses")).map((s) => str(get(s, "slot")).toLowerCase())) }));
}

/** The `aos.resolution-response/v1` envelope of a reply (`reply.resolution`; knowledge.search carries the same field). */
export function envelopeOf(reply: unknown): unknown { return get(reply, "resolution"); }


/** The exact member set of an `aos.resolved-context/v2` context (runtime-contracts #55 f13ee4fb). */
const CONTEXT_KEYS = ["analysis", "as_of", "facts", "gaps", "line_annotations", "passages", "reader_scope", "schema", "snapshot_id"];

/** The server's verdict attached to a reply (`reply.verdict`: {withheld_all, facts: {fact_ref: {presentable, reasons, resolution_version}}}). */
export function verdictOf(reply: unknown): unknown { return get(reply, "verdict"); }

/** runtime-contracts `normalize_key`: NFC, Unicode case folding, quotes dropped, whitespace collapsed. JavaScript has no casefold; upper- then
 *  lower-casing applies the full (multi-character) case mappings, so "Straße" and "strasse" fold together as with Python's str.casefold. */
export function slotKey(k: string): string {
  // (and two folds upper-then-lower casing leaves apart from casefold: final sigma, sharp s; a few rarer letters still differ, and a
  // ref that reads otherwise here than on the server is not matched: the figure is withheld)
  return k.normalize("NFC").toUpperCase().toLowerCase().replace(/\u03c2/g, "\u03c3").replace(/\u00df/g, "ss").normalize("NFC").replace(/["'\u2018\u2019\u201c\u201d]/g, "").split(/\s+/).filter(Boolean).join(" ");
}

/** The fact ref of a slot, normalised as runtime-contracts normalises keys (NFC, case-folded, quotes dropped, spaces collapsed). */
function slotRefOf(f: unknown): string {
  const s = get(f, "slot");
  const fam = str(get(s, "family")), k = str(get(s, "key"));
  if (!fam || !k) return "";
  return `${fam}#slot:${slotKey(k)}`;
}

/** Every figure of a document answer, one view each (records applied). Linear in the size of the answer. */
export function buildViews(reply: unknown, records: unknown = [], opts: ViewOptions = {}): FactView[] {
  return factsOf(reply, opts).map((v) => applyRecords(v, records));
}

/** Every figure, from the envelope's decisions, gated by the server's verdict, and withheld wherever reply.coverage says something the app
 *  could not read may bear on it (owner decision D6); records not applied. */
export function factsOf(reply: unknown, opts: ViewOptions = {}): FactView[] {
  const views = decidedFacts(reply, opts);
  const cov = coverageOf(reply);
  if (cov === undefined) return views;
  if (cov === null) {
    // which figures what was not read may bear on cannot be told: every figure is withheld
    return views.map((v) => (v.unreadable ? v : withheld(v.key, v.label, v.slotRef, "malformed", v.resolutionVersion)));
  }
  const d6 = (w: CoverageFigure, i: number, rv = "", label = "") => withheld(`w${i}`, w.slot || label, w.factRef, "access_incomplete", rv, w.words);
  // beside a withheld figure the server sends the envelope cut down to the figures it keeps (agentic-os facts_render.kept_response): an
  // envelope that still carries a withheld figure, as a decision or as a fact of its context, is a reply that contradicts itself
  // (every withheld figure still gets its card, with the server's reason)
  const heldRefs = new Set(cov.withheld.map((w) => w.factRef));
  if (cov.withheld.length && (carriesAny(envelopeOf(reply), heldRefs) || citesAny(get(reply, "citations"), heldRefs))) {
    const held = new Map(cov.withheld.map((w, i) => [w.factRef, { w, i }]));
    const out = views.map((v) => { const h = v.slotRef ? held.get(canonRef(v.slotRef)) : undefined;
      return h ? { ...d6(h.w, h.i, v.resolutionVersion, v.label), key: v.key } : v.unreadable ? v : withheld(v.key, v.label, v.slotRef, "malformed", v.resolutionVersion); });
    const present = new Set(views.map((v) => canonRef(v.slotRef ?? "")));
    return [...out, ...[...held].filter(([ref]) => !present.has(ref)).map(([, h]) => d6(h.w, h.i))];
  }
  const placeholder = views.length === 1 && views[0].key === "env" ? views[0] : null;
  if (placeholder && (cov.withheld.length || cov.shownDespite.length)) {
    // no envelope: the coverage names the figures. Each withheld one says why; the others keep the reason the answer has no decision for
    // them. With no other reason (the verdict withholds nothing as a whole), that is D6's own: while one figure is withheld, the server
    // sends no checked decision for any.
    const env = envelopeOf(reply), v = verdictOf(reply);
    const mixed = env === null && !serverWithheldOf(reply) && cov.withheld.length > 0 && isObj(v) && has(v, "withheld_all") && v.withheld_all === null;
    const kept = (s: CoverageFigure, i: number) => (mixed ? withheld(`s${i}`, s.slot, s.factRef, "d6_no_decision")
      : withheld(`s${i}`, s.slot, s.factRef, placeholder.withheldClass ?? "no_decision", "", placeholder.withheldBecause[0] ?? "", placeholder.recovery ?? ""));
    return [...cov.withheld.map((w, i) => d6(w, i)), ...cov.shownDespite.map(kept)];
  }
  // a figure the coverage withholds is withheld here, whatever else the answer carries for it; one it names that the answer lacks is added;
  // and one it does not name at all is withheld too (when something was not read, every figure is judged: relevance not known, fail closed)
  const held = new Map(cov.withheld.map((w, i) => [w.factRef, { w, i }]));
  const named = new Set([...held.keys(), ...cov.shownDespite.map((s) => s.factRef)]);
  // a figure let through is named as the coverage names it (with its contract), so two of one name read apart
  const shownAs = new Map(cov.shownDespite.filter((s) => s.slot).map((s) => [s.factRef, s.slot]));
  const out = views.map((v) => {
    const h = v.slotRef ? held.get(v.slotRef) : undefined;
    if (h) return { ...d6(h.w, h.i, v.resolutionVersion, v.label), key: v.key };
    // (only a name that is this figure's own name with its contract after it)
    const as = v.slotRef ? shownAs.get(v.slotRef) : undefined;
    if (as && !v.unreadable && (slotKey(as) === slotKey(v.label) || slotKey(as).startsWith(`${slotKey(v.label)} (`))) return { ...v, label: as };
    // the answer-wide card (no figure named, already withheld for its own reason) keeps that reason
    return v.unreadable || named.has(v.slotRef) || (v.key === "env" && !v.slotRef) ? v : withheld(v.key, v.label, v.slotRef, "malformed", v.resolutionVersion);
  });
  const present = new Set(views.map((v) => v.slotRef));
  return [...out, ...[...held].filter(([ref]) => !present.has(ref)).map(([, h]) => d6(h.w, h.i))];
}

/** Whether an envelope names any of `refs`: a decision's fact_ref, or the slot of a fact of its context (a fact or decision that cannot
 *  be read counts as naming one: fail closed). */
export function carriesAny(env: unknown, refs: Set<string>): boolean {
  if (env == null) return false;
  if (!isObj(env)) return true;
  const want = new Set([...refs].map(canonRef).filter(Boolean));
  const decisions = get(env, "decisions"), ctx = get(env, "context");
  const facts = get(ctx, "facts"), lines = get(ctx, "line_annotations");
  if (!Array.isArray(decisions) || !Array.isArray(facts) || (lines !== undefined && !Array.isArray(lines))) return true;
  if (decisions.some((d) => !isObj(d) || typeof get(d, "fact_ref") !== "string" || !canonRef(str(get(d, "fact_ref"))))) return true;
  if (facts.some((f) => { const k = slotRefOf(f); return !k || want.has(k); })) return true;
  return namesAny(env, want);
}

/** Whether the quoted passages label a line with a withheld figure (the server withholds every such line). */
function citesAny(citations: unknown, refs: Set<string>): boolean {
  const want = new Set([...refs].map(canonRef).filter(Boolean));
  return arr(citations).some((c) => arr(get(c, "line_status")).some((l) => arr(get(l, "statuses")).some((st) => namesAny(get(st, "fact_ref"), want))));
}

/** Whether any string anywhere in `x` is (as a canonical fact ref) one of `want`; a `fact_ref` or `slot` member that is not a fact ref
 *  counts as one (fail closed). */
function namesAny(x: unknown, want: Set<string>): boolean {
  const stack: unknown[] = [x];
  while (stack.length) {
    const o = stack.pop();
    if (typeof o === "string") { if (o.includes("#slot:") && want.has(canonRef(o))) return true; }
    else if (Array.isArray(o)) { for (const e of o) stack.push(e); }
    else if (isObj(o)) {
      for (const [k, v] of Object.entries(o)) {
        if (k === "fact_ref" && (typeof v !== "string" || !canonRef(v))) return true;
        if (k === "slot" && typeof v !== "object" && (typeof v !== "string" || !canonRef(v))) return true;
        stack.push(v);
      }
    }
  }
  return false;
}

/** A fact ref as runtime-contracts writes it: the family, "#slot:", and the slot key normalised (`slotKey`); "" when it is not one. */
export function canonRef(r: string): string {
  const i = r.indexOf("#slot:");
  if (i <= 0) return "";
  const k = slotKey(r.slice(i + 6));
  return k ? `${r.slice(0, i)}#slot:${k}` : "";
}

/** Every figure, from the envelope's decisions, gated by the server's verdict (records not applied). */
function decidedFacts(reply: unknown, opts: ViewOptions = {}): FactView[] {
  let quoted: QuotedClause[] = [];
  try { quoted = quotedClauses(get(reply, "citations")); } catch { quoted = []; }
  const env = envelopeOf(reply);
  const ctxFacts = arr(get(env !== undefined ? get(env, "context") : get(reply, "resolved_context"), "facts"));
  const labelOf = (f: unknown) => str(get(get(f, "slot"), "label"));
  // the server withheld every figure before checking any (there may be no envelope at all): its reason and its words, never "malformed"
  const server = serverWithheldOf(reply);
  if (server) {
    const named = ctxFacts.map((f, i) => withheld(`c${i}`, labelOf(f), slotRefOf(f), server.reason, "", server.words, server.recovery));
    return named.length ? named : [withheld("env", "Contract figures of this answer", "", server.reason, "", server.words, server.recovery)];
  }
  if (env === undefined) return ctxFacts.map((f, i) => withheld(`c${i}`, labelOf(f), slotRefOf(f), "no_decision"));
  const ctx = get(env, "context");
  const verdict = verdictOf(reply);
  const allWithheld = (cls: string) => {
    const named = ctxFacts.map((f, i) => withheld(`c${i}`, labelOf(f), slotRefOf(f), cls));
    return named.length ? named : [withheld("env", "Contract figures of this answer", "", cls)];
  };
  if (isObj(env) && get(env, "contract_version") !== CONTRACT_VERSION) return allWithheld("unsupported_version");
  if (!isObj(env) || get(env, "schema") !== ENVELOPE_SCHEMA || !Array.isArray(get(env, "decisions")) || !isObj(ctx) || extra(env, new Set(["schema", "contract_version", "context", "decisions"]))
      || get(ctx, "schema") !== "aos.resolved-context/v2" || !Array.isArray(get(ctx, "analysis")) || arr(get(ctx, "analysis")).some((x) => !isObj(x))
      || Object.keys(ctx).length !== CONTEXT_KEYS.length || CONTEXT_KEYS.some((k) => !has(ctx, k)))
    return allWithheld("malformed");
  if (has(reply as object, "resolved_context")) return allWithheld("legacy_member");              // an older form beside the checked one
  // the context's free text (its gaps, its passages' locators) states no figure, or the whole answer is withheld
  if ([...arr(get(ctx, "gaps")), ...objs(get(ctx, "passages")).map((x) => get(get(x, "span"), "locator"))].some((t) => freeTextProblem(t))) return allWithheld("malformed");
  // a verdict that withholds the whole answer, or one whose withheld_all is anything but exactly null, withholds every figure
  if (isObj(verdict) && (!has(verdict, "withheld_all") || verdict.withheld_all !== null))
    return allWithheld(typeof verdict.withheld_all === "string" && has(CLASS_WORDS, verdict.withheld_all) ? verdict.withheld_all : "malformed");
  const ctxDocs = objs(get(ctx, "analysis"));
  const decisions = arr(get(env, "decisions"));
  const factsBy = new Map<string, Obj[]>();
  for (const f of ctxFacts) { const k = slotRefOf(f); if (k && isObj(f)) { const l = factsBy.get(k); if (l) l.push(f); else factsBy.set(k, [f]); } }
  // a fact resolved for another date, snapshot or reader scope than its context's is not this answer's (the decision for it is withheld)
  const foreign = (f: Obj | undefined) => !!f && (get(f, "as_of") !== get(ctx, "as_of") || get(f, "snapshot_id") !== get(ctx, "snapshot_id")
    || canon(get(f, "reader_scope")) !== canon(get(ctx, "reader_scope")));
  const decCount = new Map<string, number>();
  for (const d of decisions) { const k = str(get(d, "fact_ref")); if (k) decCount.set(k, (decCount.get(k) ?? 0) + 1); }
  const out: FactView[] = [];
  const seenDup = new Set<string>();
  decisions.forEach((d, i) => {
    const ref = str(get(d, "fact_ref"));
    const fs = factsBy.get(ref) ?? [];
    const label = labelOf(fs[0]);
    if (ref && ((decCount.get(ref) ?? 0) > 1 || fs.length > 1)) {
      if (!seenDup.has(ref)) { seenDup.add(ref); out.push(unreadable(`d${i}`, label, ref, "duplicate_slot", str(get(d, "resolution_version")))); }
      return;
    }
    if (foreign(fs[0])) { out.push(withheld(`d${i}`, label, ref, "contradictory_status", str(get(d, "resolution_version")))); return; }
    try { out.push(viewOf(d, fs[0] ?? null, quoted, `d${i}`, verdict, opts, ctxDocs)); }
    catch { out.push(unreadable(`d${i}`, label, ref, "malformed")); }
  });
  ctxFacts.forEach((f, i) => {
    const k = slotRefOf(f);
    if (k && decCount.has(k)) return;
    if (k && (factsBy.get(k)?.length ?? 0) > 1) { if (!seenDup.has(k)) { seenDup.add(k); out.push(unreadable(`c${i}`, labelOf(f), k, "duplicate_slot")); } return; }
    out.push(withheld(`c${i}`, labelOf(f), k, "no_decision"));
  });
  return out;
}

/** A quoted line, as drawn: the view its fact ref AND resolution version point to says its label and text; nothing else does. The row's
 *  own strings (its line number, its slot, its note) are never drawn. */
export function lineFor(row: { ref?: string; fact_ref?: string; resolution_version?: string }, views: FactView[]): LineView {
  const v = (Array.isArray(views) ? views : []).find((x) => x.slotRef && x.slotRef === row.fact_ref);
  if (!v || !row.resolution_version || row.resolution_version !== v.resolutionVersion) return { status: "unbound", text: UNBOUND_LINE };
  if (v.unreadable) return { status: "unreadable", text: "Could not be read; no value is given" };
  if (v.status === "incomplete") return { status: "incomplete", text: WITHHELD_LINE };
  const r = str(row.ref);
  const lv = r && Object.prototype.hasOwnProperty.call(v.lines, r) ? v.lines[r] : undefined;
  return lv ?? { status: "unbound", text: UNBOUND_LINE };
}

/** The version a record was decided at, as history: "" when it was decided at the reading it is bound to (or does not say). */
export function decidedAtWords(r: ConfirmationRecord): string {
  const at = str(get(r, "decided_at_resolution_version"));
  if (!at || at === str(get(r, "resolution_version"))) return "";
  return `Decided at an earlier reading of the documents (version ${at.slice(0, 12)}); bound to this reading now.`;
}
export function recordWords(r: ConfirmationRecord): string {
  const who = personWords(r.person), when = dateWords(r.at);
  const what = str(r.value) || "the proposed figure";
  if (r.state === "invalidated") {
    const why = r.reason === "document_changed" ? "a document of this contract changed" : r.reason === "verifier_changed" ? "the verifier changed"
      : r.reason === "binding_changed" ? "what it was given for changed" : r.reason === "candidate_gone" ? "the proposal is no longer there" : "its inputs changed";
    if (r.decision === "reject") return `The rejection of ${what} by ${who} on ${when} no longer applies: ${why}. The proposal can be reviewed again.`;
    return `The confirmation of ${what} by ${who} on ${when} no longer applies: ${why}. The figure is withheld again, with its candidate.`;
  }
  if (r.state === "rejected" || r.decision === "reject") return `Rejected by ${who} on ${when}: ${what} is not taken as a change of this figure.`;
  return `Confirmed by ${who} on ${when} from a model proposal.`;
}
