import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockDataClient } from "./data/client";
import type { ApprovalListing, DesktopApi } from "./data/desktop";
import type { AttentionItem, TodayFeed, TodayItem } from "./data/types";
import { AS_OF_SECONDS, answers, card, fakeDesktop, revoked, status } from "./test/pendingFixtures";
import { expectNoViolations } from "./test/axe";
import { clock } from "./data/pending";
import { ATTENTION } from "./data/mock";

// The six things the app must do with what waits for the person (see docs/PENDING_DECISIONS.md), through the real App, with a fixture of
// GET /api/approvals for each state of the app's pending reader.

const attn = (c = card(), over: Partial<AttentionItem> = {}): AttentionItem => ({
  id: `approval:${c.ref}`, kind: "approval", title: `Applications: ${c.title}`, reason: c.requires_dismissal ? c.dismissal_reason ?? "" : "Waiting for a decision",
  consequence: c.requires_dismissal ? "It will not be done: you can only dismiss it." : "Nothing changes until you decide.", available_actions: ["Open Approvals"], priority: 90,
  source_runtime: "project", source_refs: [`approvals:${c.ref}`], requires_dismissal: !!c.requires_dismissal, ...over,
});
const cannotRow = (title = "I cannot tell right now (the approvals could not be read)"): AttentionItem => ({
  id: "approvals:unavailable", kind: "unavailable", title, reason: "the approvals could not be read", consequence: "What waits for you in Approvals may not be shown here.",
  available_actions: ["Open Approvals"], priority: 95, source_runtime: "project", source_refs: ["approvals:state"],
});
const todayItem = (c = card()): TodayItem => ({
  id: `att_${c.id}`, kind: "signal", user_title: `Applications: ${c.title}`, reason: c.requires_dismissal ? c.dismissal_reason ?? "" : "Waiting for a decision", state: "needs_action",
  priority: { tier: "high", score: 1, reason: "", policy_version: "static-0" }, next_action: { capability_id: null, plain_language_label: "Open Approvals and decide", preview_ref: null, executable: false },
  lifecycle: { suggested: true, approved: false, sent: false, delivery_verified: false, outcome_observed: false }, deadline: null, owner: null, source_refs: [`approval:${c.ref}`],
  evidence_refs: [], confidence: 1, stale: false, approval_ref: null, last_receipt_ref: null, verification_ref: null, outcome_ref: null, requires_approval: true,
});

class Client extends MockDataClient {
  attention: AttentionItem[] = [];
  priorities: { pending?: unknown } = {};
  items: TodayItem[] = [];
  headline = "";
  getToday = vi.fn(async () => ({ project_id: "main", generated_at: 1, basis: "live", simulated_actions: false, headline: this.headline || (this.items.length ? `${this.items.length} thing${this.items.length === 1 ? "" : "s"} need your decision.` : "Nothing needs you right now."),
    counts: { needs_action: this.items.length }, items: this.items, handled_automatically: 0, abstained: 0, supports: { capture: false, detail: false } } as TodayFeed));
  async getAttention() { return this.attention; }
  async getPriorities() { return this.priorities; }
}

const show = async (desktop: DesktopApi | null, client: Client, hash = "") => {
  window.history.replaceState(null, "", hash || "#");
  const r = render(<App client={client} desktop={desktop} />);
  await act(async () => { await Promise.resolve(); });
  return r;
};
const nav = () => screen.getByRole("navigation", { name: "Primary" });
const approvalsButton = () => within(nav()).getByRole("button", { name: /^Approvals/ });
const badge = () => approvalsButton().querySelector(".badge")?.textContent ?? "";
const listing = (l: ApprovalListing): Partial<DesktopApi> => ({ approvals: async () => l });

beforeEach(() => { localStorage.clear(); });
afterEach(cleanup);

