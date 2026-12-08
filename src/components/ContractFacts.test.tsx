import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidekick } from "./Sidekick";
import { PendingProvider } from "../hooks/usePending";
import { BADGE, RENDERING, STATUSES, factsOf } from "../data/contractFacts";
import { FactConfirmationError, makeFactConfirmationApi, type CandidateCard, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import { BY_STATUS, CONFIRMED, PROPOSAL, REF, RV_IF, RV_UNRESOLVED, SLOT_REF, answer, fact } from "../test/factFixtures";
import { NO_VALUE, current, drawAnswer, lineTexts } from "../test/answerHelpers";
import { expectNoViolations } from "../test/axe";
import golden from "../data/rendering.json";

// Every contract figure shows its status in words (never colour alone). The current-value cell is filled only from a server decision that
// permits it and checks out against its fact; a candidate, the history of a figure or a model's proposal is drawn below it, labelled.
afterEach(cleanup);
type Pair = [unknown, unknown];
const one = (p: Pair, opts: Parameters<typeof drawAnswer>[1] = {}) => drawAnswer(answer([p]), opts);

const CARD: CandidateCard = {
  slot: "Monthly Fee", slot_ref: SLOT_REF, as_of: "2026-12-06", candidate_ref: PROPOSAL, value: "USD 15,000", file: "A2_Amendment.txt", source: "contracts",
  sentence: "The recurring monthly charge is USD 15,000.", effective_from: "", model: { kind: "model", id: "qwen-local", version: "p5-relations-1" },
  verification: "proposed", verifier: { name: "Context Runtime deterministic verifier", version: "" },
  checks: { status: "unresolved", uncertainty: ["proposed_only"], candidates: [], gaps: [], completeness: { complete: true } },
  documents: ["a".repeat(64)], digest: "c".repeat(64), can_decide: true, fact_ref: SLOT_REF, resolution_version: RV_UNRESOLVED,
};
function api(over: Partial<FactConfirmationApi> = {}): FactConfirmationApi & { decide: ReturnType<typeof vi.fn>; card: ReturnType<typeof vi.fn> } {
  return { card: vi.fn(async () => CARD), records: vi.fn(async () => []),
    decide: vi.fn(async (slot, cand, decision) => ({ slot_ref: slot, candidate_ref: cand, decision, person: "local-owner", at: "2026-12-06T11:00:00Z", state: decision === "reject" ? "rejected" : "active", resolution_version: RV_UNRESOLVED })),
    ...over } as never;
}

describe("the rendering table", () => {
  it("is runtime-contracts #55 RENDERING, verbatim, for every status; no status presents a value by itself", () => {
    expect(golden._source).toMatch(/#55 f13ee4fb/);
    expect(Object.keys(RENDERING).sort()).toEqual([...STATUSES].sort());
    expect(STATUSES.filter((s) => RENDERING[s].may_present_value_as_current)).toEqual([]);
  });
});

describe("each status, from the server's decision", () => {
  it.each(STATUSES)("%s: a badge in words with its own glyph, the RENDERING sentence, and a value only where the decision permits it", async (s) => {
    const { container } = one(BY_STATUS[s]);
    const card = screen.getByTestId("fact");
    const badge = card.querySelector(".fact-badge")!;
    expect(badge.textContent).toContain(BADGE[s].words);
    expect(badge.querySelector(".fact-glyph")!.textContent).toBe(BADGE[s].glyph);
    const words = RENDERING[s].label.split(/[\s{]/)[0].trim();                       // the sentence's first word (clauses without a value are left out)
    if (words) expect(card.querySelector(".fact-meaning")!.textContent!.toLowerCase()).toContain(words.toLowerCase());
    expect(card.textContent).not.toMatch(/not stated\)/);
    if (s === "in_force" || s === "deleted") expect(current()).not.toBe(NO_VALUE);           // only with a decision and verdict that permit it
    else expect(current()).toBe(NO_VALUE);
    await expectNoViolations(container);
  });
  it("in force: the fact's value, from its controlling item; the earlier statement as not currently applicable", () => {
    one(BY_STATUS.in_force);
    expect(current()).toBe("USD 16,400 (from A1_Amendment.txt)");
    expect(within(screen.getByRole("list", { name: /not currently applicable/ })).getByText(/USD 47,200 in B0_MSA.txt/)).toBeTruthy();
  });
  it("conditional and conflicting: candidates are listed, labelled, and not one is the current value; their evidence is not 'in force'", () => {
    one(BY_STATUS.conditional);
    expect(screen.getAllByTestId("fact-candidate").map((n) => n.textContent)).toEqual([expect.stringContaining("USD 12,000"), expect.stringContaining("USD 47,200")]);
    expect(current()).toBe(NO_VALUE);
    expect(screen.getByRole("list", { name: "Evidence of this figure" }).textContent).not.toMatch(/in force/);
    cleanup();
    one(BY_STATUS.conflicted);
    expect(screen.getAllByTestId("fact-candidate")).toHaveLength(2);
  });
  it("withheld (incomplete): no line, no candidate, no history; the reasons, per document with counts", () => {
    one(BY_STATUS.incomplete);
    expect(screen.queryAllByTestId("fact-candidate")).toHaveLength(0);
    expect(screen.getByTestId("fact-analysis").textContent).toMatch(/amendment.txt.*a length, count or work limit stopped the reading.*2 sentences not resolved/);
    expect(document.body.textContent).not.toContain("USD 9,000");
  });
  it("an answer without decisions (v0.3.19-shaped) shows every figure withheld, never from its evidence", () => {
    drawAnswer({ resolved_context: { facts: [fact("in_force", { value: { kind: "money", raw: "USD 16,400" } })] } });
    expect(current()).toBe(NO_VALUE);
    expect(screen.getByText(/no validated decision was given/)).toBeTruthy();
  });
});

describe("a candidate is never in the current-value position", () => {
  it.each(STATUSES)("%s: the current-value cell holds no candidate or history value", (s) => {
    const d = BY_STATUS[s][1] as { candidates: { value?: { raw?: string } }[]; history: { value?: { raw?: string } }[] };
    one(BY_STATUS[s]);
    for (const v of [...d.candidates, ...d.history].map((e) => e.value?.raw).filter(Boolean) as string[]) expect(current()).not.toContain(v);
  });
});

describe("confirming a model's proposal", () => {
  it("shows the proposal as a labelled candidate with its document, and the confirmation queue", () => {
    one(BY_STATUS.unresolved);
    // a proposal's value is not admissible, so the decision carries none (it is shown on the review card, from the server); its sentence is shown
    expect(screen.getByTestId("fact-candidate").textContent).toMatch(/Model's proposal, not confirmed a change in A2_Amendment.txt.*qwen-local.*The recurring monthly charge is USD 15,000\./);
    expect(screen.getByTestId("confirmation-queue").textContent).toMatch(/1 model proposal waits for a person to confirm/);
    expect(current()).toBe(NO_VALUE);
  });
  it("a candidate's sentence is its evidence item's own text (v2 evidence.text), never a quoted passage or a server note", () => {
    const [f, d] = BY_STATUS.unresolved as [Record<string, unknown>, unknown];
    one([f, d]);
    expect(document.querySelector(".fact-sentence")!.textContent).toBe("The recurring monthly charge is USD 15,000.");
    cleanup();
    const noText = { ...f, evidence: (f.evidence as Record<string, unknown>[]).map(({ text: _t, ...e }) => e) };
    drawAnswer(answer([[noText, d]], { citations: [{ n: 1, locator: "A2_Amendment.txt:1", passage: "A PASSAGE", added_by_app: true,
      line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "unresolved", note: "A NOTE" }] }] }] }));
    expect(document.querySelector(".fact-sentence")).toBeNull();
    expect(document.querySelector(".fact")!.textContent).not.toMatch(/A PASSAGE|A NOTE/);
  });
  it("offers no control without the app's confirmation routes, and none for a candidate that is not a model's proposal", () => {
    one(BY_STATUS.unresolved);
    expect(screen.queryByRole("button", { name: /Review to confirm or reject/ })).toBeNull();
    cleanup();
    one(BY_STATUS.conflicted, { api: api() });
    expect(screen.queryByRole("button", { name: /Review to confirm or reject/ })).toBeNull();
  });
  it("each Review button names the figure and the value", async () => {
    one(BY_STATUS.unresolved, { api: api() });
    const b = await screen.findByRole("button", { name: "Review to confirm or reject: the proposal for Monthly Fee" });
    expect(b.textContent).toBe("Review to confirm or reject");                     // the visible text is in the accessible name
  });
  it("shows the evidence first, then sends the decision with the card's digest, the fact ref and the figure's own resolution version (the card's must equal it)", async () => {
    const a = api();
    const { container } = one(BY_STATUS.unresolved, { api: a });
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    const review = await screen.findByRole("group", { name: /Evidence for the model's proposal for Monthly Fee/ });
    expect(a.card).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, RV_UNRESOLVED, "2026-12-06");
    for (const t of [/The recurring monthly charge is USD 15,000\./, /A2_Amendment.txt \(in contracts\)/, /qwen-local p5-relations-1/, /deterministic verifier/]) expect(review.textContent).toMatch(t);
    await expectNoViolations(container);
    fireEvent.click(within(review).getByRole("button", { name: "Confirm this proposal" }));
    await waitFor(() => expect(a.decide).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, "confirm", CARD.digest, RV_UNRESOLVED, "2026-12-06"));
    expect(await screen.findByText(/Confirmed by you on 2026-12-06 from a model proposal\. Ask again/)).toBeTruthy();
    expect(current()).toBe(NO_VALUE);
  });
  it("records a rejection", async () => {
    const a = api();
    one(BY_STATUS.unresolved, { api: a });
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reject this proposal" }));
    await waitFor(() => expect(a.decide).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, "reject", CARD.digest, RV_UNRESOLVED, "2026-12-06"));
    expect(await screen.findByText(/Rejected by you on 2026-12-06/)).toBeTruthy();
  });
  it("says plainly when the server refuses the person, and nothing is recorded", async () => {
    one(BY_STATUS.unresolved, { api: api({ decide: vi.fn(async () => { throw new FactConfirmationError(403, "refused", "You cannot confirm figures here."); }) }) });
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/You cannot confirm figures here/);
    expect(screen.queryByText(/Confirmed by/)).toBeNull();
  });
  it("a confirmed figure is in force with who confirmed it and when, from the applied confirmation", () => {
    one(CONFIRMED);
    expect(current()).toBe("USD 15,000 (from A2_Amendment.txt)");
    expect(screen.getByText("Confirmed by you on 2026-12-06 from a model proposal.")).toBeTruthy();
  });
});

