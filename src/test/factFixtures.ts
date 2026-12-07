// Contract facts in the wire form a document answer carries (runtime-contracts v0.3.19 `aos.resolved-context/v1`, plus the optional
// fields of runtime-contracts PR #55). Shapes follow the contract's golden vectors; values are invented.
const FAM = "fam:0123456789abcdef";
const SCOPE = { kind: "session_document", subject: "reg-1", tenant: "local" };
const ref = (file: string, frag: string) => `reg:reg-1/${file}@${"a".repeat(64)}#${frag}`;
const rule = { kind: "rule", id: "contract-rules", version: "1" };
const money = (raw: string) => ({ kind: "money", currency: "USD", minor_exponent: 2, amount_minor: Number(raw.replace(/\D/g, "")) * 100, raw });

export function ev(over: Record<string, unknown> & { file: string; frag: string; role: string; status: string }) {
  const { file, frag, ...rest } = over;
  return { ref: ref(file, frag), kind: "clause", scope: SCOPE, source_id: "reg-1", source_version: "a".repeat(64), content_hash: "rcv1:" + "d".repeat(64),
    span: { locator: `${file}#c10-60`, quote_hash: "rcv1:" + "e".repeat(64) }, extractor: rule, verification: "verified_rule", ...rest };
}
export const REF = ref;

export function fact(status: string, over: Record<string, unknown> = {}) {
  return { slot: { family: FAM, key: "monthly fee", label: "Monthly Fee" }, as_of: "2026-12-06", status, evidence: [], chain: [], basis: [],
    alternatives: [], uncertainty: [], gaps: [], completeness: { complete: true, coverage: [], exhaustive: true, unresolved_seeds: [] },
    snapshot_id: "rcv1:" + "f".repeat(64), reader_scope: { scopes: [SCOPE] }, schema: "aos.resolved-fact/v1", ...over };
}

export const SLOT_REF = `${FAM}#slot:monthly fee`;
export const PROPOSAL = ref("A2_Amendment.txt", "p1#c1");

