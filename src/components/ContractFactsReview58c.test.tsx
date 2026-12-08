import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerFacts, DocumentAnswer } from "./ContractFacts";
import { buildViews, factsOf, lineFor, slotKey } from "../data/contractFacts";
import { canonicalJson } from "../data/sha256";
import type { FactConfirmationApi } from "../data/factConfirmation";
import { BY_STATUS, CONFIRMED, FAM, PROPOSAL, RV_IF, SLOT_REF, answer, decideFor, ev, fact, money, REF, verdictFrom } from "../test/factFixtures";

// Regression tests for the third independent review of #58 (Probe58e G1-G8, Probe58canon). The rule under test: the server's verdict gates
// EVERYTHING drawn from a decision. Without a verdict that validates the decision, only the withheld card is drawn: no status sentence,
// candidate, history, citation label or quoted-line label. Records, lines and sentences never carry server strings or unbound values.
afterEach(cleanup);
type O = Record<string, unknown>;
type Pair = [O, O];
const IF = BY_STATUS.in_force as Pair;
const A1 = REF("A1_Amendment.txt", "1#c1");
const NO_VALUE = "No current value is given";
const body = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const cells = () => screen.queryAllByTestId("current-value").map((n) => n.textContent).join("|");
const lines = () => Array.from(document.querySelectorAll(".sk-linestatus li")).map((li) => `${li.getAttribute("data-status")}|${li.textContent}`);
const opened = () => Array.from(document.querySelectorAll(".sk-cites details")).map((d) => d.hasAttribute("open"));
const apiOf = (rs: unknown[] | (() => Promise<unknown[]>)) => ({ card: vi.fn(), decide: vi.fn(), records: vi.fn(typeof rs === "function" ? rs : async () => rs) }) as unknown as FactConfirmationApi & { records: ReturnType<typeof vi.fn> };
const cite = (ref: string, factRef: string, rv: string, o: O = {}) => ({ n: 1, source: "c", source_id: "s", locator: "A1_Amendment.txt:1", passage: "Monthly fee is USD 16,400.", added_by_app: true,
  line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "in_force", note: "n", ref, fact_ref: factRef, resolution_version: rv, ...o }] }] });
/** the withheld card and nothing else drawn from the decision */
function onlyWithheldCard() {
  const card = screen.getByTestId("fact");
  expect(card.querySelector(".fact-badge")!.textContent).toMatch(/Withheld|Could not be read/);
  for (const sel of ["[data-testid=fact-candidate]", ".fact-earlier", ".fact-evidence", ".fact-confirmed", ".fact-unbound", "[data-testid=confirmation-queue]"]) expect(card.querySelector(sel)).toBeNull();
  expect(card.textContent).not.toMatch(/USD|applies from|replaced|documents change|may apply|closest passages/i);
}

describe("H1 G1: without a verdict that validates the decision, only the withheld card", () => {
  for (const st of ["conditional", "superseded", "conflicted", "unresolved"]) {
    it(`${st}: no verdict, and a verdict that refuses it as contradictory`, () => {
      const p = BY_STATUS[st] as Pair;
      render(<DocumentAnswer reply={answer([p], {}, {}, { verdict: false })} citations={[cite(String(((p[0].evidence as O[])[0]).ref), SLOT_REF, String(p[1].resolution_version)) as never]} extractive />);
      onlyWithheldCard();
      expect(lines().every((l) => l.startsWith("incomplete|"))).toBe(true);
      expect(opened()).toEqual([false]);
      cleanup();
      render(<DocumentAnswer reply={answer([p], {}, {}, { verdict: { withheld_all: null, facts: { [SLOT_REF]: { presentable: false, reasons: ["contradictory_status"], resolution_version: p[1].resolution_version } } } })} />);
      onlyWithheldCard();
    });
  }
  it("each failure class refuses the decision; a status reason (conditional and the like) does not", () => {
    const p = BY_STATUS.conditional as Pair;
    for (const cls of ["malformed", "contradictory_status", "unsupported_version", "confirmation_mismatch", "stale_confirmation", "duplicate_slot"]) {
      const r = render(<AnswerFacts reply={answer([p], {}, {}, { verdict: { withheld_all: null, facts: { [SLOT_REF]: { presentable: false, reasons: [cls], resolution_version: p[1].resolution_version } } } })} />);
      onlyWithheldCard();
      r.unmount();
    }
    render(<AnswerFacts reply={answer([p])} />);
    expect(screen.getAllByTestId("fact-candidate")).toHaveLength(2);
  });
  it("G1b a candidate value from an inadmissible item is never drawn, with or without a verdict", () => {
    const f = fact("conditional", { uncertainty: ["condition_state_unknown"], evidence: [ev("A1.txt", "3#c1", { role: "candidate", status: "conditional", kind: "change", value: money("USD 777,777"), verification: "proposed" })] });
    const r = render(<AnswerFacts reply={answer([[f, decideFor(f)]], {}, {}, { verdict: false })} />);
    expect(body()).not.toContain("777,777");
    r.unmount();
    render(<AnswerFacts reply={answer([[f, decideFor(f)]])} />);
    expect(body()).not.toContain("777,777");                                         // the decision carries no value for an inadmissible item
    const forged = { ...decideFor(f) } as O;
    (forged.candidates as O[])[0] = { ...(forged.candidates as O[])[0], value: money("USD 777,777") };
    cleanup();
    render(<AnswerFacts reply={answer([[f, forged]])} />);
    expect(body()).not.toContain("777,777");                                         // a decision that gives it one does not check out
  });
});