describe("the client", () => {
  it("sends the decision with the digest, the fact ref, the resolution version and the as-of date, and no identity or time of its own", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => { calls.push([url, init]); return new Response(JSON.stringify({ record: { state: "active" } }), { status: 200 }); });
    await makeFactConfirmationApi("/", "main", fetcher as never).decide(SLOT_REF, PROPOSAL, "confirm", "c".repeat(64), RV_UNRESOLVED, "2026-12-06");
    const body = JSON.parse(String(calls[0][1]!.body));
    expect(Object.keys(body).sort()).toEqual(["as_of", "candidate", "decision", "digest", "fact_ref", "project", "resolution_version", "slot"]);
    expect(body).toMatchObject({ slot: SLOT_REF, fact_ref: SLOT_REF, candidate: PROPOSAL, resolution_version: RV_UNRESOLVED });
  });
  it("turns a server refusal into words, with the status kept", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ detail: { error: "session_required", detail: "open the app from its window" } }), { status: 401 }));
    const err = await makeFactConfirmationApi("/", "main", fetcher as never).card(SLOT_REF, PROPOSAL, RV_UNRESOLVED, "2026-12-06").catch((e) => e);
    expect(err).toBeInstanceOf(FactConfirmationError);
    expect(err.status).toBe(401);
  });
});

