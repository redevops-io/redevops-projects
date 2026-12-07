// Document answers in the authoritative wire form (FactDecision shape 2026-12-06): an `aos.resolution-response/v1` envelope with the
// resolved context (v2 facts: slot, status, evidence, analysis) and one `aos.fact-decision/v1` per fact. Values are invented.
import { CONTRACT_VERSION, DECISION_SCHEMA, ENVELOPE_SCHEMA } from "../data/decisionWire";

export const FAM = "fam:0123456789abcdef";
const SCOPE = { kind: "session_document", subject: "reg-1", tenant: "local" };
export const REF = (file: string, frag: string) => `reg:reg-1/${file}@${"a".repeat(64)}#${frag}`;
const rule = { kind: "rule", id: "contract-rules", version: "1" };
export const money = (raw: string) => ({ kind: "money", currency: "USD", minor_exponent: 2, amount_minor: Number(raw.replace(/\D/g, "")) * 100, raw });
export const RV = "1".repeat(64);
export const SLOT_REF = `${FAM}#slot:monthly fee`;
export const PROPOSAL = REF("A2_Amendment.txt", "p1#c1");
const COMPLETE = { documents: [{ source_id: "reg-1", source_version: "a".repeat(64), reasons: [], complete: true }], reasons: [], complete: true,
  verifier_version: "2", analysed_at: "2026-12-06T09:00:00Z" };

export function ev(file: string, frag: string, over: Record<string, unknown> = {}) {
  return { ref: REF(file, frag), role: "context", status: "not_stated", kind: "clause", scope: SCOPE, source_id: "reg-1", source_version: "a".repeat(64),
    content_hash: "rcv1:" + "d".repeat(64), span: { locator: `${file}#c10-60`, quote_hash: "rcv1:" + "e".repeat(64) }, extractor: rule, verification: "verified_rule", ...over };
}

/** a v2 resolved fact (only what the screen may read from it: slot label, evidence labels, analysis) */
export function fact(status: string, over: Record<string, unknown> = {}, slot = { family: FAM, key: "monthly fee", label: "Monthly Fee" }) {
  return { schema: "aos.resolved-fact/v2", slot, as_of: "2026-12-06", status, evidence: [], chain: [], basis: [], alternatives: [], uncertainty: [], gaps: [],
    completeness: { complete: true, coverage: [], exhaustive: true, unresolved_seeds: [] }, snapshot_id: "rcv1:" + "f".repeat(64), reader_scope: { scopes: [SCOPE] },
    analysis: COMPLETE, ...over };
}

const entry = (kind: string, ref: string, label: string, value?: unknown, factRef = SLOT_REF, rv = RV) => ({ fact_ref: factRef, resolution_version: rv, kind, ref, label, ...(value ? { value } : {}) });
export const cite = (ref: string, label: string, factRef = SLOT_REF, rv = RV) => entry("citation", ref, label, undefined, factRef, rv);
export const candidate = (ref: string, value: unknown, factRef = SLOT_REF, rv = RV) => entry("candidate", ref, "candidate", value, factRef, rv);
export const history = (ref: string, value: unknown, factRef = SLOT_REF, rv = RV) => entry("history", ref, "not_currently_applicable", value, factRef, rv);

/** a well-formed decision: presentable_current is derived exactly as the contract derives it */
export function decision(status: string, over: Record<string, unknown> = {}, factRef = SLOT_REF) {
  const complete = (over.analysis_complete ?? true) as boolean;
  const presentable = (status === "in_force" || status === "deleted") && complete;
  const d: Record<string, unknown> = { schema: DECISION_SCHEMA, contract_version: CONTRACT_VERSION, fact_ref: factRef, as_of: "2026-12-06", snapshot_id: "rcv1:" + "f".repeat(64),
    resolution_version: RV, inputs: { documents: ["a".repeat(64)], extractor_version: "1", linker_version: "1", verifier_version: "2", confirmations: [] },
    status, analysis_complete: complete, presentable_current: presentable, reasons: [], citations: [], candidates: [], history: [], confirmations: [], ...over };
  if (presentable && !("value" in over)) d.value = money("USD 16,400");
  return d;
}