describe("M1 G2: a candidate's line is a candidate's", () => {
  it("a figure in force does not list candidates (refused); a candidate line is never 'In force' and never opens itself", () => {
    const f = fact("in_force", { value: money("USD 16,400"), evidence: [ev("A1_Amendment.txt", "1#c1", { role: "controlling", status: "in_force", kind: "change", value: money("USD 16,400") }),
      ev("A9_Draft.txt", "1#c1", { role: "candidate", status: "unresolved", kind: "change", value: money("USD 99,000") })] });
    const d = decideFor(f);
    render(<DocumentAnswer reply={answer([[f, d]])} citations={[cite(REF("A9_Draft.txt", "1#c1"), SLOT_REF, String(d.resolution_version)) as never]} extractive />);
    expect(cells()).toBe(NO_VALUE);
    expect(lines().join()).not.toMatch(/in_force|In force/);
    expect(opened()).toEqual([false]);
    cleanup();
    const [cf, cd] = BY_STATUS.conditional as Pair;
    render(<DocumentAnswer reply={answer([[cf, cd]])} citations={[cite(String(((cf.evidence as O[])[0]).ref), SLOT_REF, String(cd.resolution_version)) as never]} extractive />);
    expect(lines()[0]).toBe("candidate|Candidate A candidate (USD 12,000); not the current value");
    expect(opened()).toEqual([false]);
  });
});

