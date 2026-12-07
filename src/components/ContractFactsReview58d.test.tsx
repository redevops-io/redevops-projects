import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerFacts, DocumentAnswer } from "./ContractFacts";
import { FactConfirmationError, makeFactConfirmationApi } from "../data/factConfirmation";
import { readableRecords, recordTime } from "../data/contractFacts";
import { BY_STATUS, PROPOSAL, SLOT_REF, answer, RV_UNRESOLVED } from "../test/factFixtures";

// Fourth independent review of #58 (at 86b7a52b): every probe is kept here as a regression test.
afterEach(cleanup);
type O = Record<string, unknown>;
const body = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const cells = () => screen.queryAllByTestId("current-value").map((n) => n.textContent).join("|");
const NO_VALUE = "No current value is given";
const U = BY_STATUS.unresolved as [O, O];
const IF = BY_STATUS.in_force as [O, O];
const rec = (o: O) => ({ id: "fc-x", slot_ref: SLOT_REF, fact_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "reject", person: "local-owner", at: "2026-12-06T10:00:00Z",
  state: "rejected", value: "USD 15,000", resolution_version: RV_UNRESOLVED, ...o });
const apiRecs = (rs: unknown[]) => ({ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => rs) });
const goodCard = (o: O = {}) => ({ schema: "x", slot: "Monthly Fee", slot_ref: SLOT_REF, fact_ref: SLOT_REF, resolution_version: RV_UNRESOLVED, as_of: "2026-12-06", candidate_ref: PROPOSAL,
  value: "USD 15,000", file: "A2_Amendment.txt", source: "c", sentence: "s", effective_from: "", model: {}, verification: "proposed", verifier: {},
  checks: { status: "unresolved", uncertainty: [], candidates: [], gaps: [] }, documents: [], digest: "d1", can_decide: true, ...o });
const notes = () => Array.from(document.querySelectorAll(".fact .s[role=note], .fact-invalidated")).map((n) => n.textContent ?? "");
const reviewButtons = () => screen.queryAllByRole("button", { name: /Review to confirm or reject/ });
const confirmBtn = () => screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement;
async function openReview() {
  fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
  return screen.findByRole("button", { name: "Confirm this proposal" }) as Promise<HTMLButtonElement>;
}
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

describe("F1 the reply as agentic-os #1070 builds it today (resolved_context beside resolution and verdict)", () => {
  it("an older member beside the checked envelope withholds every figure (legacy_member), with no Review offered", async () => {
    const r = answer([IF]) as O;
    render(<AnswerFacts reply={{ ...r, contract_facts: { facts: [] }, resolved_context: (r.resolution as O).context }} />);
    expect(cells()).toBe(NO_VALUE);
    expect(body()).toMatch(/older form/);
    cleanup();
    const u = answer([U]) as O;
    render(<AnswerFacts reply={{ ...u, resolved_context: (u.resolution as O).context }} api={apiRecs([]) as never} />);
    await settle();
    expect(reviewButtons()).toHaveLength(0);
    expect(cells()).toBe(NO_VALUE);
  });
  it("resolved_context: null is still the older member: withheld", () => {
    render(<AnswerFacts reply={{ ...(answer([IF]) as O), resolved_context: null }} />);
    expect(cells()).toBe(NO_VALUE);
    expect(body()).toMatch(/older form/);
  });
  it("the same reply without the older member shows its figure", () => {
    render(<AnswerFacts reply={answer([IF])} />);
    expect(cells()).not.toBe(NO_VALUE);
  });
  // agentic-os's golden replies (resolved_context gone) are read in ReplyShapes.test.tsx
});

