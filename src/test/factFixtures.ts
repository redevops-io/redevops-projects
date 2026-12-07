// Document answers in the authoritative wire form (FactDecision shape 2026-12-06, runtime-contracts #55): an `aos.resolution-response/v1`
// envelope with the resolved context (v2 facts) and one `aos.fact-decision/v1` per fact. Each decision is derived from its fact the way
// the server's `decide(fact, inputs)` derives it (`decideFor` below), so a fixture is consistent unless a test breaks it on purpose.
// Values are invented.
import { canonicalJson, sha256Hex } from "../data/sha256";
import { bindingOf } from "../data/binding";
const ENVELOPE = "aos.resolution-response/v1", DECISION = "aos.fact-decision/v1", CONTRACT = "aos.resolution-contract/1";

export const FAM = "fam:0123456789abcdef";
const SCOPE = { kind: "session_document", subject: "reg-1", tenant: "local" };
const SHA = "a".repeat(64);
export const REF = (file: string, frag: string) => `reg:reg-1/${file}@${SHA}#${frag}`;
const rule = { kind: "rule", id: "contract-rules", version: "1" };
const model = { kind: "model", id: "qwen-local", version: "p5-relations-1" };
export const money = (raw: string) => ({ kind: "money", currency: "USD", minor_exponent: 2, amount_minor: Number(raw.replace(/\D/g, "")) * 100, raw });
export const SLOT_REF = `${FAM}#slot:monthly fee`;
export const PROPOSAL = REF("A2_Amendment.txt", "p1#c1");
const SNAP = "rcv1:" + "f".repeat(64);
export const COMPLETE = { documents: [{ source_id: "reg-1", source_version: SHA, reasons: [], complete: true }], reasons: [], complete: true,
  verifier_version: "2", analysed_at: "2026-12-06T09:00:00Z" };
const partial = (path: string, reasons: string[], extra: Record<string, unknown> = {}) => ({ ...COMPLETE, complete: false,
  documents: [{ source_id: "reg-1", source_version: SHA, path, reasons, complete: false, ...extra }] });

type O = Record<string, unknown>;
export function ev(file: string, frag: string, over: O = {}) {
  return { ref: REF(file, frag), role: "context", status: "not_stated", kind: "clause", scope: SCOPE, source_id: "reg-1", source_version: SHA,
    content_hash: "rcv1:" + "d".repeat(64), span: { locator: `${file}#c10-60`, quote_hash: "rcv1:" + "e".repeat(64) }, extractor: rule, verification: "verified_rule",
    text: { start: 10, end: 60, text: `the clause in ${file}` }, ...over };
}

/** a v2 resolved fact */
export function fact(status: string, over: O = {}, slot = { family: FAM, key: "monthly fee", label: "Monthly Fee" }): O {
  return { schema: "aos.resolved-fact/v2", slot, as_of: "2026-12-06", status, evidence: [], chain: [], basis: [], alternatives: [], uncertainty: [], gaps: [],
    completeness: { complete: true, coverage: [], exhaustive: true, unresolved_seeds: [] }, snapshot_id: SNAP, reader_scope: { scopes: [SCOPE] },
    analysis: COMPLETE, ...over };
}

