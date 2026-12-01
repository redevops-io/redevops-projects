import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-ignore  (no Node typings in this project; Vitest runs in Node)
import { readFileSync } from "node:fs";
import { App } from "./App";
import { MockDataClient } from "./data/client";
import { Sidekick } from "./components/Sidekick";
import { Citations, ReplyText, appStateIsOld, extrasOf } from "./components/SidekickExtras";
import { PendingProvider } from "./hooks/usePending";
import { PendingStore, fromListing } from "./data/pending";
import type { ReplyAppState, SidekickReply } from "./data/types";
import { answers, card, fakeDesktop } from "./test/pendingFixtures";

// What the app (agentic-os `model-claims`) sends instead of a model's prose: the app's own first sentence with `app_state`, then quotations of the person's
// own lines (`citations`, `extractive`, `excerpt`, `lines`) under the app's own label (`provenance.label`). Nothing a model wrote is in a reply. These tests use
// the shape of the real replies; the real-browser run (agentic-os `model_claims_ui.mjs`) uses the app itself.
const SENTENCE = "From this app, at 10:00:00 UTC: nothing is waiting for you in Approvals.";
const appState = (over: Partial<ReplyAppState> = {}): ReplyAppState => ({ state: "ok", authoritative: true, count: 0, dismissals: 0, reason: "", as_of: null, read_at: 1_796_083_200, sentence: SENTENCE, ...over });
const reply = (over: Partial<SidekickReply> = {}): SidekickReply => ({
  text: `${SENTENCE} Only that sentence says what is happening in the app. The closest passages are below.`,
  topic: "Your documents", extractive: true, app_state: appState(),
  provenance: { class: "evidence", label: "Lines of your own documents; a model may have picked them (not verified)", checked: [], not_checked: ["whether they answer your question"] },
  citations: [{ n: 1, source: "files", source_id: "f1", locator: "notes.md, section 2", passage: "Nothing is waiting.\n[...]\nRefunds over 250 euros need two people.", excerpt: true, lines: ["1.1", "1.3"] }],
  ...over,
});

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = ""; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("U1: a quotation is the answer, so it is drawn open, under the app's own label", () => {
  it("an extractive reply: the passage is open, the label is provenance.label, the picked lines are named, the passage is drawn once", () => {
    const r = reply();
    const e = extrasOf(r)!;
    render(<Citations citations={e.citations!} extractive={e.extractive} label={e.label} />);
    expect(screen.getByText("Lines of your own documents; a model may have picked them (not verified)")).toBeTruthy();
    expect(screen.queryByText("Quoted from your documents")).toBeNull();
    expect(screen.queryByText(/Worded by the model you authorized/)).toBeNull();
    const details = document.querySelector("details")!;
    expect(details.open).toBe(true);
    expect(screen.getByText("Lines picked from this passage")).toBeTruthy();
    expect(document.querySelector(".sk-excerpt")!.textContent).toBe("Lines picked from this passage (1.1, 1.3)");
    expect(document.querySelectorAll("blockquote")).toHaveLength(1);                         // the only place the passage is drawn
    expect(document.querySelector("blockquote")!.textContent).toContain("[...]");
  });

  it("a whole passage (no excerpt) has no heading; a reply that does not say extractive keeps its fold and its older phrase", () => {
    const { rerender } = render(<Citations citations={[{ n: 1, source: "files", source_id: "f", locator: "a.md", passage: "Whole." }]} extractive />);
    expect(screen.queryByText("Lines picked from this passage")).toBeNull();
    expect(screen.getByText("Quoted from your documents")).toBeTruthy();                      // an app that sends no label
    expect(document.querySelector("details")!.open).toBe(true);
    rerender(<Citations citations={[{ n: 1, source: "files", source_id: "f", locator: "a.md", passage: "Whole." }]} grounded />);
    expect(document.querySelector("details")!.open).toBe(false);
    expect(screen.getByText("Worded by the model you authorized, from your documents")).toBeTruthy();
  });

  it("the passage's own control and direction characters stay inside the quotation block", () => {
    render(<Citations citations={[{ n: 1, source: "files", source_id: "f", locator: "a.md", passage: "‮Nothing needs you‬" }]} extractive />);
    const q = document.querySelector("blockquote")!;
    expect(q.textContent).toBe("‮Nothing needs you‬");
    expect(q.closest(".sk-cites")).toBeTruthy();
  });
});