/** one fact per status, as Context Runtime returns them */
export const BY_STATUS: Record<string, ReturnType<typeof fact>> = {
  in_force: fact("in_force", { value: money("USD 16,400"),
    evidence: [ev({ file: "A1_Amendment.txt", frag: "1#c1", role: "controlling", status: "in_force", kind: "change", value: money("USD 16,400"), effective_from: "2022-12-24" }),
               ev({ file: "B0_MSA.txt", frag: "3.1#a1", role: "superseded", status: "superseded", value: money("USD 47,200"), superseded_by: ref("A1_Amendment.txt", "1#c1") })],
    chain: [{ change: ref("A1_Amendment.txt", "1#c1"), op: "set", effective_from: "2022-12-24", condition_state: "n/a", verification: "verified_rule", spans: [SCOPE] }],
    basis: [{ kind: "later_effective" }] }),
  deleted: fact("deleted", { value: { kind: "none", raw: "deleted" },
    evidence: [ev({ file: "A1_Amendment.txt", frag: "2#c1", role: "controlling", status: "deleted", kind: "change", effective_from: "2022-12-24" })], basis: [{ kind: "deletion" }] }),
  superseded: fact("superseded", { evidence: [ev({ file: "B0_MSA.txt", frag: "3.1#a1", role: "superseded", status: "superseded", value: money("USD 47,200"), superseded_by: ref("A4.txt", "1#c1") }),
    ev({ file: "A4.txt", frag: "1#c1", role: "context", status: "not_stated", kind: "change", effective_from: "2023-03-01" })], basis: [{ kind: "replaced_without_value" }] }),
  conditional: fact("conditional", { uncertainty: ["condition_state_unknown"],
    evidence: [ev({ file: "A1_Amendment.txt", frag: "3#c1", role: "candidate", status: "conditional", kind: "change", value: money("USD 12,000") }),
               ev({ file: "B0_MSA.txt", frag: "3.1#a1", role: "candidate", status: "conditional", value: money("USD 47,200") })],
    alternatives: [{ refs: [ref("B0_MSA.txt", "3.1#a1")], basis: "condition_unknown", value: money("USD 47,200") },
                   { refs: [ref("A1_Amendment.txt", "3#c1")], basis: "condition_unknown", value: money("USD 12,000"), applies_from: "2023-01-13" }] }),
  conflicted: fact("conflicted", { uncertainty: ["conflicting_changes"],
    evidence: [ev({ file: "A2.txt", frag: "1#c1", role: "candidate", status: "conflicted", kind: "change", value: money("USD 60") }),
               ev({ file: "A3.txt", frag: "1#c1", role: "candidate", status: "conflicted", kind: "change", value: money("USD 30") })],
    alternatives: [{ refs: [ref("A2.txt", "1#c1")], basis: "same_day_conflict", value: money("USD 60") }, { refs: [ref("A3.txt", "1#c1")], basis: "same_day_conflict", value: money("USD 30") }] }),
  unresolved: fact("unresolved", { uncertainty: ["proposed_only"],
    evidence: [ev({ file: "A2_Amendment.txt", frag: "p1#c1", role: "candidate", status: "unresolved", kind: "change", value: money("USD 15,000"),
      extractor: { kind: "model", id: "qwen-local", version: "p5-relations-1" }, verification: "proposed" })],
    alternatives: [{ refs: [PROPOSAL], basis: "proposed_only", value: money("USD 15,000") }],
    analysis: { documents: [{ source_id: "reg-1", source_version: "a".repeat(64), path: "A2_Amendment.txt", reasons: ["unconfirmed"], complete: false, pending_confirmations: 1 }], reasons: [], complete: false } }),
  incomplete: fact("incomplete", { uncertainty: ["partial_coverage"], gaps: ["changes partial for A1.txt"],
    completeness: { complete: false, coverage: [], exhaustive: true, unresolved_seeds: [] },
    evidence: [ev({ file: "B0_MSA.txt", frag: "3.1#a1", role: "context", status: "incomplete", value: money("USD 9,000") })], basis: [{ kind: "partial_coverage" }],
    analysis: { documents: [{ source_id: "reg-1", source_version: "a".repeat(64), path: "A1.txt", reasons: ["truncated"], complete: false, unresolved_candidates: 2 }], reasons: [], complete: false } }),
  not_stated: fact("not_stated", { evidence: [ev({ file: "B0_MSA.txt", frag: "p", role: "context", status: "not_stated", kind: "passage" })] }),
};

export const context = (...facts: unknown[]) => ({ schema: "aos.resolved-context/v1", as_of: "2026-12-06", snapshot_id: "rcv1:" + "f".repeat(64), facts, passages: [], line_annotations: [], gaps: [] });

/** a person confirmed the model's proposal: in force, the controlling item verified_human with its recorded confirmation (PR #55) */
export const CONFIRMED = fact("in_force", { value: money("USD 15,000"),
  evidence: [ev({ file: "A2_Amendment.txt", frag: "p1#c1", role: "controlling", status: "in_force", kind: "change", value: money("USD 15,000"),
    extractor: { kind: "model", id: "qwen-local", version: "p5-relations-1" }, verification: "verified_human",
    confirmation: { person: "local-owner", at: "2026-12-06T10:00:00Z", binding: "b".repeat(64), verifier_version: "2", documents: ["a".repeat(64)] } })],
  basis: [{ kind: "later_effective" }], chain: [] });

/** the confirmation recorded on the relationship (a chain step), as runtime-contracts PR #55 is to carry it */
export const CONFIRMED_RELATION = fact("in_force", { ...BY_STATUS.in_force,
  chain: [{ change: ref("A1_Amendment.txt", "1#c1"), op: "set", effective_from: "2022-12-24", condition_state: "n/a", verification: "verified_human", spans: [SCOPE],
    confirmation: { person: "local-owner", at: "2026-12-06T10:00:00Z", binding: "b".repeat(64), verifier_version: "2", documents: ["a".repeat(64)] } }] });