describe("M2 G3: records are bound by fact ref, resolution version, candidate ref and value", () => {
  it("no verdict: nothing of any record is drawn", async () => {
    const p = BY_STATUS.unresolved as Pair;
    const recs = [{ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "reject", person: "mallory", at: "2026-12-01T00:00:00Z", state: "active", value: "USD 999,999", resolution_version: p[1].resolution_version }];
    const api = apiOf(recs);
    render(<AnswerFacts reply={answer([p], {}, {}, { verdict: false })} api={api} />);
    await waitFor(() => expect(api.records).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(body()).not.toMatch(/mallory|999,999/);
    onlyWithheldCard();
  });
  it("with a verdict: a record of another version is not drawn; where the decision gives the candidate no value, no record's value is drawn", async () => {
    const p = BY_STATUS.unresolved as Pair;
    const rv = p[1].resolution_version;
    const recs = [
      { slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "reject", person: "mallory", at: "2026-12-01T00:00:00Z", state: "rejected", value: "USD 999,999", resolution_version: rv },
      { slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "eve", at: "2026-12-02T00:00:00Z", state: "invalidated", resolution_version: "9".repeat(64) },
      { slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "trent", at: "2026-12-03T00:00:00Z", state: "active", resolution_version: rv },
    ];
    render(<AnswerFacts reply={answer([p])} api={apiOf(recs)} />);
    await screen.findByText(/trent/);
    expect(body()).not.toMatch(/999,999|eve/);                                        // the other version's record, and any value from a record
    expect(body()).toContain("Rejected by mallory");                                 // bound by fact ref, version and candidate: its person is said
  });
  it("G3b an invalidated record of a CANDIDATE never sits beside a current value", async () => {
    render(<AnswerFacts reply={answer([CONFIRMED])} api={apiOf([{ slot_ref: SLOT_REF, candidate_ref: REF("A9_Draft.txt", "1#c1"), decision: "confirm", person: "local-owner",
      at: "2026-12-02T00:00:00Z", state: "invalidated", reason: "document_changed", value: "USD 99,000", resolution_version: String(CONFIRMED[1].resolution_version) }])} />);
    await waitFor(() => expect(cells()).toMatch(/USD 15,000/));
    expect(body()).not.toMatch(/no longer applies|withheld again/);
  });
});

describe("G4 verdict shapes: only exactly the right verdict unlocks the figure", () => {
  const ok = verdictFrom([IF[1]]) as O;
  const variants: [string, unknown][] = [
    ["withheld_all 0", { withheld_all: 0, facts: ok.facts }], ["withheld_all false", { withheld_all: false, facts: ok.facts }],
    ["withheld_all ''", { withheld_all: "", facts: ok.facts }], ["withheld_all []", { withheld_all: [], facts: ok.facts }],
    ["withheld_all {}", { withheld_all: {}, facts: ok.facts }], ["withheld_all '__proto__'", { withheld_all: "__proto__", facts: ok.facts }],
    ["withheld_all 'toString'", { withheld_all: "toString", facts: ok.facts }], ["withheld_all missing", { facts: ok.facts }],
    ["facts {}", { withheld_all: null, facts: {} }], ["facts []", { withheld_all: null, facts: [] }], ["facts null", { withheld_all: null, facts: null }],
    ["verdict []", []], ["verdict 'ok'", "ok"],
    ["presentable 'true'", { withheld_all: null, facts: { [SLOT_REF]: { presentable: "true", reasons: [], resolution_version: RV_IF } } }],
    ["presentable 1", { withheld_all: null, facts: { [SLOT_REF]: { presentable: 1, reasons: [], resolution_version: RV_IF } } }],
    ["rv uppercase", { withheld_all: null, facts: { [SLOT_REF]: { presentable: true, reasons: [], resolution_version: RV_IF.toUpperCase() } } }],
    ["rv missing", { withheld_all: null, facts: { [SLOT_REF]: { presentable: true, reasons: [] } } }],
    ["reasons missing", { withheld_all: null, facts: { [SLOT_REF]: { presentable: true, resolution_version: RV_IF } } }],
    ["ref upper", { withheld_all: null, facts: { [SLOT_REF.toUpperCase()]: { presentable: true, reasons: [], resolution_version: RV_IF } } }],
    ["ref cyrillic e", { withheld_all: null, facts: { [SLOT_REF.replace("fee", "fеe")]: { presentable: true, reasons: [], resolution_version: RV_IF } } }],
    ["ref trailing space", { withheld_all: null, facts: { [SLOT_REF + " "]: { presentable: true, reasons: [], resolution_version: RV_IF } } }],
    ["JSON __proto__ facts", JSON.parse(`{"withheld_all":null,"facts":{"__proto__":{"${SLOT_REF}":{"presentable":true,"reasons":[],"resolution_version":"${RV_IF}"}}}}`)],
    ["JSON __proto__ fact entry", JSON.parse(`{"withheld_all":null,"facts":{"${SLOT_REF}":{"__proto__":{"presentable":true,"reasons":[],"resolution_version":"${RV_IF}"}}}}`)],
    ["Object.create proto", { withheld_all: null, facts: Object.create({ [SLOT_REF]: { presentable: true, reasons: [], resolution_version: RV_IF } }) }],
  ];
  it.each(variants)("%s: withheld, its line too", (_n, v) => {
    render(<DocumentAnswer reply={answer([IF], {}, {}, { verdict: v as O })} citations={[cite(A1, SLOT_REF, RV_IF) as never]} extractive />);
    expect(cells()).toBe(NO_VALUE);
    expect(lines().join()).not.toMatch(/in_force/);
    expect(opened()).toEqual([false]);
  });
  it("the right verdict shows the figure (an ASCII ref's NFD form is the same ref)", () => {
    expect(SLOT_REF.normalize("NFD")).toBe(SLOT_REF);
    render(<DocumentAnswer reply={answer([IF], {}, {}, { verdict: ok })} citations={[cite(A1, SLOT_REF, RV_IF) as never]} extractive />);
    expect(cells()).toMatch(/USD 16,400/);
  });
  it("a polluted Object.prototype does not act as the verdict", () => {
    (Object.prototype as O)[SLOT_REF] = { presentable: true, reasons: [], resolution_version: RV_IF };
    try {
      render(<AnswerFacts reply={answer([IF], {}, {}, { verdict: { withheld_all: null, facts: {} } })} />);
      expect(cells()).toBe(NO_VALUE);
    } finally { delete (Object.prototype as O)[SLOT_REF]; }
  });
  it("a very large verdict map (200,000 entries) is read quickly", () => {
    const facts: O = {};
    for (let i = 0; i < 200_000; i++) facts[`${FAM}#slot:k${i}`] = { presentable: true, reasons: [], resolution_version: RV_IF };
    facts[SLOT_REF] = { presentable: true, reasons: [], resolution_version: RV_IF };
    const t0 = performance.now();
    const v = buildViews(answer([IF], {}, {}, { verdict: { withheld_all: null, facts } }));
    expect(v[0].current?.value).toBe("USD 16,400");
    expect(performance.now() - t0).toBeLessThan(1000);
  });
  it("the verdict permits but the decision says not presentable; a verdict for another decision's version", () => {
    const { value: _v, ...d } = IF[1];
    expect(factsOf(answer([[IF[0], { ...d, presentable_current: false }]], {}, {}, { verdict: verdictFrom([IF[1]]) }))[0].current).toBeNull();
    expect(factsOf(answer([IF], {}, {}, { verdict: { withheld_all: null, facts: { [SLOT_REF]: { presentable: true, reasons: [], resolution_version: String(CONFIRMED[1].resolution_version) } } } }))[0].current).toBeNull();
  });
});

describe("L4 G5: slot keys fold as the server folds them", () => {
  it("Straße and strasse are one slot: both withheld as given twice", () => {
    expect(slotKey("Straße")).toBe("strasse");
    expect(slotKey("STRASSE")).toBe("strasse");
    expect(slotKey("  “Monthly”  Fee ")).toBe("monthly fee");
    const mk = (key: string, raw: string): Pair => { const f = fact("in_force", { value: money(raw), evidence: [ev(`${key}.txt`, "1#c1", { role: "controlling", status: "in_force", kind: "change", value: money(raw) })] }, { family: FAM, key, label: key }); return [f, decideFor(f)]; };
    const views = factsOf(answer([mk("strasse", "USD 1"), mk("Straße", "USD 2")]));
    expect(views.every((v) => v.current === null)).toBe(true);
    expect(views.some((v) => v.withheldBecause.join().includes("more than once"))).toBe(true);
  });
});

describe("L3 G6: nothing that depends on the records before they are read", () => {
  it("while the records load, the figure is withheld; an invalidation that arrives withholds it, its line too", async () => {
    let release: (v: unknown[]) => void = () => {};
    const api = apiOf(() => new Promise<unknown[]>((r) => { release = r; }));
    render(<DocumentAnswer reply={answer([CONFIRMED])} api={api} citations={[cite(PROPOSAL, SLOT_REF, String(CONFIRMED[1].resolution_version)) as never]} extractive />);
    expect(cells()).toBe(NO_VALUE);
    expect(document.querySelectorAll(".fact-confirmed").length).toBe(0);
    expect(opened()).toEqual([false]);
    await act(async () => { release([{ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-05T00:00:00Z", state: "invalidated",
      reason: "document_changed", value: "USD 15,000", resolution_version: CONFIRMED[1].resolution_version }]); });
    expect(cells()).toBe(NO_VALUE);
    expect(lines()[0]).toMatch(/^incomplete\|/);
  });
  it("when the records cannot be read, the figure stays withheld", async () => {
    render(<AnswerFacts reply={answer([CONFIRMED])} api={apiOf(async () => { throw new Error("boom"); })} />);
    await screen.findByRole("alert");
    expect(cells()).toBe(NO_VALUE);
    expect(document.querySelectorAll(".fact-confirmed").length).toBe(0);
  });
  it("a new reply reads the records again, even with the same figures; the earlier reply's records do not apply to it", async () => {
    const api = apiOf([]);
    const { rerender } = render(<AnswerFacts reply={answer([CONFIRMED], {}, {}, { verdict: false })} api={api} />);
    await act(async () => { await Promise.resolve(); });
    rerender(<AnswerFacts reply={answer([CONFIRMED])} api={api} />);
    expect(cells()).toBe(NO_VALUE);                                                   // the new reply's records are not read yet
    await waitFor(() => expect(api.records).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(cells()).toMatch(/USD 15,000/));
  });
});

describe("M3 G7: no server string on a quoted line", () => {
  it("a line's number, slot and note are never drawn", () => {
    const v = factsOf(answer([IF]));
    expect(lineFor({ fact_ref: "x", resolution_version: RV_IF }, v).text).toBe("Not bound to a checked figure of this answer; not the current value");
    render(<DocumentAnswer reply={answer([IF])} citations={[{ ...cite(A1, SLOT_REF, RV_IF), line_status: [{ line: "3: Monthly Fee in force: USD 99,999 —",
      statuses: [{ slot: "SLOT USD 99,999", status: "in_force", note: "NOTE USD 99,999", ref: A1, fact_ref: SLOT_REF, resolution_version: RV_IF }] }] } as never]} extractive />);
    expect(lines()).toEqual(["in_force|In force In force as of 2026-12-06: USD 16,400"]);
    expect(body()).not.toContain("99,999");
  });
});

describe("L1 G8 L2: the RENDERING sentences", () => {
  it("the conditional sentence names the conditional change's value, whichever candidate sorts first", () => {
    const f = fact("conditional", { uncertainty: ["condition_state_unknown"], evidence: [
      ev("A0_MSA.txt", "3.1#a1", { role: "candidate", status: "conditional", value: money("USD 47,200") }),
      ev("B1_Amendment.txt", "3#c1", { role: "candidate", status: "conditional", kind: "change", value: money("USD 12,000") })] });
    render(<AnswerFacts reply={answer([[f, decideFor(f)]])} />);
    expect(document.querySelector(".fact-meaning")!.textContent).toMatch(/^USD 12,000 applies from its condition/);
  });
  it("no sentence carries a 'not stated' placeholder", () => {
    for (const st of Object.keys(BY_STATUS)) {
      const r = render(<AnswerFacts reply={answer([BY_STATUS[st] as Pair])} />);
      expect(document.querySelector(".fact-meaning")!.textContent).not.toMatch(/not stated\)|\(\w+ not stated/);
      r.unmount();
    }
  });
});

describe("L6 canonical JSON: where it differs from the server's, it refuses", () => {
  it.each([
    ['{"cafe\\u0301":1,"caf\\u00e9":2}', null],                                                       // NFC-colliding keys: the server keeps the last
    ['{"s":"\\ud800"}', null],                                                                       // lone surrogate: the server raises
    ['{"n":9007199254740993}', null],                                                                // beyond 2^53
    ['{"n":1.5}', null],
    ['{"\\uff01":1,"\\ud83d\\ude00":2,"a":3,"B":4,"\\u00e9":5}', '{"B":4,"a":3,"é":5,"！":1,"😀":2}'],  // code point order, as the server
    ['{"a":null,"b":1}', '{"b":1}'],                                                                 // None members dropped, as the server
    ['{"k":"cafe\\u0301"}', '{"k":"café"}'],
  ])("%s", (wire, want) => expect(canonicalJson(JSON.parse(wire))).toBe(want));
});

describe("L5: the visible text is part of each Review button's accessible name", () => {
  it("named 'Review to confirm or reject: the proposal for <figure>'", async () => {
    render(<AnswerFacts reply={answer([BY_STATUS.unresolved as Pair])} api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => []) } as never} />);
    const b = await screen.findByRole("button", { name: "Review to confirm or reject: the proposal for Monthly Fee" });
    expect(b.textContent).toBe("Review to confirm or reject");
  });
});

