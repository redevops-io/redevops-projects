import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockDataClient } from "./data/client";
import { DesktopError, type ApprovalListing, type DesktopApi } from "./data/desktop";
import { fromListing } from "./data/pending";
import { answers, card, fakeDesktop, revoked, status } from "./test/pendingFixtures";

// What the app says when an approval record is damaged (agentic-os `approval_stores`, `PendingDecisions`, `GovernedWrites.decide`): the list is
// `unavailable` or `stale` with the app's own sentence, which names the file; a decision it cannot record is refused with a sentence of its
// own (503, `{error: "refused", detail}`); anything else that goes wrong on a decision is a bare 500. These tests use the sentences the real
// app wrote (the real-browser run in the agentic-os acceptance uses the app itself).
const FILE = "requests.sqlite";
const WHY = `the approval records are damaged or cannot be used: ${FILE} is not a database`;
const SAID = `I cannot tell right now (${WHY})`;
const SAID_STALE = `I cannot confirm right now (${WHY}); this is what was waiting at 10:00 UTC`;
const REFUSAL = `the approval records are damaged or cannot be used: ${FILE} changed while the app was running. Nothing was decided or changed; the request is still waiting. Quit the app and start it again to see what to do`;

const unavailable = (): ApprovalListing => ({ waiting: [], recent: [], problems: [WHY], status: status({ state: "unavailable", count: null, authoritative: false, reason: WHY, cannot_tell: SAID, dismissals: null }) });
const stale = (kept = [card()]): ApprovalListing => ({ waiting: kept, recent: [], problems: [WHY], status: status({ state: "stale", count: kept.length, authoritative: false, reason: WHY, as_of: 1_796_086_000, cannot_tell: SAID_STALE, dismissals: kept.filter((c) => c.requires_dismissal).length }) });
const refusedWith = (status_: number, detail: string) => Object.assign(new DesktopError(status_, detail), { refusal: true });

const nav = () => screen.getByRole("navigation", { name: "Primary" });
const body = () => (document.querySelector("section.content")?.textContent ?? "").replace(/\s+/g, " ");
const buttons = () => [...document.querySelectorAll("section.content button")].map((b) => (b.textContent ?? "").trim());
const show = async (desktop: DesktopApi, hash: string) => {
  window.location.hash = hash;
  render(<App client={new MockDataClient()} desktop={desktop} />);
  await act(async () => { await Promise.resolve(); });
};
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = ""; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the app says why it cannot tell, in its own sentence", () => {
  it("an unavailable answer: the sentence is shown as written, naming the file; nothing is listed as waiting or as clear", async () => {
    await show(fakeDesktop({ approvals: async () => unavailable() }), "#/approvals");
    const said = await screen.findByTestId("pending-said");
    expect(said.textContent).toBe(SAID);
    expect(said.textContent).toContain(FILE);
    expect(body()).not.toMatch(/Nothing is waiting\./);
    expect(buttons().filter((t) => /^(Approve|Reject|Review)$/.test(t))).toEqual([]);
  });

  it("an `ok` the app does not vouch for (authoritative false) is read as no answer, never as a list or as nothing", () => {
    const r = fromListing({ waiting: [card()], recent: [], problems: [], status: status({ state: "ok", count: 1, authoritative: false, cannot_tell: "" }) });
    expect(r.state).toBe("stale");
    expect(fromListing({ waiting: [], recent: [], problems: [], status: status({ state: "ok", count: 0, authoritative: false }) }).state).toBe("unavailable");
  });

  it("a stale answer: the cards still listed are marked out of date and cannot be approved or rejected from the list", async () => {
    await show(fakeDesktop({ approvals: async () => stale() }), "#/approvals");
    expect((await screen.findByTestId("pending-said")).textContent).toBe(SAID_STALE);
    expect(screen.getByTestId("approvals-out-of-date").textContent).toMatch(/out of date/i);
    expect(body()).toMatch(/Waiting for you \(out of date, last known\)/);
    expect(within(document.querySelector("section.content")!).getAllByText("Out of date").length).toBeGreaterThan(0);
    expect(buttons()).not.toContain("Approve");
    expect(buttons()).not.toContain("Reject");
    expect(body()).not.toMatch(/Rejecting one dismisses it/);
  });
});

