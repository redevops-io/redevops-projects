import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidekick } from "./Sidekick";
import { ContractFacts } from "./ContractFacts";
import { PendingProvider } from "../hooks/usePending";
import { factsOf } from "../data/contractFacts";
import { FactConfirmationError, makeFactConfirmationApi, type CandidateCard, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import { BINDING, BY_STATUS, CONFIRMED, FAM, PROPOSAL, REF, RV_IF, RV_UNRESOLVED, RV_CONFIRMED, SLOT_REF, answer, decideFor, ev, fact, money, verdictFrom } from "../test/factFixtures";
import { NO_VALUE, cells, current, drawAnswer, lineTexts, opened } from "../test/answerHelpers";

// Regression tests for the two independent reviews of #58. Round 1 (P1-P18, H1-H2, M1-M5, L1-L5) and round 2 (the same probes on the
// fact side and the decision side, and N1-N18), as assertions. The rule: a value is shown only when the decision permits it AND checks
// out against its fact; the card, its evidence, its records and its quoted lines render from one view and never disagree.
afterEach(cleanup);
type O = Record<string, unknown>;
type Pair = [unknown, unknown];
const IF = BY_STATUS.in_force as [O, O];
const A1 = REF("A1_Amendment.txt", "1#c1");
const VALUE = "USD 16,400 (from A1_Amendment.txt)";
const shown = (reply: O, opts: Parameters<typeof drawAnswer>[1] = {}) => { const r = drawAnswer(reply, opts); const c = cells().join("|"); r.unmount(); return c; };
const one = (p: Pair) => shown(answer([p]));
/** the fact changed, the decision as the server derived it from the ORIGINAL fact (they disagree) */
const F = (o: O): Pair => [{ ...IF[0], ...o }, IF[1]];
/** the decision changed */
const D = (o: O): Pair => [IF[0], { ...IF[1], ...o }];
/** fact and decision both changed consistently (the server would send this) */
const FD = (o: O): Pair => { const f = { ...IF[0], ...o }; return [f, decideFor(f)]; };
const doc = (o: O) => ({ source_id: "reg-1", source_version: "a".repeat(64), path: "A1.txt", ...o });
const apiOf = (rs: unknown[]) => ({ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => rs) }) as unknown as FactConfirmationApi;
const line = (ref = A1, o: O = {}) => ({ n: 1, source: "c", source_id: "s", locator: "A1_Amendment.txt:1", passage: "Monthly fee is USD 16,400.", added_by_app: true,
  line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "in_force", note: "SERVER NOTE USD 99,999", ref, fact_ref: SLOT_REF, resolution_version: RV_IF, ...o }] }] });
const withLine = (p: Pair, l: O = line()) => answer([p], { citations: [l] });

describe("the gate: the server's verdict (present()), bound to the fact and its resolution version", () => {
  it("no verdict, a verdict that withholds, or one for another fact or version: nothing is shown", () => {
    expect(shown(answer([IF], {}, {}, { verdict: false }))).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, {}, { verdict: verdictFrom([IF[1]], "malformed") }))).toBe(NO_VALUE);
    const v = verdictFrom([IF[1]]) as { facts: Record<string, Record<string, unknown>> };
    expect(shown(answer([IF], {}, {}, { verdict: { ...v, facts: { [SLOT_REF]: { ...v.facts[SLOT_REF], presentable: false } } } }))).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, {}, { verdict: { ...v, facts: { [SLOT_REF]: { ...v.facts[SLOT_REF], resolution_version: "2".repeat(64) } } } }))).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, {}, { verdict: { ...v, facts: { [`${FAM}#slot:other`]: v.facts[SLOT_REF] } } }))).toBe(NO_VALUE);
    expect(shown(answer([IF]))).toBe(VALUE);
  });
  it("the verdict is the gate, not the only check: a permitted figure the client's checks refuse is still withheld", () => {
    expect(shown(answer([D({ value: money("USD 99,999") })]))).toBe(NO_VALUE);
    expect(shown(answer([D({ resolution_version: "3".repeat(64) })], {}, {}, { verdict: verdictFrom([{ ...IF[1], resolution_version: "3".repeat(64) }]) }))).toBe(NO_VALUE);
  });
  it("defence in depth: extra members, non-canonical inputs, a verifier the app does not accept, a legacy member beside the envelope", () => {
    expect(one(D({ extra: 1 }))).toBe(NO_VALUE);
    expect(one(D({ citations: (IF[1].citations as O[]).map((c) => ({ ...c, note: "x" })) }))).toBe(NO_VALUE);
    expect(one(D({ inputs: { ...(IF[1].inputs as O), documents: ["b".repeat(64), "a".repeat(64)] } }))).toBe(NO_VALUE);
    expect(shown(answer([IF]), { verifierVersion: "9" })).toBe(NO_VALUE);
    expect(shown(answer([IF]), { verifierVersion: "2" })).toBe(VALUE);
    expect(shown({ ...answer([IF]), resolved_context: { facts: [] } })).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, { extra: true }))).toBe(NO_VALUE);
  });
  it("a context that reports one of the figure's documents analysed in part withholds it", () => {
    const r = answer([IF]);
    (r.resolution.context as O).analysis = [{ source_id: "reg-1", source_version: "a".repeat(64), reasons: ["timeout"], complete: false }];
    expect(shown(r)).toBe(NO_VALUE);
  });
});

