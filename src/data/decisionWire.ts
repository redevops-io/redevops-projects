// The wire types of the authoritative resolution (FactDecision shape 2026-12-06; runtime-contracts #55 `runtime_contracts.graph.decision`,
// produced by context-runtime #117 and validated by agentic-os before it is sent). Read ONLY through data/contractFacts.ts, which treats
// every field as untrusted. TODO(#55): align with the released module.

export const ENVELOPE_SCHEMA = "aos.resolution-response/v1";
export const DECISION_SCHEMA = "aos.fact-decision/v1";
/** The only contract version this screen renders. Anything else withholds every figure (no fallback). */
export const CONTRACT_VERSION = "aos.resolution-contract/1";

export interface TypedValueWire { kind: string; raw?: string; [k: string]: unknown }

/** One entry of a decision's lists; it carries its decision's fact_ref and resolution_version, else it is unbound. */
export interface DecisionEntry {
  fact_ref: string; resolution_version: string;
  kind: "citation" | "candidate" | "history" | "confirmation";
  ref: string;
  /** citations: the evidence status vocabulary; candidates: "candidate"; history: "not_currently_applicable" */
  label: string;
  value?: TypedValueWire;
}

export interface ResolutionInputs {
  documents: string[]; extractor_version: string; linker_version: string; verifier_version: string;
  /** sorted bindings of the applied confirmations */
  confirmations: string[];
}

export interface FactDecision {
  schema: typeof DECISION_SCHEMA; contract_version: typeof CONTRACT_VERSION;
  fact_ref: string; as_of: string; snapshot_id: string;
  /** sha256 hex of the canonical JSON of {contract_version, fact_ref, as_of, snapshot_id, inputs} */
  resolution_version: string;
  inputs: ResolutionInputs;
  status: string;
  analysis_complete: boolean;
  /** derived: status in {in_force, deleted} AND analysis_complete AND a supported contract version */
  presentable_current: boolean;
  reasons: string[];
  citations: DecisionEntry[]; candidates: DecisionEntry[]; history: DecisionEntry[]; confirmations: DecisionEntry[];
  /** present only when presentable_current */
  value?: TypedValueWire;
}

export interface ResolutionResponse {
  schema: typeof ENVELOPE_SCHEMA; contract_version: typeof CONTRACT_VERSION;
  /** aos.resolved-context/v2 */
  context: { facts?: unknown[]; analysis?: unknown[]; [k: string]: unknown };
  decisions: FactDecision[];
}