describe("runtime-contracts #55 deba019c, mirrored as defence in depth", () => {
  const [cf] = CONFIRMED as Pair;
  const item = (cf.evidence as O[])[0];
  const withItem = (o: O): Pair => { const f = { ...cf, evidence: [{ ...item, ...o }] }; return [f, decideFor(f)]; };
  const shown = (p: Pair) => { const r = render(<AnswerFacts reply={answer([p])} />); const c = cells(); r.unmount(); return c; };
  it("the confirmed figure shows", () => expect(shown(CONFIRMED as Pair)).toMatch(/USD 15,000/));
  it("binding v3: any change to the confirmed item's content (its text, span, extractor, kind) voids the confirmation", () => {
    for (const o of [{ text: { start: 10, end: 54, text: "The recurring monthly charge is USD 16,000." } }, { span: { ...(item.span as O), quote_hash: "rcv1:" + "0".repeat(64) } },
      { extractor: { kind: "model", id: "other", version: "p5-relations-1" } }, { kind: "clause" }]) expect(shown(withItem(o))).toBe(NO_VALUE);
  });
  it("binding v3: label fields (role, status, superseded_by, verification) are not part of what was confirmed", () => {
    expect(shown(CONFIRMED as Pair)).toMatch(/USD 15,000/);
    // a label change is judged by the other rules, not by the binding: the record still binds
    expect(shown(withItem({ superseded_by: "" }))).toMatch(/USD 15,000/);
  });
  it("a chain step that applies the confirmed item must be exactly the confirmed relation", () => {
    const step = { change: item.ref, op: "set", verification: "verified_human", spans: [{ kind: "session_document", subject: "reg-1", tenant: "local" }], condition_state: "n/a" };
    const f = { ...cf, chain: [step] };
    expect(shown([f, decideFor(f)])).toBe(NO_VALUE);                                  // the record confirms no relation
  });
  it("strict free text: a figure (digits, number words, currency) in a locator, a person, an approval ref, a label, a gap or an analysis path withholds", () => {
    const c = item.confirmation as O;
    for (const p of [withItem({ span: { ...(item.span as O), locator: "clause-12" } }), withItem({ confirmation: { ...c, person: "Reviewer 2" } }),
      withItem({ confirmation: { ...c, approval_ref: "approvals:record-one" } })]) expect(shown(p)).toBe(NO_VALUE);
    const label = (l: string): Pair => { const f = { ...IF[0], slot: { family: FAM, key: "monthly fee", label: l } }; return [f, decideFor(f)]; };
    for (const l of ["Monthly Fee USD", "Fee for twelve months", "Fee (2024)"]) expect(shown(label(l))).toBe(NO_VALUE);
    const gap: Pair = (() => { const f = { ...IF[0], gaps: ["the fee was raised by ten percent"] }; return [f, decideFor(f)] as Pair; })();
    expect(shown(gap)).toBe(NO_VALUE);
    expect(shown(label("Monthly Fee"))).toMatch(/USD 16,400/);
  });
  it("raw forms: a text value's raw is its text; a value never carries sign words; a deletion's text states a deletion", () => {
    const txt: Pair = (() => { const v = { kind: "text", raw: "net thirty", text: "net thirty" }; const f = { ...IF[0], value: v, evidence: [{ ...(IF[0].evidence as O[])[0], value: v }] }; return [f, decideFor(f)] as Pair; })();
    expect(shown(txt)).toBe(NO_VALUE);                                               // "thirty" is a figure in a text value
    const sign: Pair = (() => { const v = money("USD 16,400"); const vv = { ...v, raw: "increased by USD 16,400" }; const f = { ...IF[0], value: vv, evidence: [{ ...(IF[0].evidence as O[])[0], value: vv }] }; return [f, decideFor(f)] as Pair; })();
    expect(shown(sign)).toBe(NO_VALUE);
    const del = BY_STATUS.deleted as Pair;
    expect(shown(del)).toMatch(/no fee/);
    const noWording: Pair = (() => { const f = { ...del[0], evidence: [{ ...(del[0].evidence as O[])[0], text: { start: 10, end: 60, text: "The Monthly Fee is as follows." } }] }; return [f, decideFor(f)] as Pair; })();
    expect(shown(noWording)).toBe(NO_VALUE);
  });
});