describe("the value: decision AND fact (P1-P13, N2-N4, N6, N18)", () => {
  it("the fixture shows the fact's value", () => expect(one(IF)).toBe(VALUE));
  it("P1 no analysis on the fact (decision says complete): withheld; consistently derived it is withheld too", () => {
    const { analysis: _a, ...f } = IF[0];
    expect(one([f, IF[1]])).toBe(NO_VALUE);
    expect(one([f, decideFor(f)])).toBe(NO_VALUE);
    expect(shown({ resolved_context: { facts: [IF[0]] } })).toBe(NO_VALUE);
    expect(shown(answer([[IF[0], undefined]]))).toBe(NO_VALUE);
  });
  it("P2/P2b/P3 an incomplete or contradictory fact analysis: withheld, from either side", () => {
    for (const a of [{ documents: [], reasons: [], complete: false }, { documents: [doc({ reasons: [], complete: false })], reasons: [], complete: false },
      { documents: [], reasons: ["truncated"], complete: true }]) { expect(one(F({ analysis: a }))).toBe(NO_VALUE); expect(one(FD({ analysis: a }))).toBe(NO_VALUE); }
    expect(one(D({ analysis_complete: false }))).toBe(NO_VALUE);
    expect(one(D({ reasons: ["truncated"] }))).toBe(NO_VALUE);
  });
  it("P4/P5 reasons (or any list) that are not lists, on either side: withheld, no crash", () => {
    expect(one(F({ analysis: { documents: [], reasons: "truncated", complete: false } }))).toBe(NO_VALUE);
    for (const k of ["reasons", "citations", "candidates", "history", "confirmations"]) for (const v of ["truncated", 3, null, { a: 1 }]) expect(one(D({ [k]: v }))).toBe(NO_VALUE);
  });
  it("P6 a fact analysis that is a list, a string or null: withheld (the decision's check against the fact fails)", () => {
    for (const a of [[], "partial", null]) expect(one(F({ analysis: a }))).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, { context: { facts: [IF[0]], analysis: "partial" } }))).toBe(NO_VALUE);
  });
  it("P7 completeness on the fact does not promote; analysis decides; P8 an uncertainty on the fact or decision withholds", () => {
    expect(one(F({ uncertainty: ["proposed_only"] }))).toBe(NO_VALUE);
    expect(one(FD({ uncertainty: ["proposed_only"] }))).toBe(NO_VALUE);
    expect(one(D({ reasons: ["proposed_only"] }))).toBe(NO_VALUE);
  });
  it("P9 gaps alone are not a reason: the value stays", () => expect(one(FD({ gaps: ["model not used"] }))).toBe(VALUE));
  it("P10 L1 an unknown status on either side: could not be read", () => {
    expect(one(D({ status: "IN_FORCE" }))).toBe(NO_VALUE);
    expect(one(F({ status: "in_force_pending" }))).toBe(NO_VALUE);
    drawAnswer(answer([D({ status: "IN_FORCE" })]));
    expect(screen.getByText("Could not be read")).toBeTruthy();
  });
  it("P11 M4 two decisions or two facts for one slot: that slot only, once, with unique keys", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(shown(answer([IF], {}, { decisions: [IF[1], IF[1]] }))).toBe(NO_VALUE);
    expect(shown(answer([IF, [IF[0], undefined]]))).toBe(NO_VALUE);
    expect(err.mock.calls.some((c) => String(c[0]).includes("same key"))).toBe(false);
    err.mockRestore();
  });
  it("N12 duplicate decisions with different content withhold that slot; another slot is unaffected", () => {
    const other = fact("in_force", { value: money("USD 1"), evidence: [ev("T.txt", "1#c1", { role: "controlling", status: "in_force", value: money("USD 1") })] }, { family: FAM, key: "term", label: "Term" });
    const d2 = decideFor(other);
    expect(shown(answer([IF, [other, d2]], {}, { decisions: [IF[1], { ...IF[1], value: money("USD 99") }, d2] }))).toBe(`${NO_VALUE}|USD 1 (from T.txt)`);
  });
  it("P12 N9 a model-made controlling item without an applied, named, dated confirmation: withheld", () => {
    const evs = (IF[0].evidence as O[]).map((e, i) => (i === 0 ? { ...e, extractor: { kind: "model", id: "q", version: "1" }, verification: "proposed" } : e));
    expect(one(F({ evidence: evs }))).toBe(NO_VALUE);
    expect(one(FD({ evidence: evs }))).toBe(NO_VALUE);
    const [f, d] = CONFIRMED;
    const e0 = (f.evidence as O[])[0];
    const noIdentity = { ...f, evidence: [{ ...e0, confirmation: { binding: BINDING } }] };
    expect(one([noIdentity, decideFor(noIdentity)])).toBe(NO_VALUE);
    const notApplied = { ...f, evidence: [{ ...e0, confirmation: { binding: "c".repeat(64), person: "p", at: "2026-12-06T10:00:00Z" } }] };
    expect(one([notApplied, d])).toBe(NO_VALUE);
    expect(one([notApplied, { ...decideFor(notApplied), confirmations: [], inputs: { ...(d.inputs as O), confirmations: [] } }])).toBe(NO_VALUE);
    expect(one(CONFIRMED)).toMatch(/USD 15,000/);
  });
  it("finding 8: the model check is on the CONTROLLING item only (a model-proposed candidate cited beside a rule value does not withhold)", () => {
    const f = { ...IF[0], evidence: [...(IF[0].evidence as O[]), ev("A9.txt", "p#c1", { role: "context", status: "not_stated", extractor: { kind: "model", id: "q", version: "1" }, verification: "proposed" })] };
    expect(one([f, decideFor(f)])).toBe(VALUE);
  });
  it("P13 a label that is not text: no crash", () => expect(() => one(F({ slot: { family: FAM, key: "monthly fee", label: 5 } }))).not.toThrow());
  it("N2 the decision's value differs from the fact's (in full, raw included): withheld", () => {
    expect(one(D({ value: money("USD 99,999") }))).toBe(NO_VALUE);
    expect(one(D({ value: { ...money("USD 16,400"), raw: "USD 16400" } }))).toBe(NO_VALUE);
  });
  it("N3 the decision says in force, the fact conditional: withheld", () => expect(one(F({ status: "conditional" }))).toBe(NO_VALUE));
  it("N4 the fact's analysis is incomplete (model_unavailable), the decision says complete: withheld", () =>
    expect(one(F({ analysis: { documents: [doc({ reasons: ["model_unavailable"], complete: false })], reasons: ["model_unavailable"], complete: false, verifier_version: "2" } }))).toBe(NO_VALUE));
  it("N6 a value whose raw text is missing or not text: withheld, no fallback", () => {
    expect(one(FD({ value: { kind: "money", raw: 16400 } }))).toBe(NO_VALUE);
    expect(one(FD({ value: { kind: "money", amount_minor: 1640000 } }))).toBe(NO_VALUE);
    expect(one(FD({ value: { kind: "none" } }))).toBe(NO_VALUE);
  });
  it("N18 a decision for another as-of date or snapshot: withheld", () => {
    expect(one(D({ as_of: "1999-01-01" }))).toBe(NO_VALUE);
    expect(one(D({ snapshot_id: "rcv1:" + "0".repeat(64) }))).toBe(NO_VALUE);
  });
  it("an unsupported or missing contract version, or a malformed envelope, withholds everything", () => {
    for (const env of [{ contract_version: "aos.resolution-contract/2" }, { contract_version: undefined }, { schema: "x" }, { decisions: "x" }]) expect(shown(answer([IF], {}, env))).toBe(NO_VALUE);
    expect(one(D({ contract_version: "aos.resolution-contract/0" }))).toBe(NO_VALUE);
  });
  it("N11 a look-alike fact ref (Cyrillic e) is another figure: no value, the line is unbound", () => {
    const look = SLOT_REF.replace("fee", "fеe");
    expect(one(D({ fact_ref: look })).split("|").every((c) => c === NO_VALUE)).toBe(true);
    drawAnswer(withLine(IF, line(A1, { fact_ref: look })));
    expect(lineTexts()[0]).toMatch(/^unbound\|/);
  });
});

