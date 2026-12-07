import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractFacts } from "./ContractFacts";
import { Citations } from "./SidekickExtras";
import { Sidekick } from "./Sidekick";
import { PendingProvider } from "../hooks/usePending";
import { factsOf } from "../data/contractFacts";
import { FactConfirmationError, makeFactConfirmationApi, type CandidateCard, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import { BY_STATUS, CONFIRMED, FAM, PROPOSAL, RV, SLOT_REF, answer, candidate, cite, decision, ev, fact, money, REF } from "../test/factFixtures";

// Regression tests for the independent review of #58. P1-P18 are the reviewer's probes (review58/probes), re-expressed against the
// authoritative decision (owner directive 2026-12-06): the screen shows a value only when a well-formed decision of the supported
// contract version permits it, and its own checks are a second line of defence that can only withhold.
afterEach(cleanup);

type Pair = [unknown, unknown];
const IF = BY_STATUS.in_force;
const NO_VALUE = "No current value is given";
const VALUE = "USD 16,400 (from A1_Amendment.txt)";
const shown = (reply: unknown) => {
  const fs = factsOf(reply);
  if (!fs.length) return "DROPPED";
  render(<ContractFacts facts={fs} api={null} />);
  const t = screen.getAllByTestId("current-value").map((n) => n.textContent).join("|");
  cleanup();
  return t;
};
const one = (pair: Pair) => shown(answer([pair]));
const withDecision = (over: Record<string, unknown>): Pair => [IF[0], { ...IF[1], ...over }];
const withFact = (over: Record<string, unknown>): Pair => [{ ...IF[0], ...over }, IF[1]];

describe("H1: the value comes only from a decision that permits it (probes P1-P9)", () => {
  it("the fixture shows its value", () => expect(one(IF)).toBe(VALUE));
  it("P1 no decision (a v0.3.19-shaped answer, or an envelope without one for the fact): withheld, no fallback", () => {
    expect(shown({ resolved_context: { facts: [IF[0]] } })).toBe(NO_VALUE);
    expect(shown(answer([[IF[0], undefined]]))).toBe(NO_VALUE);
  });
  it("P2/P3 presentable on the wire but analysis_complete false (or reasons listed): refused as contradictory", () => {
    expect(one(withDecision({ analysis_complete: false }))).toBe(NO_VALUE);
    expect(one(withDecision({ reasons: ["truncated"] }))).toBe(NO_VALUE);
    render(<ContractFacts facts={factsOf(answer([withDecision({ analysis_complete: false })]))} api={null} />);
    expect(screen.getByText(/its decision contradicts itself/)).toBeTruthy();
  });
  it("a wire flag that is false when it should be true, and a value present when none may be: refused", () => {
    expect(one(withDecision({ presentable_current: false }))).toBe(NO_VALUE);
    expect(one([BY_STATUS.unresolved[0], { ...BY_STATUS.unresolved[1], value: money("USD 15,000") }])).toBe(NO_VALUE);
    const { value: _v, ...noValue } = IF[1];
    expect(one([IF[0], noValue])).toBe(NO_VALUE);
  });
  it("P4/P5 reasons (or any list) not a list: malformed, withheld, no crash", () => {
    for (const k of ["reasons", "citations", "candidates", "history", "confirmations"]) for (const v of ["truncated", 3, null, { a: 1 }])
      expect(one(withDecision({ [k]: v }))).toBe(NO_VALUE);
  });
  it("P6 an unparsable context analysis withholds everything; a malformed fact analysis does not promote", () => {
    expect(shown(answer([IF], {}, { context: { facts: [IF[0]], analysis: "partial" } }))).toBe(NO_VALUE);
    for (const a of [[], "partial", null]) expect(one(withFact({ analysis: a }))).toBe(VALUE);    // the decision, not the evidence, decides
  });
  it("P7/P8 a decision whose reasons carry an uncertainty or partial coverage is never presentable", () => {
    expect(one(withDecision({ reasons: ["proposed_only"] }))).toBe(NO_VALUE);
    expect(one(withDecision({ reasons: ["partial_coverage"] }))).toBe(NO_VALUE);
  });
  it("P9 a presentable decision with no reasons is shown", () => expect(one(IF)).toBe(VALUE));
  it("P12 a presentable decision citing a model's proposal that no person confirmed: refused", () => {
    const f = { ...IF[0], evidence: [ev("A1_Amendment.txt", "1#c1", { role: "controlling", status: "in_force", extractor: { kind: "model", id: "q", version: "1" }, verification: "proposed" })] };
    expect(one([f, IF[1]])).toBe(NO_VALUE);
  });
  it("an unsupported or missing contract version withholds everything, with no fallback", () => {
    expect(shown(answer([IF], {}, { contract_version: "aos.resolution-contract/2" }))).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, { contract_version: undefined }))).toBe(NO_VALUE);
    expect(one(withDecision({ contract_version: "aos.resolution-contract/0" }))).toBe(NO_VALUE);
    expect(one(withDecision({ schema: "aos.fact-decision/v2" }))).toBe(NO_VALUE);
    render(<ContractFacts facts={factsOf(answer([IF], {}, { contract_version: "x" }))} api={null} />);
    expect(screen.getByText(/version of the contract this app cannot read/)).toBeTruthy();
  });
  it("a malformed envelope withholds everything", () => {
    expect(shown(answer([IF], {}, { schema: "aos.resolution-response/v0" }))).toBe(NO_VALUE);
    expect(shown(answer([IF], {}, { decisions: "x" }))).toBe(NO_VALUE);
    expect(shown({ resolution: "x", resolved_context: { facts: [IF[0]] } })).toBe(NO_VALUE);
    expect(factsOf({ resolution: null }).length).toBe(1);
  });
  it("a resolution_version that is not a sha256 hex: malformed", () => expect(one(withDecision({ resolution_version: "v1" }))).toBe(NO_VALUE));
  it("confirmations that are not exactly the applied ones: refused", () => {
    const [f, d] = CONFIRMED;
    expect(one(CONFIRMED)).toMatch(/USD 15,000/);
    expect(one([f, { ...d, confirmations: [] }])).toBe(NO_VALUE);
    expect(one([f, { ...d, inputs: { ...(d.inputs as object), confirmations: ["c".repeat(64)] } }])).toBe(NO_VALUE);
  });
});

