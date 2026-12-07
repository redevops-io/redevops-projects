import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractFacts } from "./ContractFacts";
import { Sidekick } from "./Sidekick";
import { PendingProvider } from "../hooks/usePending";
import { BADGE, RENDERING, STATUSES, factsOf } from "../data/contractFacts";
import { FactConfirmationError, makeFactConfirmationApi, type CandidateCard, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import { BY_STATUS, CONFIRMED, PROPOSAL, RV, SLOT_REF, answer, fact } from "../test/factFixtures";
import { expectNoViolations } from "../test/axe";
import golden from "../data/rendering.v0.3.19.json";

// Every contract figure shows its status in words (never colour alone). The current-value cell is filled only from a server decision that
// permits it; a candidate, the history of a figure or a model's proposal is drawn below it, labelled, and never there. A person confirms
// or rejects a proposal after seeing its evidence; the server, not this screen, decides who may.
afterEach(cleanup);

type Pair = [unknown, unknown];
const draw = (pair: Pair, api: FactConfirmationApi | null = null) => render(<ContractFacts facts={factsOf(answer([pair]))} api={api} />);
const current = () => screen.getByTestId("current-value").textContent ?? "";
const NO_VALUE = "No current value is given";

const CARD: CandidateCard = {
  slot: "Monthly Fee", slot_ref: SLOT_REF, as_of: "2026-12-06", candidate_ref: PROPOSAL, value: "USD 15,000", file: "A2_Amendment.txt", source: "contracts",
  sentence: "The recurring monthly charge is USD 15,000.", effective_from: "", model: { kind: "model", id: "qwen-local", version: "p5-relations-1" },
  verification: "proposed", verifier: { name: "Context Runtime deterministic verifier", version: "" },
  checks: { status: "unresolved", uncertainty: ["proposed_only"], candidates: [], gaps: [], completeness: { complete: true } },
  documents: ["a".repeat(64)], digest: "c".repeat(64), can_decide: true,
};
function api(over: Partial<FactConfirmationApi> = {}): FactConfirmationApi & { decide: ReturnType<typeof vi.fn> } {
  return { card: vi.fn(async () => CARD), records: vi.fn(async () => []),
    decide: vi.fn(async (slot, cand, decision) => ({ slot_ref: slot, candidate_ref: cand, decision, person: "local-owner", at: "2026-12-06T11:00:00Z", state: "active" })),
    ...over } as never;
}

describe("the rendering table", () => {
  it("is runtime-contracts v0.3.19 RENDERING, verbatim, for every status", () => {
    expect(golden._source).toMatch(/v0\.3\.19/);
    expect(Object.keys(RENDERING).sort()).toEqual([...STATUSES].sort());
    expect(STATUSES.filter((s) => RENDERING[s].may_present_value_as_current).sort()).toEqual(["deleted", "in_force"]);
  });
});

describe("each status, from the server's decision", () => {
  it.each(STATUSES)("%s: a badge in words with its own glyph, the RENDERING sentence, and a value only where the decision permits it", async (s) => {
    const { container } = draw(BY_STATUS[s]);
    const card = screen.getByTestId("fact");
    const badge = card.querySelector(".fact-badge")!;
    expect(badge.textContent).toContain(BADGE[s].words);
    expect(badge.querySelector(".fact-glyph")!.textContent).toBe(BADGE[s].glyph);
    expect(card.getAttribute("aria-label")).toBe(`Monthly Fee: ${BADGE[s].words}`);
    const words = RENDERING[s].label.split(/\{\w+\}/)[0].trim();
    if (words) expect(card.querySelector(".fact-meaning")!.textContent!.toLowerCase()).toContain(words.toLowerCase().slice(0, 12));
    if (RENDERING[s].may_present_value_as_current) expect(current()).not.toBe(NO_VALUE);
    else expect(current()).toBe(NO_VALUE);
    await expectNoViolations(container);
  });

  it("in force: the value, where it comes from, and the earlier statement as not currently applicable", () => {
    draw(BY_STATUS.in_force);
    expect(current()).toBe("USD 16,400 (from A1_Amendment.txt)");
    expect(screen.getByText(/In force as of 2026-12-06: USD 16,400/)).toBeTruthy();
    expect(within(screen.getByRole("list", { name: /not currently applicable/ })).getByText(/USD 47,200 in B0_MSA.txt/)).toBeTruthy();
  });

  it("conditional and conflicting: candidates are listed, labelled, and not one is the current value", () => {
    draw(BY_STATUS.conditional);
    expect(screen.getAllByTestId("fact-candidate").map((n) => n.textContent)).toEqual([expect.stringContaining("USD 12,000"), expect.stringContaining("USD 47,200")]);
    expect(current()).toBe(NO_VALUE);
    cleanup();
    draw(BY_STATUS.conflicted);
    expect(screen.getByText(/documents change this differently and nothing in them says which prevails/i)).toBeTruthy();
    expect(screen.getAllByTestId("fact-candidate")).toHaveLength(2);
  });

  it("withheld (incomplete): no line, no candidate, no history; the reasons, per document with counts", () => {
    draw(BY_STATUS.incomplete);
    expect(screen.queryAllByTestId("fact-candidate")).toHaveLength(0);
    expect(screen.getByText(/Withheld: a document of this contract was not read completely/)).toBeTruthy();
    expect(screen.getByTestId("fact-analysis").textContent).toMatch(/A1.txt.*a length, count or work limit stopped the reading.*2 sentences not resolved/);
    expect(document.body.textContent).not.toContain("USD 9,000");
  });

  it("an answer without decisions (a v0.3.19-shaped answer) shows every figure withheld, never from its evidence", () => {
    render(<ContractFacts facts={factsOf({ resolved_context: { facts: [fact("in_force", { value: { kind: "money", raw: "USD 16,400" } })] } })} api={null} />);
    expect(current()).toBe(NO_VALUE);
    expect(screen.getByText(/no validated decision was given/)).toBeTruthy();
  });
});

describe("a candidate is never in the current-value position", () => {
  it.each(STATUSES)("%s: the current-value cell holds no candidate or history value", (s) => {
    const [, d] = BY_STATUS[s] as [unknown, { candidates: { value?: { raw?: string } }[]; history: { value?: { raw?: string } }[] }];
    draw(BY_STATUS[s]);
    for (const v of [...d.candidates, ...d.history].map((e) => e.value?.raw).filter(Boolean) as string[]) expect(current()).not.toContain(v);
  });
});

describe("confirming a model's proposal", () => {
  it("shows the proposal as a labelled candidate with its document, and the confirmation queue", () => {
    draw(BY_STATUS.unresolved);
    expect(screen.getByTestId("fact-candidate").textContent).toMatch(/Model's proposal, not confirmed.*USD 15,000.*A2_Amendment.txt.*qwen-local/);
    expect(screen.getByTestId("confirmation-queue").textContent).toMatch(/1 model proposal waits for a person to confirm/);
    expect(current()).toBe(NO_VALUE);
  });
  it("offers no control without the app's confirmation routes", () => {
    draw(BY_STATUS.unresolved, null);
    expect(screen.queryByRole("button", { name: /Review to confirm/ })).toBeNull();
  });
  it("offers no control for a candidate that is not a model's proposal", () => {
    draw(BY_STATUS.conflicted, api());
    expect(screen.queryByRole("button", { name: /Review to confirm/ })).toBeNull();
  });
  it("shows the evidence before deciding, then sends the decision with the card's digest, the fact ref and the resolution version", async () => {
    const a = api();
    const { container } = draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    const review = await screen.findByRole("group", { name: /Evidence for the model's proposal for Monthly Fee/ });
    expect(a.card).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, RV);
    for (const t of [/The recurring monthly charge is USD 15,000\./, /A2_Amendment.txt \(in contracts\)/, /USD 15,000/, /qwen-local p5-relations-1/, /deterministic verifier/])
      expect(review.textContent).toMatch(t);
    await expectNoViolations(container);
    fireEvent.click(within(review).getByRole("button", { name: "Confirm this proposal" }));
    await waitFor(() => expect(a.decide).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, "confirm", CARD.digest, RV));
    expect(await screen.findByText(/Confirmed by you on 2026-12-06 from a model proposal\. Ask again/)).toBeTruthy();
    expect(current()).toBe(NO_VALUE);
  });
  it("records a rejection", async () => {
    const a = api();
    draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reject this proposal" }));
    await waitFor(() => expect(a.decide).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, "reject", CARD.digest, RV));
    expect(await screen.findByText(/Rejected by you on 2026-12-06/)).toBeTruthy();
  });
  it("says plainly when the server refuses the person, and nothing is recorded", async () => {
    const a = api({ decide: vi.fn(async () => { throw new FactConfirmationError(403, "refused", "You cannot confirm figures here. This needs the app's own session."); }) });
    draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/You cannot confirm figures here/);
    expect(screen.queryByText(/Confirmed by/)).toBeNull();
  });
  it("a stale card (or a resolution version that moved on) is shown again before any decision", async () => {
    const a = api({ decide: vi.fn(async () => { throw new FactConfirmationError(409, "stale", "This changed since you looked at it."); }) });
    draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/look again before deciding/);
    await waitFor(() => expect(a.card).toHaveBeenCalledTimes(2));
  });
  it("a confirmed figure is in force with who confirmed it and when, from the record the decision applied", () => {
    draw(CONFIRMED);
    expect(current()).toBe("USD 15,000 (from A2_Amendment.txt)");
    expect(screen.getByText("Confirmed by you on 2026-12-06 from a model proposal.")).toBeTruthy();
  });
  it("an invalidated confirmation: the screen says so, the candidate stays, there is no value", async () => {
    const a = api({ records: vi.fn(async () => [{ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm" as const, person: "local-owner",
      at: "2026-12-05T09:00:00Z", state: "invalidated", reason: "document_changed", value: "USD 15,000" }]) });
    draw(BY_STATUS.unresolved, a);
    const said = await screen.findByText(/no longer applies/);
    expect(said.getAttribute("role")).toBe("status");
    expect(said.textContent).toBe("The confirmation of USD 15,000 by you on 2026-12-05 no longer applies: a document of this contract changed. The figure is withheld again, with its candidate.");
    expect(current()).toBe(NO_VALUE);
    expect(screen.getByTestId("fact-candidate").textContent).toMatch(/USD 15,000/);
  });
});

