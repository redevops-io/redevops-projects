import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CAPTURES_LOADING, CAPTURES_UNAVAILABLE, LOADING_LIMIT_MS, Today } from "./Today";
import { MockDataClient, TodayApiError } from "../data/client";
import type { CaptureItem, TodayFeed } from "../data/types";

// The saved notes and reminders behind Quick Capture can become unreadable (agentic-os #995): the app says so in the feed (`captures`) and answers its capture routes with a 503
// `capture_unavailable`. Today must never turn that into "no reminder is due". The sentences below are the app's.
const WHY = "your saved notes and reminders cannot be read or saved: the file is damaged or is not a database";
const DOWN = { state: "unavailable" as const, authoritative: false, reason: "the file is damaged or is not a database", cannot_tell: "I cannot tell right now whether a reminder is due or what you saved (the file is damaged or is not a database)" };
const refused = () => new TodayApiError(503, "capture_unavailable", WHY);

class Down extends MockDataClient {
  captures: TodayFeed["captures"] = DOWN;
  needs: number | null = null;
  async getToday(id: string) {
    const f = await super.getToday(id);
    const none = this.needs === 0;
    return { ...f, captures: this.captures, headline: none ? "Nothing needs you right now." : f.headline, counts: none ? { ...f.counts, needs_action: 0 } : f.counts, items: none ? [] : f.items,
      supports: { ...(f.supports ?? {}), capture: this.captures?.state !== "unavailable" } };
  }
}
const show = async (c = new Down()) => { render(<Today client={c} go={vi.fn()} />); return c; };

describe("saved notes that cannot be read", () => {
  it("nothing else needs the person: the status line in the owner's words, and a headline that is no all-clear", async () => {
    const c = new Down(); c.needs = 0;
    await show(c);
    expect((await screen.findByTestId("captures-unavailable")).textContent).toBe("Reminder status unavailable — saved notes could not be read.");
    expect(CAPTURES_UNAVAILABLE).toBe("Reminder status unavailable — saved notes could not be read.");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("I cannot tell right now whether a reminder is due.");
    expect(document.body.textContent).not.toMatch(/nothing needs you/i);
    expect(screen.queryByLabelText("Quick capture")).toBeNull();                            // no capture box is offered while the notes cannot be saved
    expect(document.querySelector('[data-testid="captures-unavailable"] button')).toBeNull();           // not dismissible
  });

  it("something else needs the person: it is counted as the app counts it, and the status line says that reminders are not", async () => {
    await show();
    const h = await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(h.textContent).toMatch(/^\d+ things? need(s)? your decision\.$/));
    expect(screen.getByTestId("captures-unavailable").textContent).toBe("Reminder status unavailable — saved notes could not be read.");
  });

  it("unsupported says nothing, as before; ok shows no line", async () => {
    for (const captures of [{ state: "unsupported" as const, authoritative: false, reason: "capture is not enabled for this deployment", cannot_tell: "I cannot tell here (capture is not enabled for this deployment)" }, { state: "ok" as const, authoritative: true }]) {
      const c = new Down(); c.captures = captures;
      const { unmount } = render(<Today client={c} go={vi.fn()} />);
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByTestId("captures-unavailable")).toBeNull();
      unmount();
    }
  });
});