describe("M1/L1/M4: nothing on the wire crashes the answer (probes P10, P11, P13, P17, P18)", () => {
  it("P10 L1 an unknown status is a 'could not be read' card", () => {
    for (const status of ["IN_FORCE", "in_force_pending"]) {
      expect(one(withDecision({ status }))).toBe(NO_VALUE);
      render(<ContractFacts facts={factsOf(answer([withDecision({ status })]))} api={null} />);
      expect(screen.getByText("Could not be read")).toBeTruthy();
      cleanup();
    }
  });
  it("P11 M4 one slot given twice (two decisions, or two facts): that slot is withheld, others are not, keys are unique", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const LATE = `${FAM}#slot:late fee`;
    const late: Pair = [fact("in_force", {}, { family: FAM, key: "late fee", label: "Late Fee" }), decision("in_force", { citations: [cite(REF("A1_Amendment.txt", "9#c1"), "in_force", LATE)] }, LATE)];
    const reply = answer([IF, late]);
    (reply.resolution.decisions as unknown[]).push({ ...IF[1], value: money("USD 1") });
    render(<ContractFacts facts={factsOf(reply)} api={null} />);
    const cells = screen.getAllByTestId("current-value").map((n) => n.textContent);
    expect(cells.filter((c) => c === NO_VALUE)).toHaveLength(2);
    expect(cells.filter((c) => /USD 16,400/.test(c ?? ""))).toHaveLength(1);
    expect(screen.getAllByText(/more than once/).length).toBeGreaterThanOrEqual(1);
    expect(err.mock.calls.some((c) => String(c[0]).includes("same key"))).toBe(false);
    cleanup();
    const twoFacts = answer([IF]);
    (twoFacts.resolution.context.facts as unknown[]).push(IF[0]);
    expect(shown(twoFacts)).not.toMatch(/USD/);
    err.mockRestore();
  });
  it("P13 a label that is not text: no crash, no value from it", () => {
    expect(() => one([{ ...IF[0], slot: { family: FAM, key: "monthly fee", label: 5 } }, IF[1]])).not.toThrow();
  });
  it("malformed records anywhere never crash", () => {
    for (const d of [null, 3, "fact", [], { fact_ref: 5 }]) expect(() => shown(answer([[IF[0], d]]))).not.toThrow();
    for (const f of [null, 3, "fact", [], { slot: "x" }]) expect(() => shown(answer([[f, IF[1]]]))).not.toThrow();
    expect(factsOf({ resolution: { schema: "aos.resolution-response/v1", contract_version: "aos.resolution-contract/1", context: { facts: "x" }, decisions: [] } })).toEqual([]);
  });
  it("P17 text from the wire is text, never markup", () => {
    const x = "<img src=x onerror=alert(1)>";
    const { container } = render(<ContractFacts facts={factsOf(answer([[{ ...BY_STATUS.unresolved[0], slot: { family: FAM, key: "monthly fee", label: x } }, BY_STATUS.unresolved[1]]]))} api={null} />);
    expect(container.querySelectorAll("img").length).toBe(0);
    expect(container.textContent).toContain(x);
  });
  it("P18 a malformed reply in the Sidekick panel: the panel stays, the figure is withheld", async () => {
    const client = { askSidekick: vi.fn(async () => answer([withDecision({ reasons: "truncated" })])), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}} seed={{ text: "fee?", send: true, nonce: 1 }} /></PendingProvider>);
    await screen.findByText("From your documents.");
    expect(screen.getByTestId("current-value").textContent).toBe(NO_VALUE);
    expect(screen.getByPlaceholderText(/Tell Sidekick/)).toBeTruthy();
  });
  it("M1 a figure whose drawing throws becomes its own 'could not be read' card; the others stay", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const [good] = factsOf(answer([IF]));
    const bad = { ...good, key: "bad", label: "Late Fee", candidates: null } as never;
    render(<ContractFacts facts={[good, bad]} api={null} />);
    expect(screen.getAllByTestId("fact")).toHaveLength(2);
    expect(screen.getByText(/Late Fee/).closest("section")!.textContent).toMatch(/Could not be read/);
    expect(screen.getAllByTestId("current-value")[0].textContent).toBe(VALUE);
    err.mockRestore();
  });
  it("M1 the Sidekick panel survives a reply that breaks its drawing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = { askSidekick: vi.fn(async () => ({ text: "x", citations: [{ n: 1, locator: { bad: true }, passage: { bad: true } }] })), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}} seed={{ text: "q", send: true, nonce: 1 }} /></PendingProvider>);
    await waitFor(() => expect(client.askSidekick).toHaveBeenCalled());
    expect(screen.getByRole("complementary", { name: "Sidekick" })).toBeTruthy();
    err.mockRestore();
  });
});