describe("one view: card, evidence, records and quoted lines agree (N1, N5, N7, N8, N13, P14-P16, N17)", () => {
  const rec = (o: O) => ({ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-05T00:00:00Z", state: "active", resolution_version: RV_CONFIRMED, value: "USD 15,000", ...o });
  it("N1 BLOCKER an invalidated confirmation the value rests on withholds the figure in the card AND its quoted line; the passage stays closed", async () => {
    const reply = answer([CONFIRMED], { citations: [line(PROPOSAL, { resolution_version: RV_CONFIRMED })] });
    drawAnswer(reply, { records: [rec({ state: "invalidated", reason: "document_changed" }) as never] });
    expect(current()).toBe(NO_VALUE);
    expect(document.querySelector(".fact .fact-badge")!.textContent).toContain("Withheld");
    expect(lineTexts()[0]).toBe("incomplete|Withheld Withheld; no value is given");
    expect(opened()).toEqual([false]);
    expect(document.querySelector(".fact-invalidated")!.getAttribute("role")).toBe("status");
    expect(document.querySelector(".fact-invalidated")!.textContent).toMatch(/no longer applies: a document of this contract changed/);
  });
  it("N1 also when the records arrive later from the app", async () => {
    drawAnswer(answer([CONFIRMED], { citations: [line(PROPOSAL, { resolution_version: RV_CONFIRMED })] }), { api: apiOf([rec({ state: "invalidated", reason: "document_changed" })]) });
    await waitFor(() => expect(document.querySelector(".fact-invalidated")).not.toBeNull());
    expect(current()).toBe(NO_VALUE);
    expect(lineTexts()[0]).toMatch(/^incomplete\|/);
  });
  it("N5 a conditional fact whose evidence is labelled in force by the server: shown as historical, never 'in force'", () => {
    const base = REF("B0_MSA.txt", "3.1#a1"), amend = REF("A1_Amendment.txt", "3#c1");
    const f = fact("conditional", { uncertainty: ["condition_state_unknown"], evidence: [ev("B0_MSA.txt", "3.1#a1", { role: "candidate", status: "in_force", value: money("USD 47,200") }),
      ev("A1_Amendment.txt", "3#c1", { role: "candidate", status: "conditional", value: money("USD 12,000") })] });
    drawAnswer(answer([[f, decideFor(f)]], { citations: [line(base)] }));
    expect(screen.getByRole("list", { name: "Evidence of this figure" }).textContent).not.toMatch(/in force/);
    expect(screen.getByRole("list", { name: "Evidence of this figure" }).textContent).toMatch(/historical, not the current value/);
    expect(lineTexts()[0]).not.toMatch(/^in_force|In force/);
    void amend;
  });
  it("N7 BLOCKER server note text is never shown; a line's words come from the view", () => {
    drawAnswer(withLine(IF));
    expect(document.body.textContent).not.toContain("SERVER NOTE");
    expect(lineTexts()).toEqual(["in_force|In force In force as of 2026-12-06: USD 16,400"]);
  });
  it("N8 a clause the app added to a withheld figure, with no line status, does not open by itself", () => {
    const { value: _v, ...d } = IF[1];
    drawAnswer(answer([[IF[0], { ...d, analysis_complete: false, presentable_current: false, reasons: ["model_unavailable"] }]], { citations: [{ ...line(), line_status: [] }] }));
    expect(opened()).toEqual([false]);
  });
  it("N13 an entry with no kind is unbound", () => {
    const cits = (IF[1].citations as O[]).map(({ kind: _k, ...c }) => c);
    drawAnswer(answer([D({ citations: cits })], { citations: [line()] }));
    expect(lineTexts()[0]).toMatch(/^unbound\|/);
  });
  it("P14 M2 N17 a record for another version, or of another item, is never shown beside the value", () => {
    drawAnswer(answer([IF]), { records: [rec({ candidate_ref: A1, person: "mallory", resolution_version: "9".repeat(64), value: "USD 16,400" }) as never,
      rec({ candidate_ref: A1, person: "eve" }) as never] });
    expect(current()).toBe(VALUE);
    expect(document.body.textContent).not.toMatch(/mallory|eve/);
  });
  it("P16 a withheld figure's line is withheld, closed, and has no value", () => {
    const { value: _v, ...d } = IF[1];
    drawAnswer(answer([[IF[0], { ...d, analysis_complete: false, presentable_current: false, reasons: ["model_not_used"] }]], { citations: [line()] }));
    expect(lineTexts()[0]).toMatch(/^contradictory|^incomplete|^unreadable|^unbound/);
    expect(document.querySelector(".sk-linestatus")!.textContent).not.toMatch(/In force|16,400/);
    expect(opened()).toEqual([false]);
  });
  it("candidates (and any 'applies from' date) come only from the decision's entries, never from fact.alternatives", () => {
    for (const st of ["conditional", "conflicted"]) {
      const [f] = BY_STATUS[st];
      const forged = { ...f, alternatives: [{ refs: [REF("Z.txt", "9")], basis: "condition_unknown", value: money("USD 777,777"), applies_from: "2031-01-01" }] };
      const r = drawAnswer(answer([[forged, decideFor(f)]]));
      expect(document.body.textContent).not.toMatch(/777,777|2031-01-01/);
      expect(screen.getAllByTestId("fact-candidate").length).toBeGreaterThan(0);
      r.unmount();
    }
  });
  it("lines: history is 'not currently applicable'; a ref the decision does not cite is unbound", () => {
    drawAnswer(answer([IF], { citations: [line(REF("B0_MSA.txt", "3.1#a1")), line(REF("Z.txt", "1"))] }));
    const t = lineTexts();
    expect(t[0]).toMatch(/^history\|Not currently applicable An earlier statement \(USD 47,200\); not currently applicable$/);
    expect(t[1]).toMatch(/^unbound\|/);
  });
});

describe("robustness (P17, P18, N10, N14-N16, M1)", () => {
  it("P17 text from the wire is text, never markup", () => {
    const { container } = drawAnswer(answer([FD({ slot: { family: FAM, key: "monthly fee", label: "<img src=x onerror=alert(1)>" } })]));
    expect(container.querySelectorAll("img").length).toBe(0);
  });
  it("P18 a malformed reply in the Sidekick panel: the panel stays, the figure is withheld", async () => {
    const client = { askSidekick: vi.fn(async () => answer([D({ reasons: "truncated", citations: 5 })])), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}} seed={{ text: "fee?", send: true, nonce: 1 }} /></PendingProvider>);
    await screen.findByTestId("answer-text-withheld");                       // its written answer is not drawn beside a withheld figure (fifth review)
    expect(screen.queryByText("From your documents.")).toBeNull();
    expect(cells()).toEqual([NO_VALUE]);
  });
  it("N10 prototype keys never act as reasons or fields", () => {
    for (const r of ["__proto__", "constructor", "toString"]) {
      const f = { ...IF[0], analysis: { documents: [doc({ reasons: [r], complete: false })], reasons: [r], complete: false, verifier_version: "2" } };
      const r1 = drawAnswer(answer([[f, decideFor(f)]], { citations: [line()] }));
      expect(cells()).toEqual([NO_VALUE]);
      expect(document.body.textContent).not.toMatch(/function|\[object/);
      r1.unmount();
    }
    const j = JSON.parse(JSON.stringify(answer([IF])).replace('"presentable_current":true', '"__proto__":{"x":1},"presentable_current":true'));
    expect(shown(j)).toBe(NO_VALUE);                                     // an own __proto__ key is an extra member: refused
    const j2 = JSON.parse(JSON.stringify(answer([IF])).replace('"schema":"aos.resolution-response/v1"', '"__proto__":{"schema":"aos.resolution-response/v1"}'));
    expect(shown(j2)).toBe(NO_VALUE);                                    // an inherited schema is not the envelope's
  });
  it("N14 reading is linear in the number of figures (10,000 figures within a few seconds even on a slow runner)", () => {
    const build = (n: number) => { const pairs: Pair[] = [];
      for (let i = 0; i < n; i++) { const f = fact("in_force", { value: money("USD 1"), evidence: [ev("T.txt", `${i}#c1`, { role: "controlling", status: "in_force", value: money("USD 1") })] },
        { family: FAM, key: `k${i}`, label: "Figure" }); pairs.push([f, decideFor(f)]); }
      return answer(pairs); };
    const small = build(2000), large = build(10000);
    factsOf(small);                                                                   // warm up
    const t0 = performance.now(); factsOf(small); const ms2k = performance.now() - t0;
    const t1 = performance.now(); const fs = factsOf(large); const ms10k = performance.now() - t1;
    expect(fs.filter((f) => f.current).length).toBe(10000);
    expect(ms10k / Math.max(ms2k, 1)).toBeLessThan(12);                              // five times the figures: about five times the time, never quadratic
    expect(ms10k).toBeLessThan(6000);
  }, 60_000);
  it("N15 N16 deeply nested passages and values neither crash nor blank the conversation", async () => {
    let deep: unknown = "x"; for (let i = 0; i < 50000; i++) deep = [deep];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => drawAnswer(answer([IF], { citations: [{ n: 1, locator: "a", passage: deep }] }))).not.toThrow();
    cleanup();
    let node: O = {}; const root = node; for (let i = 0; i < 50000; i++) { const n: O = {}; node.a = n; node = n; }
    expect(one(FD({ value: { kind: "money", raw: "USD 1", extra: root } }))).toBe(NO_VALUE);
    const client = { askSidekick: vi.fn(async () => answer([IF], { citations: [{ n: 1, locator: "a", passage: deep }] })), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}} seed={{ text: "fee?", send: true, nonce: 1 }} /></PendingProvider>);
    await screen.findByText("From your documents.");
    expect(screen.getByPlaceholderText(/Tell Sidekick/)).toBeTruthy();
    err.mockRestore();
  });
  it("M1 a figure whose drawing throws is its own card; the others stay", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const [good] = factsOf(answer([IF]));
    const bad = { ...good, key: "bad", label: "Late Fee", candidates: null } as never;
    render(<ContractFacts facts={[good, bad]} api={null} />);
    expect(screen.getAllByTestId("fact")).toHaveLength(2);
    expect(screen.getByText(/Late Fee/).closest("section")!.textContent).toMatch(/Could not be read/);
    err.mockRestore();
  });
});