describe("F2 a record is drawn only when every part of it is plain and consistent", () => {
  const dropped: [string, O][] = [
    ["a person that is a figure", { person: "USD 99,000" }],
    ["a person in number words", { person: "ninety-nine thousand dollars" }],
    ["an empty person", { person: "" }],
    ["a time that is not a UTC timestamp", { at: "9900000000Z" }],
    ["a time later than now", { at: "2999-01-01T00:00:00Z" }],
    ["an impossible date", { at: "2026-02-30T10:00:00Z" }],
    ["a time with an offset", { at: "2026-12-06T10:00:00+01:00" }],
    ["rejected with a confirm decision", { state: "rejected", decision: "confirm" }],
    ["active with a reject decision", { state: "active", decision: "reject" }],
    ["active with no decision", { state: "active", decision: undefined }],
    ["a value that is an object", { value: { raw: "USD 1" } }],
    ["an unknown state", { state: "pending" }],
    ["a reason that is a figure", { state: "invalidated", reason: "USD 5" }],
  ];
  for (const [name, o] of dropped) {
    it(`dropped: ${name}`, async () => {
      const api = apiRecs([rec(o)]);
      render(<AnswerFacts reply={answer([U])} api={api as never} />);
      await waitFor(() => expect(api.records).toHaveBeenCalled());
      await settle();
      expect(notes()).toEqual([]);
      expect(body()).not.toMatch(/99,000|ninety|USD 1\b|USD 5/);
      expect(reviewButtons()).toHaveLength(1);                     // a dropped record decides nothing: the proposal stays reviewable
    });
  }
  it("a record with value: null is drawn with its person and no value", async () => {
    render(<AnswerFacts reply={answer([U])} api={apiRecs([rec({ value: null })]) as never} />);
    await waitFor(() => expect(notes()).toHaveLength(1));
    expect(notes()[0]).toMatch(/^Rejected by you on 2026-12-06: the proposed figure is not taken/);
  });
  it("an invalidated record's value is never drawn where the decision gives the candidate none", async () => {
    render(<AnswerFacts reply={answer([U])} api={apiRecs([rec({ state: "invalidated", reason: "document_changed", value: "USD 77,777" })]) as never} />);
    await waitFor(() => expect(notes()).toHaveLength(1));
    expect(notes()[0]).toMatch(/rejection of the proposed figure .* no longer applies: a document of this contract changed/);
    expect(body()).not.toMatch(/77,777/);
    expect(reviewButtons()).toHaveLength(1);                       // an invalidated decision no longer holds: the proposal can be reviewed again
  });
  it("a record without fact_ref (as it arrives over the wire) is bound by its slot ref", async () => {
    const r: O = rec({});
    delete r.fact_ref;
    render(<AnswerFacts reply={answer([U])} api={apiRecs([r]) as never} />);
    await waitFor(() => expect(notes()).toHaveLength(1));
  });
  it("recordTime and readableRecords, directly", () => {
    const now = Date.parse("2026-12-07T00:00:00Z");
    expect(recordTime("2026-12-06T10:00:00Z", now)).toBe(true);
    expect(recordTime("2026-12-06T10:00:00.123Z", now)).toBe(true);
    expect(recordTime("2026-12-07T00:00:01Z", now)).toBe(false);
    expect(recordTime("2026-13-01T00:00:00Z", now)).toBe(false);
    expect(recordTime(1765015200, now)).toBe(false);
    expect(readableRecords([rec({}), rec({}), rec({ id: undefined }), rec({ id: undefined })], now)).toHaveLength(2);
  });
});