describe("the approval detail offers nothing while the list is not authoritative", () => {
  it.each([["unavailable", unavailable()], ["stale", stale()]] as const)("%s: no Approve, no Reject, no attestation, and it says it cannot confirm", async (_name, listing) => {
    await show(fakeDesktop({ approvals: async () => listing, approval: async () => card({ attestation: "I checked the amount" }) }), "#/approvals/writes:mission_a1");
    expect(await screen.findByRole("heading", { level: 1, name: "Install the application Field notes" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("pending-said")).toBeTruthy());
    expect(buttons().filter((t) => /^(Approve|Reject|Execute)$/.test(t))).toEqual([]);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByTestId("detail-unconfirmed").textContent).toMatch(/cannot confirm that it still waits/);
    expect(body()).toContain("Not confirmed");
  });

  it("a card that could only be dismissed does not say so while the list is not authoritative", async () => {
    await show(fakeDesktop({ approvals: async () => stale([revoked()]), approval: async () => revoked() }), "#/approvals/writes:mission_r1");
    await screen.findByTestId("detail-unconfirmed");
    expect(body()).not.toMatch(/you can only dismiss|Needs dismissal|Rejecting it dismisses it|authority was revoked/i);
    expect(buttons().filter((t) => /^(Approve|Reject)$/.test(t))).toEqual([]);
  });

  it("when the app vouches for the list again, the buttons come back by themselves", async () => {
    let listing: ApprovalListing = unavailable();
    vi.useFakeTimers();
    try {
      await show(fakeDesktop({ approvals: async () => listing }), "#/approvals/writes:mission_a1");
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(buttons().filter((t) => /^(Approve|Reject)$/.test(t))).toEqual([]);
      listing = answers.ok([card()]);
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(buttons()).toEqual(expect.arrayContaining(["Approve", "Reject"]));
      expect(screen.queryByTestId("detail-unconfirmed")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe("a decision that did not come back as a card", () => {
  it("answered 503 with the app's own refusal: its sentence, as written; the item stays and was not counted as decided", async () => {
    const approval = vi.fn(async () => card());
    const decide = vi.fn(async () => { throw refusedWith(503, REFUSAL); });
    await show(fakeDesktop({ approval, decide }), "#/approvals/writes:mission_a1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const out = await screen.findByTestId("decision-outcome");
    expect(out.getAttribute("data-outcome")).toBe("refused");
    expect(screen.getByTestId("decision-words").textContent).toBe(REFUSAL);
    expect(out.textContent).toMatch(/Not done\./);
    expect(out.textContent).not.toMatch(/Done and verified|was approved|approved\./i);
    await waitFor(() => expect(approval.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(screen.getByRole("heading", { level: 1, name: "Install the application Field notes" })).toBeTruthy();   // the item is still there
    fireEvent.click(screen.getByRole("button", { name: "All approvals" }));
    expect(await screen.findByText("Install the application Field notes")).toBeTruthy();                           // and still listed as waiting
    expect(within(nav()).getByRole("button", { name: /Approvals, 1 need you/ })).toBeTruthy();
  });

  it.each([
    ["a bare 500", new DesktopError(500, "The app answered with error 500.")],
    ["no answer at all", new DesktopError(0, "Can't reach the app.")],
    ["an answer that could not be read", new DesktopError(200, "The app's answer could not be read.", "unreadable")],
  ])("%s: it says the decision was not confirmed, never that it is done, and reads again", async (_name, failure) => {
    const approval = vi.fn(async () => card());
    const approvals = vi.fn(async () => answers.ok([card()]));
    await show(fakeDesktop({ approval, approvals, decide: vi.fn(async () => { throw failure; }) }), "#/approvals/writes:mission_a1");
    const reads = () => approvals.mock.calls.length;
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    const before = { detail: approval.mock.calls.length, list: reads() };
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const out = await screen.findByTestId("decision-outcome");
    expect(out.getAttribute("data-outcome")).toBe("unconfirmed");
    expect(out.textContent).toMatch(/The decision was not confirmed/);
    expect(out.textContent).toMatch(/cannot tell whether it was made/);
    expect(out.textContent).not.toMatch(/Not done\.|Done|approved/);
    await waitFor(() => expect(approval.mock.calls.length).toBeGreaterThan(before.detail));      // the card is read again
    await waitFor(() => expect(reads()).toBeGreaterThan(before.list));                           // and so is what waits
    expect(screen.getByRole("heading", { level: 1, name: "Install the application Field notes" })).toBeTruthy();
  });

  it("if the decision was made after all, the re-read shows the app's own record of it, not the screen's guess", async () => {
    let made = false;
    const done = card({ waiting: false, state: "executed_verified", state_words: "Done and verified", decisions: [] });
    await show(fakeDesktop({
      approval: async () => (made ? done : card()),
      approvals: async () => (made ? answers.ok([], [done]) : answers.ok([card()])),
      decide: vi.fn(async () => { made = true; throw new DesktopError(500, "The app answered with error 500."); }),
    }), "#/approvals/writes:mission_a1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Done and verified")).toBeTruthy();
    expect(screen.getByTestId("decision-outcome").textContent).toMatch(/not confirmed/);
  });
});

describe("an open approval stops offering Approve once its agent is disconnected", () => {
  it("the card is read again when the app says the agent is gone: Reject only, said as a dismissal", async () => {
    let gone = false;
    vi.useFakeTimers();
    try {
      await show(fakeDesktop({
        approval: async () => (gone ? revoked({ id: "mission_a1", ref: "writes/mission_a1", item_id: "approval:writes:mission_a1" }) : card()),
        approvals: async () => answers.ok([gone ? revoked({ id: "mission_a1", ref: "writes/mission_a1", item_id: "approval:writes:mission_a1" }) : card()]),
      }), "#/approvals/writes:mission_a1");
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(buttons()).toEqual(expect.arrayContaining(["Approve", "Reject"]));
      gone = true;                                                                       // the agent is disconnected; nobody touches the screen
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(buttons()).not.toContain("Approve");
      expect(buttons()).toContain("Reject");
      expect(body()).toMatch(/you can only dismiss this/);
    } finally { vi.useRealTimers(); }
  });
});