/** a reply carrying one envelope */
export function answer(pairs: [unknown, unknown][], extra: Record<string, unknown> = {}, env: Record<string, unknown> = {}) {
  return { text: "From your documents.", extractive: true, ...extra,
    resolution: { schema: ENVELOPE_SCHEMA, contract_version: CONTRACT_VERSION, context: { schema: "aos.resolved-context/v2", facts: pairs.map((p) => p[0]), analysis: [] },
      decisions: pairs.map((p) => p[1]).filter((d) => d !== undefined), ...env } };
}

const A1 = REF("A1_Amendment.txt", "1#c1"), B0 = REF("B0_MSA.txt", "3.1#a1");
/** one fact + decision per status, as the server sends them */
export const BY_STATUS: Record<string, [Record<string, unknown>, Record<string, unknown>]> = {
  in_force: [fact("in_force", { evidence: [ev("A1_Amendment.txt", "1#c1", { role: "controlling", status: "in_force", kind: "change" }), ev("B0_MSA.txt", "3.1#a1", { role: "superseded", status: "superseded", superseded_by: A1 })] }),
    decision("in_force", { citations: [cite(A1, "in_force")], history: [history(B0, money("USD 47,200"))] })],
  deleted: [fact("deleted"), decision("deleted", { value: { kind: "none", raw: "deleted" }, citations: [cite(REF("A1_Amendment.txt", "2#c1"), "deleted")] })],
  superseded: [fact("superseded"), decision("superseded", { history: [history(B0, money("USD 47,200"))], citations: [cite(REF("A4.txt", "1#c1"), "not_stated")] })],
  conditional: [fact("conditional"), decision("conditional", { reasons: ["condition_state_unknown"],
    candidates: [candidate(REF("A1_Amendment.txt", "3#c1"), money("USD 12,000")), candidate(B0, money("USD 47,200"))] })],
  conflicted: [fact("conflicted"), decision("conflicted", { reasons: ["conflicting_changes"], candidates: [candidate(REF("A2.txt", "1#c1"), money("USD 60")), candidate(REF("A3.txt", "1#c1"), money("USD 30"))] })],
  unresolved: [fact("unresolved", { evidence: [ev("A2_Amendment.txt", "p1#c1", { role: "candidate", status: "unresolved", kind: "change", value: money("USD 15,000"),
      extractor: { kind: "model", id: "qwen-local", version: "p5-relations-1" }, verification: "proposed" })],
      analysis: { ...COMPLETE, documents: [{ source_id: "reg-1", source_version: "a".repeat(64), path: "A2_Amendment.txt", reasons: ["unconfirmed"], complete: false, pending_confirmations: 1 }], complete: false } }),
    decision("unresolved", { analysis_complete: false, reasons: ["proposed_only", "unconfirmed"], candidates: [candidate(PROPOSAL, money("USD 15,000"))] })],
  incomplete: [fact("incomplete", { analysis: { ...COMPLETE, documents: [{ source_id: "reg-1", source_version: "a".repeat(64), path: "A1.txt", reasons: ["truncated"], complete: false, unresolved_candidates: 2 }], complete: false } }),
    decision("incomplete", { analysis_complete: false, reasons: ["partial_coverage", "truncated"], history: [history(B0, money("USD 9,000"))] })],
  not_stated: [fact("not_stated"), decision("not_stated", { citations: [cite(REF("B0_MSA.txt", "p"), "not_stated")] })],
};

/** a person confirmed the model's proposal: the decision applied the confirmation, the evidence carries the record */
export const BINDING = "b".repeat(64);
export const CONFIRMED: [Record<string, unknown>, Record<string, unknown>] = [
  fact("in_force", { evidence: [ev("A2_Amendment.txt", "p1#c1", { role: "controlling", status: "in_force", kind: "change", value: money("USD 15,000"),
    extractor: { kind: "model", id: "qwen-local", version: "p5-relations-1" }, verification: "verified_human",
    confirmation: { person: "local-owner", at: "2026-12-06T10:00:00Z", binding: BINDING, verifier_version: "2", documents: ["a".repeat(64)], approval_ref: "appr-1" } })] }),
  decision("in_force", { value: money("USD 15,000"), citations: [cite(PROPOSAL, "in_force")], confirmations: [entry("confirmation", BINDING, "confirmation")],
    inputs: { documents: ["a".repeat(64)], extractor_version: "1", linker_version: "1", verifier_version: "2", confirmations: [BINDING] } })];