describe("runtime-contracts #55 rules mirrored as second-line checks", () => {
  it("a history entry not labelled not_currently_applicable refuses the decision", () => {
    const d = IF[1] as { history: Record<string, unknown>[] };
    expect(one([IF[0], { ...IF[1], history: d.history.map((h) => ({ ...h, label: "in_force" })) }])).toBe(NO_VALUE);
  });
  it("a citation whose label is not its evidence item's status refuses the decision", () => {
    const d = IF[1] as { citations: Record<string, unknown>[] };
    expect(one([IF[0], { ...IF[1], citations: d.citations.map((c) => ({ ...c, label: "superseded" })) }])).toBe(NO_VALUE);
    expect(one([IF[0], { ...IF[1], citations: d.citations.map((c) => ({ ...c, label: "current!" })) }])).toBe(NO_VALUE);
  });
  it("an entry bound to another fact or version (a confirmation, a citation) is unbound and does not withhold the figure", () => {
    const d = IF[1] as { citations: Record<string, unknown>[] };
    const stray = { fact_ref: `${FAM}#slot:other`, resolution_version: RV, kind: "confirmation", ref: "c".repeat(64), label: "confirmation" };
    const strayCite = { ...d.citations[0], resolution_version: "2".repeat(64) };
    expect(one([IF[0], { ...IF[1], confirmations: [stray], citations: [...d.citations, strayCite] }])).toBe(VALUE);
    render(<ContractFacts facts={factsOf(answer([[IF[0], { ...IF[1], confirmations: [stray] }]]))} api={null} />);
    expect(screen.getByRole("list", { name: "Entries not bound to this figure" }).textContent).toMatch(/Unbound confirmation/);
  });
});

describe("binding: every entry belongs to its decision", () => {
  it("a candidate or history entry naming another fact or version is shown as unbound, never as current", () => {
    const [f, d] = BY_STATUS.conditional;
    const other = { ...d, candidates: [candidate(PROPOSAL, money("USD 99"), SLOT_REF, "2".repeat(64)), candidate(PROPOSAL, money("USD 98"), `${FAM}#slot:other`)] };
    render(<ContractFacts facts={factsOf(answer([[f, other]]))} api={null} />);
    expect(screen.queryAllByTestId("fact-candidate")).toHaveLength(0);
    expect(screen.getByRole("list", { name: "Entries not bound to this figure" }).textContent).toMatch(/Unbound.*not the current value/);
    expect(screen.getByTestId("current-value").textContent).toBe(NO_VALUE);
  });
});

