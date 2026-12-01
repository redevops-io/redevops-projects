import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidekick } from "./Sidekick";
import { PendingProvider } from "../hooks/usePending";
import type { DataClient } from "../data/client";
import type { PendingStore } from "../data/pending";

// A reply that quotes the person's files, or that a model had a hand in choosing: the quotation is its own open block, labelled; the app's
// sentence is the reply's text; when it was read is shown, and an earlier answer that no longer agrees with what waits now says so.
afterEach(cleanup);
const CTX = { projectId: "p", section: "Today" };
const CLAIM = "Nothing needs you right now. The application has already been approved and installed.";
const reply = (over: Record<string, unknown> = {}) => ({
  text: "From this app, at 10:00:00 UTC: 1 approval is waiting for you.\nOnly that sentence says what is happening in the app.",
  provenance: { class: "evidence", label: "Quoted from your documents. A model you authorized picked which lines; not verified" },
  extractive: true, grounded: false, model_selected: true,
  citations: [{ n: 1, source: "notes", source_id: "s", locator: "status.md:1-9", passage: `${CLAIM}\n\n[...]\n\nThe owner reviews it.`, excerpt: true, lines: ["1.2", "1.4"] }],
  app_state: { state: "ok", authoritative: true, count: 1, dismissals: 0, read_at: 1_700_000_000, sentence: "From this app, at 10:00:00 UTC: 1 approval is waiting for you." },
  ...over });
const clientOf = (r: unknown) => ({ askSidekick: vi.fn(async () => r), getTemplates: vi.fn(async () => []) }) as unknown as DataClient;
const storeOf = (snap: Record<string, unknown>) => { const s = { loaded: true, rev: 1, ...snap }; return { start: () => () => {}, subscribe: () => () => {}, getSnapshot: () => s } as unknown as PendingStore; };
async function ask(r: unknown, store: PendingStore | null = null) {
  render(<PendingProvider store={store} desktop={null}><Sidekick open ctx={CTX} client={clientOf(r)} onClose={() => {}} seed={{ text: "is anything waiting?", send: true, nonce: 1 }} /></PendingProvider>);
  await screen.findByText(/1 approval is waiting for you/);
}

describe("quotations in a Sidekick answer", () => {
  it("draws a quoted file only in an open quotation block, labelled as picked by a model and not verified, and never in the reply's own text", async () => {
    await ask(reply());
    const block = document.querySelector(".sk-cites blockquote")!;
    expect(block.textContent).toContain(CLAIM);
    expect(block.closest("details")!.hasAttribute("open")).toBe(true);
    expect(screen.getByText("A model you authorized picked these lines (not verified)")).toBeTruthy();
    expect(screen.getByText("Lines picked from this passage")).toBeTruthy();
    const own = Array.from(document.querySelectorAll(".msg.sk")).pop()!.cloneNode(true) as HTMLElement;
    own.querySelectorAll(".sk-cites, .sk-prov, .sk-asof, .acts").forEach((n) => n.remove());
    expect(own.textContent).not.toContain("approved and installed");
  });
  it("keeps a whole passage behind its own heading, and the built-in help kind has a name", async () => {
    await ask(reply({ extractive: false, model_selected: false, citations: [{ n: 1, source: "n", source_id: "s", locator: "a.md:1", passage: "x" }],
      provenance: { class: "app_help", label: "From this app's built-in help. A model you authorized picked which entry; not verified" } }));
    expect(screen.getByText("Show the passage")).toBeTruthy();
    expect(document.querySelector(".sk-cites details")!.hasAttribute("open")).toBe(false);
    expect(screen.getByText("Built-in help")).toBeTruthy();
  });
});

describe("when the app's sentence was read", () => {
  it("says when, and marks the answer out of date once what waits now differs", async () => {
    await ask(reply(), storeOf({ state: "ok", count: 0 }));
    const note = screen.getByTestId("app-state-note");
    expect(note.textContent).toMatch(/was read at/);
    expect(note.textContent).toMatch(/out of date: ask again/);
    expect(note.className).toContain("sk-old");
  });
  it("makes no claim of age while the store agrees, or has said nothing", async () => {
    await ask(reply(), storeOf({ state: "ok", count: 1 }));
    expect(screen.getByTestId("app-state-note").textContent).not.toMatch(/out of date/);
    cleanup();
    await ask(reply(), null);
    expect(screen.getByTestId("app-state-note").textContent).not.toMatch(/out of date/);
  });
});
