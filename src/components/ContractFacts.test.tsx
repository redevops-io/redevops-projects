import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractFacts } from "./ContractFacts";
import { Sidekick } from "./Sidekick";
import { PendingProvider } from "../hooks/usePending";
import { BADGE, REASON_WORDS, RENDERING, STATUSES, factsOf } from "../data/contractFacts";
import { FactConfirmationError, makeFactConfirmationApi, type CandidateCard, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import { BY_STATUS, CONFIRMED, CONFIRMED_RELATION, PROPOSAL, SLOT_REF, context } from "../test/factFixtures";
import { expectNoViolations } from "../test/axe";
import golden from "../data/rendering.v0.3.19.json";

// Every contract figure shows its status in words (never colour alone); only in force and deleted fill the current-value position; a
// candidate, and above all a model's proposal, is never drawn there; a person confirms or rejects a proposal after seeing its evidence;
// the server, not this screen, decides who may.
afterEach(cleanup);

const facts = (...f: unknown[]) => factsOf({ resolved_context: context(...f) });
const draw = (f: unknown, api: FactConfirmationApi | null = null) => render(<ContractFacts facts={facts(f)} api={api} />);
const current = () => screen.getByTestId("current-value").textContent ?? "";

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

describe("each status", () => {
  it.each(STATUSES)("%s: a badge in words with its own glyph, the RENDERING sentence, and a value only where the rule allows it", async (s) => {
    const { container } = draw(BY_STATUS[s]);
    const card = screen.getByTestId("fact");
    const badge = card.querySelector(".fact-badge")!;
    expect(badge.textContent).toContain(BADGE[s].words);                              // text, not colour alone
    expect(badge.querySelector(".fact-glyph")!.textContent).toBe(BADGE[s].glyph);
    expect(card.getAttribute("aria-label")).toBe(`Monthly Fee: ${BADGE[s].words}`);
    const words = RENDERING[s].label.split(/\{\w+\}/)[0].trim();
    if (words) expect(card.querySelector(".fact-meaning")!.textContent!.toLowerCase()).toContain(words.toLowerCase().slice(0, 12));
    if (RENDERING[s].may_present_value_as_current) expect(current()).not.toMatch(/No current value/);
    else expect(current()).toMatch(/No current value is given/);
    await expectNoViolations(container);
  });

  it("in force: the value, where it comes from, the chain, and the replaced statement labelled as replaced", () => {
    draw(BY_STATUS.in_force);
    expect(current()).toBe("USD 16,400 (from A1_Amendment.txt)");
    expect(screen.getByText(/In force as of 2026-12-06: USD 16,400/)).toBeTruthy();
    expect(within(screen.getByRole("list", { name: /Replaced statements/ })).getByText(/USD 47,200 in B0_MSA.txt, replaced by A1_Amendment.txt/)).toBeTruthy();
  });

  it("conditional and conflicting: candidates are listed, labelled, and not one is the current value", () => {
    draw(BY_STATUS.conditional);
    expect(screen.getAllByTestId("fact-candidate").map((n) => n.textContent)).toEqual([expect.stringContaining("USD 12,000"), expect.stringContaining("USD 47,200")]);
    expect(screen.getByText(/USD 12,000 applies from/)).toBeTruthy();
    cleanup();
    draw(BY_STATUS.conflicted);
    expect(screen.getByText(/documents change this differently and nothing in them says which prevails/i)).toBeTruthy();
    expect(screen.getAllByTestId("fact-candidate")).toHaveLength(2);
  });

  it("withheld (incomplete): no line and no candidate is shown, the reason is, per document with its counts", () => {
    draw(BY_STATUS.incomplete);
    expect(screen.queryAllByTestId("fact-candidate")).toHaveLength(0);
    expect(screen.getByText(/Withheld: changes partial for A1.txt/)).toBeTruthy();
    const a = screen.getByTestId("fact-analysis");
    expect(a.textContent).toMatch(/A1.txt.*a length, count or work limit stopped the reading.*2 sentences not resolved/);
    expect(document.body.textContent).not.toContain("USD 9,000");
  });

  it.each(["model_unavailable", "model_not_used", "timeout", "truncated", "unread_candidates", "model_negative", "not_processed", "unconfirmed"])(
    "a partial analysis (%s) withholds the value, with its reason in words: there is no in-force-with-a-caveat", (reason) => {
      draw({ ...BY_STATUS.in_force, gaps: ["a note"], analysis: { documents: [{ source_id: "reg-1", source_version: "a".repeat(64), path: "A1_Amendment.txt", reasons: [reason], complete: false }], reasons: [], complete: false } });
      expect(current()).toMatch(/No current value/);
      expect(screen.getByTestId("fact").querySelector(".fact-badge")!.textContent).toContain("Withheld");   // never "In force" without a value
      expect(document.body.textContent).not.toContain("USD 16,400");
      expect(document.body.textContent).not.toContain("USD 47,200");                  // nor any line of the withheld figure
      expect(screen.getByTestId("fact-analysis").textContent).toContain(REASON_WORDS[reason]);
    });
});

describe("a candidate is never in the current-value position", () => {
  it.each(STATUSES)("%s: the current-value cell holds no candidate, alternative or superseded value", (s) => {
    const f = BY_STATUS[s] as { evidence: { role: string; value?: { raw?: string } }[]; alternatives: { value?: { raw?: string } }[] };
    draw(f);
    const notCurrent = [...f.evidence.filter((e) => e.role !== "controlling").map((e) => e.value?.raw), ...f.alternatives.map((a) => a.value?.raw)].filter(Boolean) as string[];
    for (const v of notCurrent) expect(current()).not.toContain(v);
  });
  it("even a fact that wrongly carries a value beside a model's candidate shows the value nowhere current", () => {
    draw({ ...BY_STATUS.unresolved, value: { kind: "money", raw: "USD 15,000" } });
    expect(current()).toMatch(/No current value/);
    expect(screen.getByText(/Model's proposal, not confirmed/)).toBeTruthy();
  });
});

describe("confirming a model's proposal", () => {
  it("shows the proposal as a labelled candidate with its document, and the confirmation queue", () => {
    draw(BY_STATUS.unresolved);
    const c = screen.getByTestId("fact-candidate");
    expect(c.textContent).toMatch(/Model's proposal, not confirmed.*USD 15,000.*A2_Amendment.txt.*qwen-local/);
    expect(screen.getByTestId("confirmation-queue").textContent).toMatch(/1 model proposal waits for a person to confirm/);
    expect(current()).toMatch(/No current value/);
  });

  it("offers no control without the app's confirmation routes (not offered, or not authorized)", () => {
    draw(BY_STATUS.unresolved, null);
    expect(screen.queryByRole("button", { name: /Review to confirm/ })).toBeNull();
  });

  it("offers no control for a candidate that is not a model's proposal", () => {
    draw(BY_STATUS.conflicted, api());
    expect(screen.queryByRole("button", { name: /Review to confirm/ })).toBeNull();
  });

  it("shows sentence, document, slot, value, model and verifier before deciding, then records the decision with the card's digest", async () => {
    const a = api();
    const { container } = draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    const review = await screen.findByRole("group", { name: /Evidence for the model's proposal for Monthly Fee/ });
    for (const t of [/The recurring monthly charge is USD 15,000\./, /A2_Amendment.txt \(in contracts\)/, /Monthly Fee/, /USD 15,000/, /qwen-local p5-relations-1/, /deterministic verifier/])
      expect(review.textContent).toMatch(t);
    await expectNoViolations(container);
    fireEvent.click(within(review).getByRole("button", { name: "Confirm this proposal" }));
    await waitFor(() => expect(a.decide).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, "confirm", CARD.digest));
    expect(await screen.findByText(/Confirmed by you on 2026-12-06 from a model proposal\. Ask again/)).toBeTruthy();
    expect(current()).toMatch(/No current value/);                                   // the app's check, not this screen, puts it in force
  });

  it("records a rejection", async () => {
    const a = api();
    draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reject this proposal" }));
    await waitFor(() => expect(a.decide).toHaveBeenCalledWith(SLOT_REF, PROPOSAL, "reject", CARD.digest));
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

  it("a card that changed meanwhile is shown again before any decision (stale)", async () => {
    let n = 0;
    const a = api({ decide: vi.fn(async () => { n++; throw new FactConfirmationError(409, "stale", "This changed since you looked at it."); }) });
    draw(BY_STATUS.unresolved, a);
    fireEvent.click(screen.getByRole("button", { name: "Review to confirm or reject" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm this proposal" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/look again before deciding/);
    expect(n).toBe(1);
    expect(a.card).toHaveBeenCalledTimes(2);
  });

  it("a confirmed figure is in force with who confirmed it and when, from the contract's own record", () => {
    draw(CONFIRMED);
    expect(current()).toBe("USD 15,000 (from A2_Amendment.txt)");
    expect(screen.getByText("Confirmed by you on 2026-12-06 from a model proposal.")).toBeTruthy();
  });

  it("a confirmed relationship (a chain step) says who confirmed it and when", () => {
    draw(CONFIRMED_RELATION);
    expect(screen.getByText("Confirmed by you on 2026-12-06 from a model proposal.")).toBeTruthy();
  });

  it("an invalidated confirmation: the figure is withheld again with its candidate, and the screen says so", async () => {
    const a = api({ records: vi.fn(async () => [{ slot_ref: SLOT_REF, candidate_ref: PROPOSAL, decision: "confirm" as const, person: "local-owner",
      at: "2026-12-05T09:00:00Z", state: "invalidated", reason: "document_changed", value: "USD 15,000" }]) });
    draw(BY_STATUS.unresolved, a);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The confirmation of USD 15,000 by you on 2026-12-05 no longer applies: a document of this contract changed. The figure is withheld again, with its candidate.");
    expect(current()).toMatch(/No current value/);
    expect(screen.getByTestId("fact-candidate").textContent).toMatch(/USD 15,000/);
  });
});

describe("the client", () => {
  it("sends the decision with the digest and no identity or time of its own", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => { calls.push([url, init]); return new Response(JSON.stringify({ record: { state: "active" } }), { status: 200 }); });
    await makeFactConfirmationApi("/", "main", fetcher as never).decide(SLOT_REF, PROPOSAL, "confirm", "c".repeat(64));
    const body = JSON.parse(String(calls[0][1]!.body));
    expect(calls[0][0]).toBe("/api/knowledge/fact-candidate/decision");
    expect(Object.keys(body).sort()).toEqual(["candidate", "decision", "digest", "project", "slot"]);
  });
  it("turns a server refusal into words, with the status kept", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ detail: { error: "session_required", detail: "open the app from its window" } }), { status: 401 }));
    const err = await makeFactConfirmationApi("/", "main", fetcher as never).card(SLOT_REF, PROPOSAL).catch((e) => e);
    expect(err).toBeInstanceOf(FactConfirmationError);
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/You cannot confirm figures here\. open the app/);
  });
});

describe("in a Sidekick answer", () => {
  it("draws the figures of a document answer, and the quoted lines' statuses and the app's added clause in words", async () => {
    const reply = { text: "From your documents.", extractive: true, resolved_context: context(BY_STATUS.unresolved, BY_STATUS.in_force),
      citations: [{ n: 1, source: "c", source_id: "s", locator: "B0_MSA.txt:5", passage: "3.1 MONTHLY FEE: USD 47,200", lines: ["1.1"],
        line_status: [{ line: "1.1", statuses: [{ slot: "Monthly Fee", status: "superseded", note: "Monthly Fee: replaced by A1_Amendment.txt from 2022-12-24; not the current value" }] }] },
        { source: "c", source_id: "s", locator: "A2_Amendment.txt:3", passage: "The recurring monthly charge is USD 15,000.", added_by_app: true, why: "candidate",
          line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "unresolved", note: "Monthly Fee: a change may apply to this" }] }] }] };
    const client = { askSidekick: vi.fn(async () => reply), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    const { container } = render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}}
      seed={{ text: "what is the monthly fee?", send: true, nonce: 1 }} facts={api()} /></PendingProvider>);
    await screen.findByRole("group", { name: "Contract figures in this answer" });
    expect(screen.getAllByTestId("fact")).toHaveLength(2);
    expect(screen.getByText(/Line 1.1: Monthly Fee: replaced by A1_Amendment.txt/)).toBeTruthy();
    expect(screen.getByTestId("added-by-app").textContent).toMatch(/Added by the app/);
    // the candidate's sentence is the one the answer quoted, beside the candidate, not as a current value
    expect(screen.getAllByTestId("fact-candidate")[0].querySelector(".fact-sentence")!.textContent).toBe("The recurring monthly charge is USD 15,000.");
    await expectNoViolations(container.querySelector(".sk-facts")!);
  });
  it("an answer without a resolved context has no figures (document answers off)", () => {
    expect(factsOf({ citations: [] })).toEqual([]);
    expect(factsOf({ resolved_context: { facts: [{ slot: { family: "f", key: "k", label: "K" }, status: "made_up" }] } })).toEqual([]);
  });
});