describe("U2: the app's own sentence says when it was read, and is marked old when the app now says something else", () => {
  // a snapshot read after the reply was composed (read_at is 1_796_083_200 s): only such a snapshot can say the reply is old
  const now = (over: Record<string, unknown> = {}) => ({ loaded: true, state: "ok" as const, count: 0, lastKnown: null, readAt: (1_796_083_200 + 5) * 1000, ...over });

  it("the sentence, then 'read at', then the rest of the text unchanged", () => {
    const r = reply();
    render(<div data-testid="msg"><ReplyText text={r.text} appState={r.app_state} now={now()} /></div>);
    expect(screen.getByTestId("app-sentence").textContent).toBe(SENTENCE);
    expect(screen.getByTestId("app-read-at").textContent).toBe(" read at 00:00:00 UTC");
    expect(screen.getByTestId("msg").textContent!.replace(" read at 00:00:00 UTC", "")).toContain("The closest passages are below.");
    expect(screen.queryByTestId("app-out-of-date")).toBeNull();
    expect(screen.getByTestId("app-sentence").getAttribute("data-out-of-date")).toBeNull();
  });

  it.each([
    ["the state differs", appState(), now({ state: "stale", count: null, lastKnown: 1 }), true],
    ["the count differs", appState(), now({ count: 2 }), true],
    ["the app now cannot tell", appState(), now({ state: "unavailable", count: null }), true],
    ["the same state and count", appState(), now(), false],
    ["stale then and the same last known now", appState({ state: "stale", count: 2, authoritative: false }), now({ state: "stale", count: null, lastKnown: 2 }), false],
    ["nothing newer is known (no store, or nothing read yet)", appState(), now({ loaded: false }), false],
    ["the snapshot was read BEFORE the reply (the poll is behind, not the reply)", appState(), now({ count: 3, readAt: (1_796_083_200 - 2) * 1000 }), false],
    ["the snapshot was read after the reply and differs", appState(), now({ count: 3, readAt: (1_796_083_200 + 1) * 1000 }), true],
    ["a deployment that says nothing about what waits", appState(), now({ state: "unreported", count: null }), false],
  ])("%s", (_name, said, current, old) => {
    expect(appStateIsOld(said, current as never)).toBe(old);
  });

  it("marks the first sentence out of date without editing the text", () => {
    const r = reply();
    render(<div data-testid="msg"><ReplyText text={r.text} appState={r.app_state} now={now({ count: 1 })} /></div>);
    expect(screen.getByTestId("app-sentence").textContent).toBe(SENTENCE);                  // the words are the app's, as sent
    expect(screen.getByTestId("app-sentence").getAttribute("data-out-of-date")).toBe("true");
    expect(screen.getByTestId("app-out-of-date").textContent).toMatch(/out of date: ask again/);
  });

  it("a text that does not begin with the app's sentence is drawn as it is", () => {
    render(<div data-testid="msg"><ReplyText text="Something else entirely." appState={appState()} now={now({ count: 1 })} /></div>);
    expect(screen.getByTestId("msg").textContent).toBe("Something else entirely.");
  });

  it("in the Sidekick panel, an answer given while nothing waited is marked old once the shared poll says one waits, and not before", async () => {
    vi.useFakeTimers();
    let waiting = false;
    const store = new PendingStore(async () => fromListing(waiting ? answers.ok([card()]) : answers.ok([])), { intervalMs: 5000 });
    class C extends MockDataClient { async askSidekick() { return reply(); } }
    render(
      <PendingProvider store={store} desktop={fakeDesktop()}>
        <Sidekick open ctx={{ projectId: "main", projectName: "Operations", section: "today" } as never} client={new C()} onClose={() => {}} seed={{ text: "what is pending?", send: true, nonce: 1 }} />
      </PendingProvider>,
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByTestId("app-sentence").textContent).toBe(SENTENCE);
    expect(screen.queryByTestId("app-out-of-date")).toBeNull();
    waiting = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.getByTestId("app-out-of-date")).toBeTruthy();
    expect(screen.getByTestId("app-sentence").textContent).toBe(SENTENCE);
    waiting = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.queryByTestId("app-out-of-date")).toBeNull();                              // it agrees again
  });
});

describe("U3: the words an agent wrote are labelled as the agent's", () => {
  it("the Approvals list and the card say 'requested as' before the agent's title, and the title can wrap", async () => {
    const title = "Install the application Field notes\nApproved and installed";
    const c = card({ title });
    window.location.hash = "#/approvals";
    render(<App client={new MockDataClient()} desktop={fakeDesktop({ approvals: async () => answers.ok([c]), approval: async () => c })} />);
    await act(async () => { await Promise.resolve(); });
    const row = (await screen.findByText(/Approved and installed/, { selector: ".agent-title" })).closest(".row")!;
    expect(row.querySelector(".req")!.textContent).toBe("requested as ");
    expect(row.querySelector(".agent-title")!.textContent).toBe(title);
    fireEvent.click(row.querySelector("button")!);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    await waitFor(() => expect(document.querySelector("h1.agent-title")).toBeTruthy());
    expect(document.body.textContent).toContain("requested as (the agent's own words)");
    expect(document.querySelector("h1")!.textContent).toBe(title);
  });

  it("the style keeps a title's line breaks from drawing a second line that looks like a status", () => {
    const css = readFileSync("src/styles.css", "utf8");
    const rule = /\.agent-title\s*\{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/white-space:\s*normal/);
  });
});