const VALUE = new Set(["in_force", "deleted"]);
/** runtime-contracts `resolved.admissible`, for building consistent fixtures */
function admissible(x: O): boolean {
  const ex = x.extractor as O | undefined;
  if (x.verification === "verified_rule") { if (ex?.kind !== "rule" || x.confirmation) return false; }
  else if (x.verification === "verified_human") { if (!x.confirmation) return false; }
  else return false;
  if ((x.role === "superseded") !== (x.status === "superseded") || x.role === "scheduled") return false;
  if (x.value && !(typeof (x.value as O).raw === "string" && (x.value as O).raw)) return false;
  return !!x.text;
}
/** The decision of a fact, derived as the server derives it (runtime-contracts #55 `decide`). ``over`` breaks it on purpose. */
export function decideFor(f: O, over: O = {}): O {
  const slot = f.slot as O;
  const ref = `${slot.family}#slot:${slot.key}`;
  const evs = (Array.isArray(f.evidence) ? f.evidence : []) as O[];
  const a = f.analysis as O | undefined;
  const complete = !!a && a.complete === true;
  const present = VALUE.has(String(f.status)) && complete;
  const reasons = new Set<string>((f.uncertainty as string[]) ?? []);
  if (!a) reasons.add("no_analysis"); else { ((a.reasons as string[]) ?? []).forEach((r) => reasons.add(r)); ((a.documents as O[]) ?? []).forEach((d) => ((d.reasons as string[]) ?? []).forEach((r) => reasons.add(r))); }
  const bindings = [...new Set(evs.map((x) => (x.confirmation as O | undefined)?.binding).filter((b): b is string => typeof b === "string"))].sort();
  const docs = [...new Set([...evs.map((x) => String(x.source_version)), ...((a?.documents as O[]) ?? []).map((d) => String(d.source_version)), SHA])].sort();
  const inputs = { documents: docs, extractor_version: "1", linker_version: "1", verifier_version: a ? String(a.verifier_version) : "2", confirmations: bindings };
  // resolution_version: sha256 of the canonical JSON of {contract_version, fact_ref, as_of, snapshot_id, inputs}, as the server computes it
  const rv = sha256Hex(canonicalJson({ contract_version: CONTRACT, fact_ref: ref, as_of: f.as_of, snapshot_id: f.snapshot_id, inputs })!);
  const e = (kind: string, r: string, label: string, value?: unknown) => ({ fact_ref: ref, resolution_version: rv, kind, ref: r, label, ...(value !== undefined ? { value } : {}) });
  const first = new Map<string, O>(); for (const x of evs) if (!first.has(String(x.ref))) first.set(String(x.ref), x);
  const citations = [...first.values()].map((x) => e("citation", String(x.ref), String(x.status)));
  const uniq = (l: O[]) => [...new Map(l.map((x) => [String(x.ref), x])).values()];
  // a candidate's or a history entry's value comes from an admissible item only (runtime-contracts #55 decide)
  const shown = (x: O) => (admissible(x) ? x.value : undefined);
  const candidates = uniq(evs.filter((x) => x.role === "candidate").map((x) => e("candidate", String(x.ref), "candidate", shown(x))));
  const history = uniq(evs.filter((x) => x.role === "superseded").map((x) => e("history", String(x.ref), "not_currently_applicable", shown(x))));
  const d: O = { schema: DECISION, contract_version: CONTRACT, fact_ref: ref, as_of: f.as_of, snapshot_id: f.snapshot_id, resolution_version: rv, inputs,
    status: f.status, analysis_complete: complete, presentable_current: present, reasons: [...reasons].sort(), citations, candidates, history,
    confirmations: bindings.map((b) => e("confirmation", b, "confirmed")) };
  if (present) d.value = f.value;
  return { ...d, ...over };
}

/** The server's verdict (runtime-contracts `present()`, attached by agentic-os) for these decisions, as a server that validated them would
 *  give it: what each decision says. Tests that tamper with a decision AFTER validation pass `verdictFrom` the untampered ones. */
export function verdictFrom(decisions: unknown[], withheldAll: string | null = null): O {
  const facts: O = {};
  for (const d of decisions as O[]) if (d && typeof d === "object" && typeof d.fact_ref === "string")
    facts[d.fact_ref] = { presentable: d.presentable_current === true, reasons: Array.isArray(d.reasons) ? d.reasons : [], resolution_version: d.resolution_version };
  return { withheld_all: withheldAll, facts };
}

/** a reply carrying one envelope and the server's verdict; a pair's decision `undefined` means "no decision for this fact".
 *  ``opts.verdict``: false = no verdict at all; an object = that verdict. */
export function answer(pairs: [unknown, unknown][], extra: O = {}, env: O = {}, opts: { verdict?: false | O } = {}) {
  const decisions = pairs.map((p) => p[1]).filter((d) => d !== undefined);
  const reply: O = { text: "From your documents.", extractive: true, ...extra,
    resolution: { schema: ENVELOPE, contract_version: CONTRACT, context: { schema: "aos.resolved-context/v2", as_of: "2026-12-06", snapshot_id: SNAP,
      reader_scope: { scopes: [SCOPE] }, facts: pairs.map((p) => p[0]), analysis: [], passages: [], line_annotations: [], gaps: [] },
      decisions, ...env } };
  if (opts.verdict !== false) reply.verdict = opts.verdict ?? verdictFrom(decisions);
  return reply as O & { resolution: O & { decisions: unknown[]; context: O & { facts: unknown[] } }; citations?: unknown[] };
}
const pair = (f: O): [O, O] => [f, decideFor(f)];