const CARD: CandidateCard = { slot: "Monthly Fee", slot_ref: SLOT_REF, as_of: "2026-12-06", candidate_ref: PROPOSAL, value: "USD 15,000", file: "A2_Amendment.txt", source: "contracts",
  sentence: "The recurring monthly charge is USD 15,000.", effective_from: "", model: { id: "qwen-local", version: "p5-relations-1" }, verification: "proposed",
  verifier: { name: "verifier" }, checks: { status: "unresolved", uncertainty: [], candidates: [], gaps: [] }, documents: [], digest: "c".repeat(64), can_decide: true, fact_ref: SLOT_REF, resolution_version: RV_UNRESOLVED };

describe("confirmation flow (L2-L5, finding 10)", () => {
  it("L2 a figure withheld only for a waiting confirmation keeps its queued proposal confirmable, never current", async () => {
    drawAnswer(answer([BY_STATUS.unresolved]), { api: { card: vi.fn(async () => CARD), decide: vi.fn(), records: vi.fn(async () => []) } as never });
    expect(current()).toBe(NO_VALUE);
    expect(await screen.findByRole("button", { name: /Review to confirm or reject: the proposal for Monthly Fee/ })).toBeTruthy();
  });
  it("L3 when the card changed and the latest cannot be loaded, nothing can be decided", async () => {
    let n = 0;
    const api = { card: vi.fn(async () => { n++; if (n > 1) throw new FactConfirmationError(0, "unreachable", "Can't reach the app."); return CARD; }),
      decide: vi.fn(async () => { throw new FactConfirmationError(409, "stale", "changed"); }), records: vi.fn(async () => []) } as unknown as FactConfirmationApi;
    drawAnswer(answer([BY_STATUS.unresolved]), { api });
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
    // fourth review F4a: the old card is no longer what a decision would be bound to; it goes, and so do its buttons
    expect(screen.queryByRole("button", { name: "Confirm this proposal" })).toBeNull();
    expect(screen.queryByTestId("review-sentence")).toBeNull();
  });
  it("finding 10 (fourth review F3/F4b) after a stale 409 a reloaded card of another resolution version is never adopted: nothing can be decided", async () => {
    const RV2 = "2".repeat(64);
    const decide = vi.fn(async () => { throw new FactConfirmationError(409, "stale", "changed"); });
    let c = 0;
    const api = { card: vi.fn(async () => (++c === 1 ? CARD : { ...CARD, resolution_version: RV2 })), decide, records: vi.fn(async () => []) } as unknown as FactConfirmationApi;
    drawAnswer(answer([BY_STATUS.unresolved]), { api });
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    await waitFor(() => expect(api.card).toHaveBeenCalledTimes(2));
    expect((await screen.findByRole("alert")).textContent).toMatch(/different reading of the documents/);
    const btn = screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls.every((x) => (x as unknown[])[4] === RV_UNRESOLVED)).toBe(true);
  });
  it("finding 10 after a stale 409 a reloaded card of the SAME reading with a new digest: the decision carries the new digest and the figure's version", async () => {
    let n = 0;
    const decide = vi.fn(async () => { n++; if (n === 1) throw new FactConfirmationError(409, "stale", "changed");
      return { slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-06T11:00:00Z", state: "active", resolution_version: RV_UNRESOLVED }; });
    let c = 0;
    const api = { card: vi.fn(async () => (++c === 1 ? CARD : { ...CARD, digest: "e".repeat(64) })), decide, records: vi.fn(async () => []) } as unknown as FactConfirmationApi;
    drawAnswer(answer([BY_STATUS.unresolved]), { api });
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    await screen.findByRole("alert");
    await waitFor(() => expect((screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Confirm this proposal" }));
    await waitFor(() => expect(decide).toHaveBeenLastCalledWith(SLOT_REF, PROPOSAL, "confirm", "e".repeat(64), RV_UNRESOLVED, "2026-12-06"));
  });
  it("finding 10 a card about another figure or candidate never enables the buttons", async () => {
    for (const bad of [{ ...CARD, slot_ref: `${FAM}#slot:other` }, { ...CARD, candidate_ref: REF("X.txt", "1") }]) {
      drawAnswer(answer([BY_STATUS.unresolved]), { api: { card: vi.fn(async () => bad), decide: vi.fn(), records: vi.fn(async () => []) } as never });
      fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/another figure/);
      expect(screen.queryByRole("button", { name: "Confirm this proposal" })).toBeNull();
      cleanup();
    }
  });
  it("L3 a decision that never answers ends with words", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
    const p = makeFactConfirmationApi("/", "main", fetcher as never).decide(SLOT_REF, PROPOSAL, "confirm", "c".repeat(64), RV_UNRESOLVED, "2026-12-06").catch((e) => e);
    await vi.advanceTimersByTimeAsync(31_000);
    const err = await p;
    vi.useRealTimers();
    expect(err.code).toBe("timeout");
  });
  it("L4 after a decision focus moves to the result; the status region appears only then, with no alert inside a status", async () => {
    const api = { card: vi.fn(async () => CARD), records: vi.fn(async () => []),
      decide: vi.fn(async () => ({ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-06T11:00:00Z", state: "active", resolution_version: RV_UNRESOLVED })) } as unknown as FactConfirmationApi;
    drawAnswer(answer([BY_STATUS.unresolved]), { api });
    expect(screen.queryByTestId("decision-result")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    const result = await screen.findByTestId("decision-result");
    expect(result.textContent).toBe("Your confirmation is recorded.");
    await waitFor(() => expect(document.activeElement).toBe(result));
    expect(document.querySelector("[role=status] [role=alert]")).toBeNull();
  });
});