describe("F3 the card must be of exactly this figure's reading before anything is decided", () => {
  it("a card of another resolution version: buttons disabled, said, never adopted", async () => {
    const decide = vi.fn(async () => rec({}));
    render(<AnswerFacts reply={answer([U])} api={{ ...apiRecs([]), card: vi.fn(async () => goodCard({ resolution_version: "f".repeat(64) })), decide } as never} />);
    const btn = await openReview();
    expect(btn.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toMatch(/different reading of the documents/);
    fireEvent.click(btn);
    fireEvent.click(screen.getByRole("button", { name: "Reject this proposal" }));
    await settle();
    expect(decide).not.toHaveBeenCalled();
  });
  it("a card without fact_ref or resolution_version: disabled", async () => {
    for (const o of [{ fact_ref: undefined }, { resolution_version: undefined }, { fact_ref: `${SLOT_REF}x` }]) {
      const decide = vi.fn();
      render(<AnswerFacts reply={answer([U])} api={{ ...apiRecs([]), card: vi.fn(async () => goodCard(o)), decide } as never} />);
      const btn = await openReview();
      expect(btn.disabled).toBe(true);
      expect(screen.getByRole("alert").textContent).toMatch(/different reading/);
      fireEvent.click(btn);
      expect(decide).not.toHaveBeenCalled();
      cleanup();
    }
  });
  it("can_decide that is not exactly true: no buttons", async () => {
    render(<AnswerFacts reply={answer([U])} api={{ ...apiRecs([]), card: vi.fn(async () => goodCard({ can_decide: "true" })), decide: vi.fn() } as never} />);
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    await screen.findByTestId("review-sentence");
    expect(screen.queryAllByRole("button", { name: /this proposal/ })).toHaveLength(0);
  });
});

describe("F4 stale and already decided", () => {
  it("stale, then the reload fails: the old card goes", async () => {
    let n = 0;
    const card = vi.fn(async () => { if (++n > 1) throw new Error("offline"); return goodCard(); });
    const decide = vi.fn(async () => { throw new FactConfirmationError(409, "stale", "x"); });
    render(<AnswerFacts reply={answer([U])} api={{ ...apiRecs([]), card, decide } as never} />);
    fireEvent.click(await openReview());
    await waitFor(() => expect(card).toHaveBeenCalledTimes(2));
    await settle();
    expect(screen.getByRole("alert").textContent).toMatch(/could not be loaded/);
    expect(screen.queryByTestId("review-sentence")).toBeNull();
    expect(screen.queryAllByRole("button", { name: /this proposal/ })).toHaveLength(0);
  });
  it("stale, then the reload gives another version: nothing can be decided; the figure's version is the only one ever sent", async () => {
    let n = 0;
    const card = vi.fn(async () => (++n === 1 ? goodCard() : goodCard({ digest: "d2", resolution_version: "e".repeat(64), value: "USD 20,000" })));
    const decide = vi.fn(async () => { throw new FactConfirmationError(409, "stale", "x"); });
    render(<AnswerFacts reply={answer([U])} api={{ ...apiRecs([]), card, decide } as never} />);
    fireEvent.click(await openReview());
    await waitFor(() => expect(card).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/different reading/));
    expect(confirmBtn().disabled).toBe(true);
    fireEvent.click(confirmBtn());
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[])[4]).toBe(RV_UNRESOLVED);
  });
  it("already decided: the records are read again", async () => {
    const api = { ...apiRecs([]), card: vi.fn(async () => goodCard()), decide: vi.fn(async () => { throw new FactConfirmationError(409, "already_decided", "x"); }) };
    render(<AnswerFacts reply={answer([U])} api={api as never} />);
    fireEvent.click(await openReview());
    await waitFor(() => expect(api.records).toHaveBeenCalledTimes(2));
  });
});

describe("F5 one decision at a time; a replayed record once", () => {
  it("Confirm, Confirm, Reject in one act: one POST", async () => {
    let resolve: (v: unknown) => void = () => {};
    const decide = vi.fn(() => new Promise((r) => { resolve = r; }));
    render(<AnswerFacts reply={answer([U])} api={{ ...apiRecs([]), card: vi.fn(async () => goodCard()), decide } as never} />);
    const btn = await openReview();
    const rej = screen.getByRole("button", { name: "Reject this proposal" });
    act(() => { btn.click(); btn.click(); rej.click(); });
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[])[2]).toBe("confirm");
    await act(async () => { resolve(rec({ decision: "confirm", state: "active" })); });
  });
  it("the record read and the same record returned by the decision are drawn once", async () => {
    const api = { ...apiRecs([]), card: vi.fn(async () => goodCard()), decide: vi.fn(async () => rec({})) };
    render(<AnswerFacts reply={answer([U])} api={api as never} records={[rec({})] as never} />);
    // a decided candidate offers no Review; draw the decision through a figure without the record first
    expect(reviewButtons()).toHaveLength(0);
    cleanup();
    render(<AnswerFacts reply={answer([U])} api={api as never} />);
    fireEvent.click(await openReview());
    await screen.findByTestId("decision-result");
    expect(notes()).toHaveLength(1);
    expect(reviewButtons()).toHaveLength(0);
  });
  it("records replayed with the same id are drawn once", async () => {
    render(<AnswerFacts reply={answer([U])} api={apiRecs([rec({}), rec({ at: "2026-12-06T11:00:00Z" })]) as never} />);
    await waitFor(() => expect(notes()).toHaveLength(1));
  });
});