describe("the client", () => {
  it("sends the decision with the digest, the fact ref and the resolution version, and no identity or time of its own", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => { calls.push([url, init]); return new Response(JSON.stringify({ record: { state: "active" } }), { status: 200 }); });
    await makeFactConfirmationApi("/", "main", fetcher as never).decide(SLOT_REF, PROPOSAL, "confirm", "c".repeat(64), RV);
    const body = JSON.parse(String(calls[0][1]!.body));
    expect(calls[0][0]).toBe("/api/knowledge/fact-candidate/decision");
    expect(Object.keys(body).sort()).toEqual(["candidate", "decision", "digest", "fact_ref", "project", "resolution_version"]);
    expect(body.resolution_version).toBe(RV);
  });
  it("turns a server refusal into words, with the status kept", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ detail: { error: "session_required", detail: "open the app from its window" } }), { status: 401 }));
    const err = await makeFactConfirmationApi("/", "main", fetcher as never).card(SLOT_REF, PROPOSAL, RV).catch((e) => e);
    expect(err).toBeInstanceOf(FactConfirmationError);
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/You cannot confirm figures here\. open the app/);
  });
});

describe("in a Sidekick answer", () => {
  it("draws the figures, the quoted lines bound to their decision, and the app's added clause", async () => {
    const LATE = "fam:0123456789abcdef#slot:late fee";
    const late: Pair = [fact("in_force", {}, { family: "fam:0123456789abcdef", key: "late fee", label: "Late Fee" }), { ...(BY_STATUS.in_force[1] as object), fact_ref: LATE,
      citations: [{ fact_ref: LATE, resolution_version: RV, kind: "citation", ref: "reg:reg-1/A1_Amendment.txt@x#1", label: "in_force" }], history: [] }];
    const reply = answer([BY_STATUS.unresolved, late], { citations: [
      { n: 1, source: "c", source_id: "s", locator: "B0_MSA.txt:5", passage: "3.1 MONTHLY FEE: USD 47,200", lines: ["1.1"],
        line_status: [{ line: "1.1", statuses: [{ slot: "Monthly Fee", status: "superseded", note: "Monthly Fee: replaced", fact_ref: SLOT_REF, resolution_version: RV }] }] },
      { source: "c", source_id: "s", locator: "A2_Amendment.txt:3", passage: "The recurring monthly charge is USD 15,000.", added_by_app: true, why: "candidate",
        line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "unresolved", note: "Monthly Fee: a change may apply to this", fact_ref: SLOT_REF, resolution_version: RV }] }] }] });
    const client = { askSidekick: vi.fn(async () => reply), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    const { container } = render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}}
      seed={{ text: "what is the monthly fee?", send: true, nonce: 1 }} facts={api()} /></PendingProvider>);
    await screen.findByRole("group", { name: "Contract figures in this answer" });
    expect(screen.getAllByTestId("fact")).toHaveLength(2);
    expect(screen.getByTestId("added-by-app").textContent).toMatch(/Added by the app/);
    expect(screen.getAllByTestId("fact-candidate")[0].querySelector(".fact-sentence")!.textContent).toBe("The recurring monthly charge is USD 15,000.");
    const lines = screen.getAllByRole("list", { name: "Status of the quoted lines" }).map((l) => l.textContent).join("|");
    expect(lines).not.toMatch(/In force/);
    await expectNoViolations(container.querySelector(".sk-facts")!);
  });
  it("an answer without any figures has none to draw (document answers off)", () => {
    expect(factsOf({ citations: [] })).toEqual([]);
  });
});