describe("M2/M3: confirmation records belong to what they confirmed (probes P14, P15)", () => {
  const rec = (o: Record<string, unknown>) => ({ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-05T00:00:00Z", state: "active", value: "USD 15,000", ...o });
  const withRecords = (rs: unknown[]) => ({ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => rs) }) as unknown as FactConfirmationApi;
  it("P14 M2 a confirmation of another item is never shown beside a rule-derived current value", async () => {
    const api = withRecords([rec({ person: "mallory" })]);
    render(<ContractFacts facts={factsOf(answer([IF]))} api={api} />);
    await waitFor(() => expect(api.records).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("current-value").textContent).toBe(VALUE);
    expect(screen.queryByText(/mallory/)).toBeNull();
  });
  it("P15 M3 an invalidated confirmation the value rests on clears the current cell and withholds the figure", async () => {
    render(<ContractFacts facts={factsOf(answer([CONFIRMED]))} api={withRecords([rec({ state: "invalidated", reason: "document_changed" })])} />);
    await screen.findByText(/no longer applies: a document of this contract changed/);
    expect(screen.getByTestId("current-value").textContent).toBe(NO_VALUE);
    expect(screen.getByTestId("fact").querySelector(".fact-badge")!.textContent).toContain("Withheld");
    expect(screen.queryByText(/^Confirmed by you/)).toBeNull();
  });
});

describe("H2: quoted lines come from the decision their fact ref and version point to (probe P16), in the full answer", () => {
  const A1 = REF("A1_Amendment.txt", "1#c1");
  const line = (status: string, factRef = SLOT_REF, rv = RV, ref = A1) => ({ n: 1, source: "c", source_id: "s", locator: "A1_Amendment.txt:1", passage: "Monthly fee is USD 16,400.",
    added_by_app: true, line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status, note: "Monthly Fee: in force as of 2026-12-06: USD 16,400", ref, fact_ref: factRef, resolution_version: rv }] }] });
  const lines = () => screen.getByRole("list", { name: "Status of the quoted lines" }).textContent ?? "";
  const opened = () => document.querySelector(".sk-cites details")!.hasAttribute("open");
  it("P16 a withheld figure's line is withheld, not in force, and its passage is not opened by itself", () => {
    const { value: _v, ...d } = IF[1];
    const fs = factsOf(answer([[IF[0], { ...d, analysis_complete: false, presentable_current: false, reasons: ["model_not_used"] }]]));
    render(<><ContractFacts facts={fs} api={null} /><Citations citations={[line("in_force") as never]} facts={fs} extractive /></>);
    expect(lines()).toMatch(/Withheld/);
    expect(lines()).not.toMatch(/In force|USD 16,400/);
    expect(opened()).toBe(false);
  });
  it("a line of a figure shown in force stays in force and open", () => {
    render(<Citations citations={[line("in_force") as never]} facts={factsOf(answer([IF]))} extractive />);
    expect(lines()).toMatch(/In force.*USD 16,400/);
    expect(opened()).toBe(true);
  });
  it("a line bound to another version, another fact, or nothing is unbound, never in force", () => {
    const fs = factsOf(answer([IF]));
    for (const l of [line("in_force", SLOT_REF, "2".repeat(64)), line("in_force", `${FAM}#slot:other`), line("in_force", "", "")]) {
      render(<Citations citations={[l as never]} facts={fs} extractive />);
      expect(lines()).toMatch(/Unbound/);
      expect(lines()).not.toMatch(/In force/);
      expect(opened()).toBe(false);
      cleanup();
    }
  });
  it("a line's label comes from the decision's entry, never from the line itself: history, uncited refs, a label the line claims", () => {
    const fs = factsOf(answer([IF]));
    render(<Citations citations={[line("in_force", SLOT_REF, RV, REF("B0_MSA.txt", "3.1#a1")) as never]} facts={fs} extractive />);
    expect(lines()).toMatch(/Not currently applicable/);
    expect(lines()).not.toMatch(/In force/);
    cleanup();
    render(<Citations citations={[line("in_force", SLOT_REF, RV, REF("Z.txt", "1")) as never]} facts={fs} extractive />);
    expect(lines()).toMatch(/Unbound/);
    cleanup();
    render(<Citations citations={[line("superseded") as never]} facts={fs} extractive />);           // the line says superseded, the decision cites it in force
    expect(lines()).toMatch(/In force.*as the checked decision says/);
  });
  it("the full Sidekick answer: card and citations agree that a figure without a decision is withheld", async () => {
    const reply = answer([[IF[0], undefined]], { citations: [line("in_force")] });
    const client = { askSidekick: vi.fn(async () => reply), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}} seed={{ text: "fee?", send: true, nonce: 1 }} /></PendingProvider>);
    await screen.findByRole("group", { name: "Contract figures in this answer" });
    expect(screen.getByTestId("current-value").textContent).toBe(NO_VALUE);
    expect(lines()).not.toMatch(/In force/);
    expect(opened()).toBe(false);
  });
});