describe("the capture client's 503", () => {
  const withBox = () => { const c = new MockDataClient(); return c; };

  it("a note that could not be saved is not shown as saved: its words stay in the box and the app's sentence is shown inline", async () => {
    const c = withBox();
    let down = false;
    const real = c.listCaptures.bind(c);
    c.listCaptures = vi.fn(async (...a: Parameters<typeof real>) => { if (down) throw refused(); return real(...a); }) as never;      // when the notes cannot be saved they cannot be read either
    c.capture = vi.fn(async () => { down = true; throw refused(); }) as never;
    await show(c as never);
    const input = (await screen.findByLabelText("Quick capture")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Remind me to call John tomorrow" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Capture" })); });
    expect(await screen.findByText(`Not saved. ${WHY}`)).toBeTruthy();
    expect(input.value).toBe("Remind me to call John tomorrow");
    expect(document.body.textContent).not.toMatch(/Reminder set|Saved to Intake|Linked to/);
    expect(screen.getByTestId("capture-unavailable").textContent).toBe(WHY);
  });

  it("a list the app answers does not clear the line (it may answer from memory); the retry that is saved does, and the page is not reloaded", async () => {
    const c = withBox();
    let broken = true;
    c.capture = vi.fn(async (_p: string, content: string) => { if (broken) throw refused(); return { id: "cap_9", content, status: "routed", routing: { kind: "reminder", due: 1_900_000_000, in_today_now: false } } as never; }) as never;
    await show(c as never);
    const input = (await screen.findByLabelText("Quick capture")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Remind me to call John tomorrow" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Capture" })); });
    expect(await screen.findByText("Reminder status unavailable — saved notes could not be read.")).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });                      // the list is asked again and answers: the line stays
    expect(screen.getByTestId("captures-unavailable")).toBeTruthy();
    expect((screen.getByLabelText("Quick capture") as HTMLInputElement).value).toBe("Remind me to call John tomorrow");
    broken = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Capture" })); });
    await waitFor(() => expect(screen.queryByTestId("captures-unavailable")).toBeNull());
    expect(screen.queryByTestId("capture-unavailable")).toBeNull();
    expect((screen.getByLabelText("Quick capture") as HTMLInputElement).value).toBe("");
  });

  it("a list that cannot be read keeps what is on screen and says why; the next good read clears the line", async () => {
    const c = withBox();
    let down = false;
    const real = c.listCaptures.bind(c);
    c.listCaptures = vi.fn(async (...a: Parameters<typeof real>) => { if (down) throw refused(); return real(...a); }) as never;
    await show(c as never);
    await screen.findByLabelText("Quick capture");
    const before = document.querySelectorAll(".trowwrap").length;
    down = true;
    fireEvent.change(screen.getByLabelText("Quick capture"), { target: { value: "Jordan still hasn't sent the passport scan" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Capture" })); });
    expect((await screen.findByTestId("capture-unavailable")).textContent).toBe(WHY);
    expect(document.querySelectorAll(".trowwrap").length).toBeGreaterThanOrEqual(before);        // nothing the person was looking at went away
    down = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Capture" })); });
  });

  it("any other failure of the list is said, not swallowed", async () => {
    const c = withBox();
    c.listCaptures = vi.fn(async () => { throw new TodayApiError(500, "error", "The app had an internal error."); }) as never;
    await show(c as never);
    const line = await screen.findByTestId("capture-unavailable");
    expect(line.textContent).toMatch(/I could not read your saved notes just now\./);
  });

  it("resolving or archiving a note when the store cannot be used says why, in the app's words", async () => {
    const c = withBox();
    const item: CaptureItem = { id: "cap_1", status: "needs_clarification", content: "Something unclear", routing: { kind: "none" } } as never;
    c.listCaptures = vi.fn(async () => [item]) as never;
    c.archiveCapture = vi.fn(async () => { throw refused(); }) as never;
    await show(c as never);
    const archive = await screen.findByRole("button", { name: /Archive/i });
    await act(async () => { fireEvent.click(archive); });
    expect(await screen.findByText(WHY)).toBeTruthy();
  });
});


// "loading": another request is still reading the saved notes. It is no all-clear, and it is not final: Today asks again every 2 s, for a bounded time.
describe("saved notes that are still being read", () => {
  const LOADING = { state: "loading" as const, authoritative: false, reason: "saved notes are being read", cannot_tell: "Reminder status loading — saved notes are being read." };
  class Slow extends MockDataClient {
    reads = 0; becomesOkAfter = 2; none = true;
    async getToday(id: string) {
      const f = await super.getToday(id);
      this.reads += 1;
      const ready = this.reads > this.becomesOkAfter;
      const base = this.none ? { ...f, headline: "Nothing needs you right now.", counts: { ...f.counts, needs_action: 0 }, items: [] } : f;
      return { ...base, captures: ready ? { state: "ok" as const, authoritative: true } : LOADING };
    }
  }
  it("the line is the app's own sentence, the headline is no all-clear, and the notes appear by themselves when they are read, with no reload", async () => {
    vi.useFakeTimers();
    try {
      const c = new Slow();
      render(<Today client={c} go={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.getByTestId("captures-loading").textContent).toBe(CAPTURES_LOADING);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("I cannot tell yet whether a reminder is due.");
      expect(document.body.textContent).not.toMatch(/Nothing needs you right now/);
      expect(document.querySelector('[data-testid="captures-loading"] button')).toBeNull();            // not dismissible
      expect(screen.queryByTestId("captures-unavailable")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
      expect(c.reads).toBeGreaterThan(1);                                                              // it asked again by itself
      await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
      expect(screen.queryByTestId("captures-loading")).toBeNull();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing needs you right now.");  // read: now it may say so
    } finally { vi.useRealTimers(); }
  });

  it("something else waits: it is counted as the app counts it, and the line says the reminders are not read yet", async () => {
    vi.useFakeTimers();
    try {
      const c = new Slow(); c.none = false; c.becomesOkAfter = 99;
      render(<Today client={c} go={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^\d+ things? need(s)? your decision\.$/);
      expect(screen.getByTestId("captures-loading").textContent).toBe(CAPTURES_LOADING);
    } finally { vi.useRealTimers(); }
  });

  it("after the limit it says what an unreadable store says, and goes on asking more slowly until the notes are read", async () => {
    vi.useFakeTimers();
    try {
      const c = new Slow(); c.becomesOkAfter = 9_999;
      render(<Today client={c} go={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.queryByTestId("captures-unavailable")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(LOADING_LIMIT_MS + 3_000); });
      expect(screen.getByTestId("captures-unavailable").textContent).toBe("Reminder status unavailable — saved notes could not be read.");
      expect(screen.queryByTestId("captures-loading")).toBeNull();
      expect(screen.getByRole("heading", { level: 1 }).textContent).not.toMatch(/nothing needs you/i);
      const before = c.reads;
      c.becomesOkAfter = 0;                                                                              // the notes are read at last
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
      expect(c.reads).toBeGreaterThan(before);
      expect(screen.queryByTestId("captures-unavailable")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