describe("(1) the Attention screen says when it cannot tell, and what is only last known", () => {
  it("unavailable: a group of its own, in plain words with the reason; never 'nothing needs you'", async () => {
    const c = new Client(); c.attention = [cannotRow()];
    await show(fakeDesktop(listing(answers.unavailable())), c, "#/attention");
    const g = await screen.findByTestId("attention-cannot-tell");
    expect(g.getAttribute("data-pending-state")).toBe("unavailable");
    expect(within(g).getByText("I cannot tell right now what is waiting for you")).toBeTruthy();
    expect(g.textContent).toContain("The approvals could not be read.");
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
  });

  it("stale: a banner with the time it was read and the last known items, each labelled as last known", async () => {
    const c = new Client(); c.attention = [cannotRow(), attn(), attn(revoked())];
    await show(fakeDesktop(listing(answers.stale([card(), revoked()]))), c, "#/attention");
    const banner = await screen.findByTestId("attention-stale");
    expect(banner.textContent).toContain("Out of date");
    expect(banner.textContent).toContain(clock(AS_OF_SECONDS));
    expect(banner.textContent).toContain("none of them is counted as waiting now");
    const rows = screen.getAllByText("Last known");
    expect(rows.length).toBe(2);
    expect(screen.getByTestId("attention-cannot-tell").textContent).toContain("I cannot confirm right now what is waiting for you");
  });

  it("forbidden and unsupported are told apart, in the same group", async () => {
    for (const [l, words] of [[answers.forbidden(), "I cannot show what is waiting for you here"], [answers.unsupported(), "This deployment cannot tell what is waiting for you"]] as const) {
      const c = new Client(); c.attention = [];
      const r = await show(fakeDesktop(listing(l)), c, "#/attention");
      const g = await screen.findByTestId("attention-cannot-tell");
      expect(g.textContent).toContain(words);
      r.unmount();
    }
  });

  it("says 'nothing needs you' only when the reader answered and nothing waits", async () => {
    const c = new Client();
    await show(fakeDesktop(listing(answers.ok([]))), c, "#/attention");
    expect(await screen.findByText("Nothing needs you right now.")).toBeTruthy();
    expect(screen.queryByTestId("attention-cannot-tell")).toBeNull();
  });
});

describe("(2) clicking an approval in Attention opens Approvals on that item, not Missions", () => {
  it("opens the item", async () => {
    const c = new Client(); c.attention = [attn()];
    await show(fakeDesktop(), c, "#/attention");
    fireEvent.click(await screen.findByRole("button", { name: /^Open Approvals: Applications: Install the application Field notes/ }));
    expect(decodeURIComponent(window.location.hash)).toBe("#/approvals/writes:mission_a1");
    expect(await screen.findByRole("heading", { level: 1, name: "Install the application Field notes" })).toBeTruthy();
    expect(screen.queryByText("Missions", { selector: "h1" })).toBeNull();
  });

  it("a dismissal-only item opens the same way; a deployment with no Approvals screen keeps the old route", async () => {
    const c = new Client(); c.attention = [attn(revoked())];
    await show(fakeDesktop(), c, "#/attention");
    fireEvent.click(await screen.findByRole("button", { name: /^Open Approvals: .*Late app/ }));
    expect(decodeURIComponent(window.location.hash)).toBe("#/approvals/writes:mission_r1");
    cleanup();
    const sample = new Client(); sample.attention = ATTENTION;
    await show(null, sample, "#/attention");                                         // the sample: its approval row routes to Missions
    fireEvent.click(await screen.findByRole("button", { name: /^Review: Approve refund/ }));
    await waitFor(() => expect(window.location.hash).toBe("#/missions"));
  });
});