const CARD: CandidateCard = {
  slot: "Monthly Fee", slot_ref: SLOT_REF, as_of: "2026-12-06", candidate_ref: PROPOSAL, value: "USD 15,000", file: "A2_Amendment.txt", source: "contracts",
  sentence: "The recurring monthly charge is USD 15,000.", effective_from: "", model: { id: "qwen-local", version: "p5-relations-1" }, verification: "proposed",
  verifier: { name: "verifier" }, checks: { status: "unresolved", uncertainty: [], candidates: [], gaps: [] }, documents: [], digest: "c".repeat(64), can_decide: true };

describe("L2-L5", () => {
  it("L2 a figure withheld only for a waiting confirmation keeps its queued proposal confirmable, never as the current value", () => {
    const [f, d] = BY_STATUS.unresolved;
    const api = { card: vi.fn(async () => CARD), decide: vi.fn(), records: vi.fn(async () => []) } as unknown as FactConfirmationApi;
    render(<ContractFacts facts={factsOf(answer([[f, { ...d, status: "incomplete" }]]))} api={api} />);
    expect(screen.getByTestId("current-value").textContent).toBe(NO_VALUE);
    expect(screen.getByTestId("fact-candidate").textContent).toMatch(/Model's proposal, not confirmed.*USD 15,000/);
    expect(screen.getByRole("button", { name: "Review to confirm or reject" })).toBeTruthy();
  });
  it("L2 a figure withheld for another reason too shows no candidate", () => {
    const [f, d] = BY_STATUS.unresolved;
    render(<ContractFacts facts={factsOf(answer([[f, { ...d, status: "incomplete", reasons: ["timeout", "unconfirmed"] }]]))} api={null} />);
    expect(screen.queryAllByTestId("fact-candidate")).toHaveLength(0);
  });
  it("L3 when the card changed and the latest cannot be loaded, nothing can be decided", async () => {
    let calls = 0;
    const api = { card: vi.fn(async () => { calls++; if (calls > 1) throw new FactConfirmationError(0, "unreachable", "Can't reach the app."); return CARD; }),
      decide: vi.fn(async () => { throw new FactConfirmationError(409, "stale", "changed"); }), records: vi.fn(async () => []) } as unknown as FactConfirmationApi;
    render(<ContractFacts facts={factsOf(answer([BY_STATUS.unresolved]))} api={api} />);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
    expect((screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject this proposal" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("L3 a decision that never answers ends with words", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
    const p = makeFactConfirmationApi("/", "main", fetcher as never).decide(SLOT_REF, PROPOSAL, "confirm", "c".repeat(64), RV).catch((e) => e);
    await vi.advanceTimersByTimeAsync(31_000);
    const err = await p;
    vi.useRealTimers();
    expect(err.code).toBe("timeout");
  });
  it("L4 after a decision, focus moves to the result, which is said politely", async () => {
    const api = { card: vi.fn(async () => CARD), records: vi.fn(async () => []),
      decide: vi.fn(async () => ({ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm", person: "local-owner", at: "2026-12-06T11:00:00Z", state: "active" })) } as unknown as FactConfirmationApi;
    render(<ContractFacts facts={factsOf(answer([BY_STATUS.unresolved]))} api={api} />);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    const result = screen.getByTestId("decision-result");
    await waitFor(() => expect(result.textContent).toBe("Your confirmation is recorded."));
    expect(result.getAttribute("role")).toBe("status");
    await waitFor(() => expect(document.activeElement).toBe(result));
  });
});