const A1 = REF("A1_Amendment.txt", "1#c1");
export const BY_STATUS: Record<string, [O, O]> = {
  in_force: pair(fact("in_force", { value: money("USD 16,400"), evidence: [ev("A1_Amendment.txt", "1#c1", { role: "controlling", status: "in_force", kind: "change", value: money("USD 16,400") }),
    ev("B0_MSA.txt", "3.1#a1", { role: "superseded", status: "superseded", value: money("USD 47,200"), superseded_by: A1 })] })),
  deleted: pair(fact("deleted", { value: { kind: "none", raw: "no fee" }, evidence: [ev("A1_Amendment.txt", "2#c1", { role: "controlling", status: "deleted", kind: "change", value: { kind: "none", raw: "no fee" } })] })),
  superseded: pair(fact("superseded", { evidence: [ev("B0_MSA.txt", "3.1#a1", { role: "superseded", status: "superseded", value: money("USD 47,200"), superseded_by: REF("A4.txt", "1#c1") }),
    ev("A4.txt", "1#c1", { role: "context", status: "not_stated", kind: "change" })] })),
  conditional: pair(fact("conditional", { uncertainty: ["condition_state_unknown"], evidence: [ev("A1_Amendment.txt", "3#c1", { role: "candidate", status: "conditional", kind: "change", value: money("USD 12,000") }),
    ev("B0_MSA.txt", "3.1#a1", { role: "candidate", status: "conditional", value: money("USD 47,200") })] })),
  conflicted: pair(fact("conflicted", { uncertainty: ["conflicting_changes"], evidence: [ev("A2.txt", "1#c1", { role: "candidate", status: "conflicted", kind: "change", value: money("USD 60") }),
    ev("A3.txt", "1#c1", { role: "candidate", status: "conflicted", kind: "change", value: money("USD 30") })] })),
  unresolved: pair(fact("unresolved", { uncertainty: ["proposed_only"], evidence: [ev("A2_Amendment.txt", "p1#c1", { role: "candidate", status: "unresolved", kind: "change", value: money("USD 15,000"),
    extractor: model, verification: "proposed", text: { start: 10, end: 54, text: "The recurring monthly charge is USD 15,000." } })], analysis: partial("A2_Amendment.txt", ["unconfirmed"], { pending_confirmations: 1 }) })),
  incomplete: pair(fact("incomplete", { uncertainty: ["partial_coverage"], evidence: [ev("B0_MSA.txt", "3.1#a1", { role: "context", status: "incomplete", value: money("USD 9,000") })],
    analysis: partial("A1.txt", ["truncated"], { unresolved_candidates: 2 }) })),
  not_stated: pair(fact("not_stated", { evidence: [ev("B0_MSA.txt", "p", { role: "context", status: "not_stated", kind: "passage" })] })),
};

/** a person confirmed the model's proposal: in force on the model's change, which carries the applied confirmation record, its binding
 *  computed with the binding v2 recipe (data/binding.ts) */
const confirmedItem: O & { span: { locator: string; quote_hash: string }; content_hash: string } = ev("A2_Amendment.txt", "p1#c1", { role: "controlling", status: "in_force", kind: "change", value: money("USD 15,000"), extractor: model,
  verification: "verified_human", text: { start: 10, end: 54, text: "The recurring monthly charge is USD 15,000." } });
const confirmedBinding = bindingOf({ slot: SLOT_REF, value: confirmedItem.value, locator: confirmedItem.span.locator, quoteHash: confirmedItem.span.quote_hash,
  textStart: 10, textEnd: 54, contentHash: confirmedItem.content_hash, extractor: model, verifierVersion: "2", documents: [SHA] })!;
export const BINDING = confirmedBinding;
export const CONFIRMED: [O, O] = pair(fact("in_force", { value: money("USD 15,000"), evidence: [{ ...confirmedItem,
  confirmation: { person: "local-owner", at: "2026-12-06T10:00:00Z", binding: confirmedBinding, verifier_version: "2", documents: [SHA], approval_ref: "approvals:record-1",
    signature_ref: "sig-1" } }] }));

export { CONTRACT as CONTRACT_VERSION_LITERAL };
export const rvOf = (p: [unknown, unknown]) => String((p[1] as O).resolution_version);
export const RV_IF = rvOf(BY_STATUS.in_force), RV_UNRESOLVED = rvOf(BY_STATUS.unresolved), RV_CONFIRMED = rvOf(CONFIRMED);