describe("F6 races", () => {
  it("a new reply of the same reading while Review is open: the decision still carries the figure's version", async () => {
    const decide = vi.fn(async () => rec({}));
    const api = { ...apiRecs([]), card: vi.fn(async () => goodCard()), decide };
    const { rerender } = render(<AnswerFacts reply={answer([U])} api={api as never} records={[]} />);
    await openReview();
    rerender(<AnswerFacts reply={answer([U])} api={api as never} records={[]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect((decide.mock.calls[0] as unknown[])[4]).toBe(RV_UNRESOLVED);
  });
  it("a new reply of another reading closes the open Review", async () => {
    const api = { ...apiRecs([]), card: vi.fn(async () => goodCard()), decide: vi.fn() };
    const { rerender } = render(<AnswerFacts reply={answer([U])} api={api as never} records={[]} />);
    await openReview();
    rerender(<AnswerFacts reply={answer([IF])} api={api as never} records={[]} />);
    expect(screen.queryByTestId("review-sentence")).toBeNull();
  });
  it("no Review while the records are read; after a decision the result is said", async () => {
    let release: (v: unknown[]) => void = () => {};
    const api = { card: vi.fn(async () => goodCard()), decide: vi.fn(async () => rec({})), records: vi.fn(() => new Promise<unknown[]>((r) => { release = r; })) };
    render(<AnswerFacts reply={answer([U])} api={api as never} />);
    await settle();
    expect(screen.queryAllByRole("button", { name: /Review/ })).toHaveLength(0);
    await act(async () => { release([]); });
    fireEvent.click(await openReview());
    expect((await screen.findByTestId("decision-result")).textContent).toMatch(/rejection is recorded/);
    expect(notes()[0]).toMatch(/^Rejected by you/);
  });
});

describe("F7 export", () => {
  it("the client has no export call: nothing would draw the server's sentences", () => {
    expect(Object.keys(makeFactConfirmationApi("/", "main", vi.fn() as never)).sort()).toEqual(["card", "decide", "records"]);
  });
});

describe("F8 DocumentAnswer with no citations", () => {
  it("draws the same figures as AnswerFacts", () => {
    render(<AnswerFacts reply={answer([IF])} />);
    const a = cells();
    cleanup();
    render(<DocumentAnswer reply={answer([IF])} />);
    expect(cells()).toBe(a);
    expect(a).not.toBe(NO_VALUE);
  });
});

describe("records name the version they were decided at (agentic-os #1070 f790e367)", () => {
  it("bound to the current version; an earlier decided-at version is said as history", async () => {
    const earlier = "a".repeat(64);
    render(<AnswerFacts reply={answer([U])} api={apiRecs([rec({ decided_at_resolution_version: earlier })]) as never} />);
    expect((await screen.findByTestId("decided-at")).textContent).toBe("Decided at an earlier reading of the documents (version aaaaaaaaaaaa); bound to this reading now.");
    expect(notes().some((n) => /^Rejected by you/.test(n))).toBe(true);
  });
  it("decided at this very version: no history line", async () => {
    render(<AnswerFacts reply={answer([U])} api={apiRecs([rec({ decided_at_resolution_version: RV_UNRESOLVED })]) as never} />);
    await waitFor(() => expect(notes().length).toBeGreaterThan(0));
    expect(screen.queryByTestId("decided-at")).toBeNull();
  });
  it("a decided-at version that is not a version: the record is dropped", async () => {
    const api = apiRecs([rec({ decided_at_resolution_version: "USD 15,000" })]);
    render(<AnswerFacts reply={answer([U])} api={api as never} />);
    await waitFor(() => expect(api.records).toHaveBeenCalled());
    await settle();
    expect(notes()).toEqual([]);
  });
  it("a record bound to its decided-at version but not the current one is not drawn", async () => {
    const api = apiRecs([rec({ resolution_version: "b".repeat(64), decided_at_resolution_version: RV_UNRESOLVED })]);
    render(<AnswerFacts reply={answer([U])} api={api as never} />);
    await waitFor(() => expect(api.records).toHaveBeenCalled());
    await settle();
    expect(notes()).toEqual([]);
  });
});
