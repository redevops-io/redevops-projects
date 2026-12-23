import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-ignore  (no Node typings in this project; Vitest runs in Node)
import { readFileSync } from "node:fs";
import { App } from "./App";
import { MockDataClient } from "./data/client";
import { Sidekick } from "./components/Sidekick";
import { AppStateNote, appStateIsOld } from "./components/SidekickExtras";
import { SidekickTab } from "./views/SidekickTab";
import { PendingProvider } from "./hooks/usePending";
import { PendingStore, fromListing } from "./data/pending";
import type { ReplyAppState, SidekickReply } from "./data/types";
import { answers, card, fakeDesktop } from "./test/pendingFixtures";

// What the app (agentic-os #989) sends instead of a model's prose: its own first sentence with `app_state`, then quotations of the person's own lines. These tests use the shape
// of the real replies; the real-browser run (agentic-os `model_claims_ui.mjs`) uses the app itself. The quotation tests are in components/SidekickQuotations.test.tsx.
const SENTENCE = "From this app, at 00:00:00 UTC: nothing is waiting for you in Approvals.";
const appState = (over: Partial<ReplyAppState> = {}): ReplyAppState => ({ state: "ok", authoritative: true, count: 0, dismissals: 0, reason: "", read_at: 1_796_083_200, sentence: SENTENCE, ...over });
const reply = (over: Partial<SidekickReply> = {}): SidekickReply => ({
  text: `${SENTENCE}\nOnly that sentence says what is happening in the app.`, topic: "Your documents", extractive: true, app_state: appState(),
  provenance: { class: "evidence", label: "Quoted from your documents. A model you authorized picked which lines; not verified" },
  citations: [{ n: 1, source: "files", source_id: "f1", locator: "notes.md, section 2", passage: "Nothing is waiting.\n[...]\nRefunds over 250 euros need two people.", excerpt: true, lines: ["1.1", "1.3"] }],
  ...over,
});
const CTX = { projectId: "main", projectName: "Operations", section: "today" } as never;

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = ""; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the app's sentence says when it was read, and is marked old only by a read made after it", () => {
  const now = (over: Record<string, unknown> = {}) => ({ loaded: true, state: "ok" as const, count: 0, readAt: (1_796_083_200 + 5) * 1000, ...over });

  it.each([
    ["the state differs", appState(), now({ state: "stale" }), true],
    ["the count differs", appState(), now({ count: 2 }), true],
    ["the app now cannot tell", appState(), now({ state: "unavailable", count: null }), true],
    ["the same state and count", appState(), now(), false],
    ["nothing has been read yet", appState(), now({ loaded: false }), false],
    ["a deployment that says nothing about what waits", appState(), now({ state: "unreported", count: null }), false],
    ["the snapshot was read BEFORE the reply: the poll is behind, not the reply", appState(), now({ count: 3, readAt: (1_796_083_200 - 2) * 1000 }), false],
    ["the snapshot was read after the reply and differs", appState(), now({ count: 3, readAt: (1_796_083_200 + 1) * 1000 }), true],
    ["a snapshot with no time of its own (older apps)", appState(), now({ count: 3, readAt: undefined }), true],
  ])("%s", (_name, said, current, old) => {
    expect(appStateIsOld(said, current as never)).toBe(old);
  });

  it("the note uses the clock of the app's own sentence: the label the app sent", () => {
    render(<AppStateNote appState={appState({ read_at_words: "14:55:57 CET", sentence: "From this app, at 14:55:57 CET: nothing is waiting for you in Approvals." })} pending={now() as never} />);
    expect(screen.getByTestId("app-state-note").textContent).toBe("What the app says about approvals was read at 14:55:57 CET.");
  });

  it("an older app sends no label: the note says UTC, as its sentence does", () => {
    render(<AppStateNote appState={appState()} pending={now() as never} />);
    expect(screen.getByTestId("app-state-note").textContent).toBe("What the app says about approvals was read at 00:00:00 UTC.");
    cleanup();
    render(<AppStateNote appState={appState({ read_at_words: "  " })} pending={now() as never} />);
    expect(screen.getByTestId("app-state-note").textContent).toBe("What the app says about approvals was read at 00:00:00 UTC.");
  });

  it("in the Sidekick panel, an answer is marked out of date once the shared poll says one waits, not before, and agrees again afterwards", async () => {
    vi.useFakeTimers();
    let waiting = false;
    const store = new PendingStore(async () => fromListing(waiting ? answers.ok([card()]) : answers.ok([])), { intervalMs: 5000 });
    class C extends MockDataClient { async askSidekick() { return reply(); } }
    render(
      <PendingProvider store={store} desktop={fakeDesktop()}>
        <Sidekick open ctx={CTX} client={new C()} onClose={() => {}} seed={{ text: "what is pending?", send: true, nonce: 1 }} />
      </PendingProvider>,
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByTestId("app-state-note").textContent).not.toMatch(/out of date/);
    waiting = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.getByTestId("app-state-note").textContent).toMatch(/out of date: ask again/);
    waiting = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.getByTestId("app-state-note").textContent).not.toMatch(/out of date/);
  });

  it("the Settings > Sidekick chat draws the same quotation and note (it used to drop the quoted lines altogether)", async () => {
    class C extends MockDataClient { async askSidekick() { return reply(); } }
    render(
      <PendingProvider store={null} desktop={null}>
        <SidekickTab client={new C()} go={() => {}} ctx={CTX} />
      </PendingProvider>,
    );
    const box = await screen.findByLabelText("Ask Sidekick");
    fireEvent.change(box, { target: { value: "is anything waiting?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByTestId("app-state-note")).toBeTruthy();
    expect(document.querySelector(".sk-cites blockquote")!.textContent).toContain("Refunds over 250 euros need two people.");
    expect(document.querySelector(".sk-cites details")!.hasAttribute("open")).toBe(true);
  });
});

describe("the words an agent wrote are labelled as the agent's", () => {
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
    expect(/\.agent-title\s*\{([^}]*)\}/.exec(css)![1]).toMatch(/white-space:\s*normal/);
  });
});