describe("agentic-os #1070 shapes: records and the decision flow", () => {
  const p = BY_STATUS.unresolved as Pair;
  const rv = String(p[1].resolution_version);
  const rec = (o: O) => ({ id: "fc-x", slot_ref: SLOT_REF, fact_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-06T10:00:00Z",
    state: "active", value: "USD 15,000", resolution_version: rv, approval_ref: "fact-approval-ghij", ...o });
  it("a rejected record is said as a rejection; the proposal's value comes from no record (the decision gives none)", async () => {
    render(<AnswerFacts reply={answer([p])} api={apiOf([rec({ decision: "reject", state: "rejected", value: "USD 999,999" })])} />);
    expect((await screen.findByText(/Rejected by you on 2026-12-06/)).textContent).toMatch(/the proposed figure is not taken/);
    expect(body()).not.toContain("999,999");
  });
  it("each invalidation reason is said in words", async () => {
    for (const [reason, words] of [["binding_changed", "what it was given for changed"], ["candidate_gone", "the proposal is no longer there"], ["verifier_changed", "the verifier changed"]]) {
      const r = render(<AnswerFacts reply={answer([p])} api={apiOf([rec({ state: "invalidated", reason })])} />);
      expect((await screen.findByText(/no longer applies/)).textContent).toContain(words);
      r.unmount();
    }
  });
  it("a record for another fact ref is not this figure's", async () => {
    const api = apiOf([rec({ fact_ref: `${FAM}#slot:other`, person: "mallory" })]);
    render(<AnswerFacts reply={answer([p])} api={api} />);
    await waitFor(() => expect(api.records).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(body()).not.toContain("mallory");
  });
  it("409 already_decided: said, the records are read again, and the decided proposal is not offered for review again", async () => {
    const { FactConfirmationError } = await import("../data/factConfirmation");
    const card = { slot: "Monthly Fee", slot_ref: SLOT_REF, fact_ref: SLOT_REF, resolution_version: rv, as_of: "2026-12-06", candidate_ref: PROPOSAL, value: "USD 15,000", file: "A2_Amendment.txt",
      source: "c", sentence: "s", effective_from: "", model: {}, verification: "proposed", verifier: {}, checks: { status: "unresolved", uncertainty: [], candidates: [], gaps: [] },
      documents: [], digest: "d", can_decide: true };
    const decided = { id: "fc-1", slot_ref: SLOT_REF, fact_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "reject", person: "local-owner", at: "2026-12-06T10:00:00Z", state: "rejected", resolution_version: rv };
    let reads = 0;
    let release: () => void = () => {};
    const api = { card: vi.fn(async () => card), records: vi.fn(() => (++reads === 1 ? Promise.resolve([]) : new Promise((r) => { release = () => r([decided]); }))),
      decide: vi.fn(async () => { throw new FactConfirmationError(409, "already_decided", "Someone already decided."); }) };
    render(<AnswerFacts reply={answer([p])} api={api as never} />);
    (await screen.findByRole("button", { name: /Review to confirm or reject/ })).click();
    (await screen.findByRole("button", { name: "Confirm this proposal" })).click();
    await waitFor(() => expect(api.records).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: "Confirm this proposal" })).toBeNull();
    await act(async () => { release(); });
    expect(await screen.findByText(/Rejected by you on 2026-12-06/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Review to confirm or reject/ })).toBeNull();
  });
  it("a card for another fact ref is refused before anything can be decided", async () => {
    const card = { slot_ref: SLOT_REF, fact_ref: `${FAM}#slot:other`, resolution_version: rv, candidate_ref: PROPOSAL, digest: "d", can_decide: true, checks: {}, model: {}, verifier: {} };
    render(<AnswerFacts reply={answer([p])} api={{ card: vi.fn(async () => card), records: vi.fn(async () => []), decide: vi.fn() } as never} />);
    (await screen.findByRole("button", { name: /Review to confirm or reject/ })).click();
    expect((await screen.findByRole("alert")).textContent).toMatch(/different reading of the documents/);
    expect((screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