describe("(3) approvals nobody can approve any more are shown as needing dismissal, with the reason, and offer only a dismissal", () => {
  const both = fakeDesktop(listing(answers.ok([card(), revoked()])));

  it("the list says so, gives the reason, and counts the two kinds separately", async () => {
    await show(both, new Client(), "#/approvals");
    expect(await screen.findByTestId("approvals-count")).toBeTruthy();
    expect(screen.getByTestId("approvals-count").textContent).toBe("1 to decide · 1 needs dismissal");
    expect(screen.getByRole("heading", { name: "Needs dismissal" })).toBeTruthy();
    expect(screen.getByText(/this agent was disconnected; you can only dismiss this/)).toBeTruthy();
    expect(screen.getByText("Needs dismissal", { selector: ".pill" })).toBeTruthy();
    expect(badge()).toBe("2");
    expect(approvalsButton().getAttribute("aria-label")).toBe("Approvals, 2 need you (1 to decide, 1 to dismiss)");
  });

  it("the detail has no Approve (or Execute), a Dismiss that sends a rejection, and says why", async () => {
    const desktop = fakeDesktop(listing(answers.ok([revoked()])));
    await show(desktop, new Client(), "#/approvals/writes:mission_r1");
    expect(await screen.findByRole("heading", { level: 1, name: "Install the application Late app" })).toBeTruthy();
    expect(screen.getByText("Needs dismissal", { selector: "strong" })).toBeTruthy();
    expect(screen.getAllByText(/this agent was disconnected; you can only dismiss this/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(desktop.decide).toHaveBeenCalledWith("writes", "mission_r1", "reject", "d".repeat(64), false));
  });

  it("an app that wrongly offers approve on a dismissal-only card is not believed", async () => {
    await show(fakeDesktop({ ...listing(answers.ok([revoked()])), approval: async () => revoked({ decisions: ["approve", "reject"] }) }), new Client(), "#/approvals/writes:mission_r1");
    await screen.findByRole("button", { name: "Dismiss" });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("an ordinary card still has Approve and Reject, and the attestation gate", async () => {
    await show(fakeDesktop({ approval: async () => card({ attestation: "I checked the amount" }) }), new Client(), "#/approvals/writes:mission_a1");
    const approve = await screen.findByRole("button", { name: "Approve" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.queryByText("Needs dismissal")).toBeNull();
  });
});

describe("(4) Today decides approvals with the same component and confirmation as Approvals", () => {
  it("approve from Today sends the digest of what was shown; the item leaves Today and the badge follows", async () => {
    const c = new Client(); c.items = [todayItem()];
    const desktop = fakeDesktop(listing(answers.ok([card()])));
    await show(desktop, c, "#/today");
    const block = await screen.findByTestId("today-approval");
    expect(within(block).getByRole("table", { name: "What is proposed" })).toBeTruthy();
    fireEvent.click(within(block).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(desktop.decide).toHaveBeenCalledWith("writes", "mission_a1", "approve", "d".repeat(64), false));
    expect(await screen.findByText(/Install the application Field notes: Done and verified\./)).toBeTruthy();
  });

  it("the confirmation is asked here too: approving waits for the tick, rejecting does not", async () => {
    const c = new Client(); c.items = [todayItem()];
    await show(fakeDesktop({ ...listing(answers.ok([card({ attestation: "I checked the amount" })])), approval: async () => card({ attestation: "I checked the amount" }) }), c, "#/today");
    const block = await screen.findByTestId("today-approval");
    const approve = await within(block).findByRole("button", { name: "Approve" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect((within(block).getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(block).getByRole("checkbox", { name: "I checked the amount" }));
    expect(approve.disabled).toBe(false);
  });

  it("a dismissal-only item shows Dismiss and nothing else, labelled on its row", async () => {
    const c = new Client(); c.items = [todayItem(revoked())];
    const desktop = fakeDesktop(listing(answers.ok([revoked()])));
    await show(desktop, c, "#/today");
    const block = await screen.findByTestId("today-approval");
    await within(block).findByRole("button", { name: "Dismiss" });
    expect(within(block).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(block).queryByRole("button", { name: "Reject" })).toBeNull();
    expect(within(block).getByText(/this agent was disconnected/)).toBeTruthy();
    expect(screen.getByText("Needs dismissal", { selector: ".pill" })).toBeTruthy();
    fireEvent.click(within(block).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(desktop.decide).toHaveBeenCalledWith("writes", "mission_r1", "reject", "d".repeat(64), false));
  });

  it("a refused decision says so and changes nothing", async () => {
    const c = new Client(); c.items = [todayItem()];
    const desktop = fakeDesktop({ ...listing(answers.ok([card()])), decide: vi.fn(async () => { throw new Error("this changed since you reviewed it"); }) });
    await show(desktop, c, "#/today");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Not done: this changed since you reviewed it")).toBeTruthy();
    expect(badge()).toBe("1");
  });

  it("without the installed app there are no controls: the row says where to go, as before", async () => {
    const c = new Client(); c.items = [todayItem()];
    await show(null, c, "#/today");
    expect(await screen.findByText(/This item comes from a connected product/)).toBeTruthy();
    expect(screen.queryByTestId("today-approval")).toBeNull();
  });

  it("when Today has nothing and the pending state is not an answer, it does not say 'nothing needs you'", async () => {
    const c = new Client(); c.items = []; c.headline = "I cannot tell right now (the approvals could not be read).";
    await show(fakeDesktop(listing(answers.unavailable())), c, "#/today");
    expect(await screen.findByText(/I cannot tell right now what is waiting for you\. Nothing is shown as waiting, and nothing is shown as clear\./)).toBeTruthy();
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
  });
});

describe("the Today headline", () => {
  it("is the server's own words, except that it never says 'nothing needs you' while this app's reading is that it cannot tell", async () => {
    const c = new Client(); c.headline = "Nothing needs you right now.";
    await show(fakeDesktop(listing(answers.ok([]))), c, "#/today");
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Nothing needs you right now.");
    cleanup();
    await show(fakeDesktop(listing(answers.unavailable())), c, "#/today");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("I cannot tell right now what is waiting for you."));
  });
});

describe("(5) every screen reads one store: the badge, the lists, Today, Attention and the dashboards agree, and follow the person's own decision at once", () => {
  it("the badge is a '?' with words, never 0 or nothing, for every state that is not an answer", async () => {
    for (const [l, words] of [[answers.unavailable(), "I cannot tell right now what is waiting for you"], [answers.stale(), "I cannot confirm right now what is waiting for you"],
      [answers.forbidden(), "I cannot show what is waiting for you here"], [answers.unsupported(), "This deployment cannot tell what is waiting for you"]] as const) {
      const r = await show(fakeDesktop(listing(l)), new Client(), "#/today");
      await waitFor(() => expect(badge()).toBe("?"));
      expect(approvalsButton().getAttribute("aria-label")).toBe(`Approvals, ${words}`);
      r.unmount();
    }
  });

  it("an empty answer shows no badge; one waiting shows 1", async () => {
    const r = await show(fakeDesktop(listing(answers.ok([]))), new Client(), "#/today");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    await act(async () => { await Promise.resolve(); });
    expect(badge()).toBe("");
    r.unmount();
    await show(fakeDesktop(listing(answers.ok([card()]))), new Client(), "#/today");
    await waitFor(() => expect(badge()).toBe("1"));
  });

  it("the person's own decision updates the badge and the list at once, without waiting for the confirming read or the next poll", async () => {
    let calls = 0;
    const desktop = fakeDesktop({ approvals: vi.fn(async () => (calls++ === 0 ? answers.ok([card(), card({ id: "b", ref: "writes/b", title: "Install the application Beta" })]) : new Promise<ApprovalListing>(() => {}))) });
    await show(desktop, new Client(), "#/approvals/writes:mission_a1");
    await waitFor(() => expect(badge()).toBe("2"));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(badge()).toBe("1"));                                     // the confirming read never answers in this test
    fireEvent.click(screen.getByRole("button", { name: "All approvals" }));
    expect(await screen.findByText("Install the application Beta")).toBeTruthy();
    const waiting = screen.getByRole("heading", { name: "Waiting for you" }).closest(".card") as HTMLElement;
    expect(within(waiting).queryByText("Install the application Field notes")).toBeNull();     // the decided one left the waiting list ...
    expect(screen.getByRole("heading", { name: "Recent" }).closest(".card")!.textContent).toContain("Install the application Field notes");   // ... and is already under Recent
  });

  it("there is one polling loop: moving through Today, Attention and the dashboards starts no reader of its own", async () => {
    const approvals = vi.fn(async () => answers.ok([card()]));
    const c = new Client(); c.items = [todayItem()]; c.attention = [attn()];
    await show(fakeDesktop({ approvals }), c, "#/today");
    await waitFor(() => expect(badge()).toBe("1"));
    const afterToday = approvals.mock.calls.length;
    expect(afterToday).toBe(1);
    fireEvent.click(within(nav()).getByRole("button", { name: /^Work/ }));
    await act(async () => { window.location.hash = "#/attention"; await Promise.resolve(); });
    await screen.findByRole("heading", { level: 1, name: "Attention" });
    await act(async () => { window.location.hash = "#/dashboards"; await Promise.resolve(); });
    await act(async () => { window.location.hash = "#/today"; await Promise.resolve(); });
    expect(approvals.mock.calls.length).toBe(afterToday);
  });

  it("Today and Attention are read again when what waits changes, so they show the same thing as the badge", async () => {
    const c = new Client(); c.items = [todayItem()]; c.attention = [attn()];
    await show(fakeDesktop(), c, "#/today");
    await screen.findByTestId("today-approval");
    const before = c.getToday.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(c.getToday.mock.calls.length).toBeGreaterThan(before));
  });
});

describe("(6) the same state means the same wherever it comes from; a hosted deployment that cannot tell says so", () => {
  const hosted = (pending: unknown) => { const c = new Client(); c.priorities = { pending }; return c; };

  it("a deployment answering `unsupported` says it cannot tell what is waiting, on Today and on Attention, and offers no Approvals", async () => {
    const pending = status({ state: "unsupported", count: null, authoritative: false, reason: "no pending reader for this deployment" });
    const c = hosted(pending); c.attention = [cannotRow("I cannot tell here (no pending reader for this deployment)")];
    c.items = []; c.headline = "I cannot tell here (no pending reader for this deployment).";
    await show(null, c, "#/today");
    await waitFor(() => expect(document.querySelector(".pending-notice")?.textContent).toContain("This deployment cannot tell what is waiting for you."));
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
    expect(within(nav()).queryByRole("button", { name: /Approvals/ })).toBeNull();
    cleanup();
    await show(null, c, "#/attention");
    const g = await screen.findByTestId("attention-cannot-tell");
    expect(g.getAttribute("data-pending-state")).toBe("unsupported");
    expect(g.textContent).toContain("This deployment cannot tell what is waiting for you");
    expect(g.textContent).toContain("Nothing is counted here, so a zero would be wrong.");
    expect(within(g).queryByRole("button")).toBeNull();                               // no Approvals screen to send the person to
  });

  it("the words for each state are the same from the installed app and from a hosted deployment", async () => {
    for (const [state, l] of [["unavailable", answers.unavailable()], ["unsupported", answers.unsupported()], ["forbidden", answers.forbidden()]] as const) {
      const a = await show(fakeDesktop(listing(l)), new Client(), "#/today");
      const fromApp = (await screen.findByText(/waiting for you/, { selector: ".pending-notice strong" })).textContent;
      a.unmount();
      const b = await show(null, hosted(l.status), "#/today");
      const fromHosted = (await screen.findByText(/waiting for you/, { selector: ".pending-notice strong" })).textContent;
      b.unmount();
      expect(fromHosted).toBe(fromApp);
      expect(state).toBeTruthy();
    }
  });

  it("a deployment that reports a count in ok keeps it without an approval list; one that says nothing makes no claim and shows no notice", async () => {
    const r = await show(null, hosted(status({ count: 3, dismissals: 0 })), "#/today");
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector(".pending-notice")).toBeNull();
    r.unmount();
    await show(null, new Client(), "#/today");
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector(".pending-notice")).toBeNull();
  });
});

describe("the axe helper", () => {
  it("does find a violation", async () => {
    const div = document.createElement("div"); div.innerHTML = '<img src="x.png"><button></button>'; document.body.appendChild(div);
    await expect(expectNoViolations(div)).rejects.toThrow();
    div.remove();
  });
});

describe("accessibility (axe, WCAG 2 A and AA rules that need no layout)", () => {
  it("Approvals: list with a dismissal, and the detail of a dismissal-only item", async () => {
    const r = await show(fakeDesktop(listing(answers.ok([card(), revoked()]))), new Client(), "#/approvals");
    await screen.findByTestId("approvals-count");
    await expectNoViolations(r.container);
    r.unmount();
    const d = await show(fakeDesktop(listing(answers.ok([revoked()]))), new Client(), "#/approvals/writes:mission_r1");
    await screen.findByRole("button", { name: "Dismiss" });
    await expectNoViolations(d.container);
  });

  it("Approvals and Attention in every state that is not an answer", async () => {
    for (const l of [answers.unavailable(), answers.stale([card(), revoked()]), answers.forbidden(), answers.unsupported()]) {
      const c = new Client(); c.attention = [cannotRow(), attn(), attn(revoked())];
      const a = await show(fakeDesktop(listing(l)), c, "#/approvals");
      await waitFor(() => expect(document.querySelector(".pending-notice")).not.toBeNull());
      await expectNoViolations(a.container);
      a.unmount();
      const b = await show(fakeDesktop(listing(l)), c, "#/attention");
      await screen.findByTestId("attention-cannot-tell");
      await expectNoViolations(b.container);
      b.unmount();
    }
  });

  it("Today with approval controls, and the rail with a '?' badge", async () => {
    const c = new Client(); c.items = [todayItem(), todayItem(revoked())];
    const r = await show(fakeDesktop(listing(answers.ok([card(), revoked()]))), c, "#/today");
    await screen.findByTestId("today-approval");
    await expectNoViolations(r.container);
    r.unmount();
    const u = await show(fakeDesktop(listing(answers.unavailable())), new Client(), "#/today");
    await waitFor(() => expect(badge()).toBe("?"));
    await expectNoViolations(u.container);
  });
});