describe("in a Sidekick answer", () => {
  it("draws the figures and the quoted lines from the same views; line text is the app's own", async () => {
    const A1 = REF("A1_Amendment.txt", "1#c1");
    const reply = answer([BY_STATUS.in_force], { citations: [{ n: 1, source: "c", source_id: "s", locator: "A1_Amendment.txt:1", passage: "3.1 MONTHLY FEE: USD 16,400", lines: ["1.1"], added_by_app: true,
      line_status: [{ line: "1.1", statuses: [{ slot: "Monthly Fee", status: "in_force", note: "SERVER NOTE", ref: A1, fact_ref: SLOT_REF, resolution_version: RV_IF }] }] }] });
    const client = { askSidekick: vi.fn(async () => reply), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    const { container } = render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}}
      seed={{ text: "what is the monthly fee?", send: true, nonce: 1 }} facts={api()} /></PendingProvider>);
    await screen.findByRole("group", { name: "Contract figures in this answer" });
    expect(current()).toMatch(/USD 16,400/);
    expect(lineTexts()).toEqual(["in_force|In force In force as of 2026-12-06: USD 16,400"]);
    expect(document.body.textContent).not.toContain("SERVER NOTE");
    await expectNoViolations(container.querySelector(".sk-facts")!);
  });
  it("an answer without any figures has none to draw", () => expect(factsOf({ citations: [] })).toEqual([]));
});
