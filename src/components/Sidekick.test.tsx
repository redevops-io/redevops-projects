import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidekick } from "./Sidekick";
import { SidekickTab } from "../views/SidekickTab";
import { TodayApiError, type DataClient } from "../data/client";

// How the panel and the tab behave while a reply is pending, and what they say when none comes. Fake timers: the waits
// are 8 and 120 seconds.
const CTX = { projectId: "p", section: "Today" };
type Ask = (ctx: unknown, text: string) => Promise<unknown>;
const clientOf = (ask: Ask) => ({ askSidekick: vi.fn(ask), getTemplates: vi.fn(async () => []) }) as unknown as DataClient;
const never: Ask = () => new Promise(() => {});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function ask(client: DataClient) {
  render(<Sidekick open ctx={CTX} client={client} onClose={() => {}} seed={{ text: "what is overdue", send: true, nonce: 1 }} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

describe("the Sidekick panel while a reply is pending", () => {
  it("says it is still working after about 8 seconds, and stops saying so once the answer is there", async () => {
    let answer!: (r: unknown) => void;
    await ask(clientOf(() => new Promise((res) => { answer = res; })));
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect(screen.queryByText("Still working…")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(screen.getByRole("status").textContent).toBe("Still working…");
    await act(async () => { answer({ text: "Here you go." }); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Here you go.")).toBeTruthy();
    expect(screen.queryByText("Still working…")).toBeNull();
  });

  it("a timeout says the answer is taking longer than expected and the question was not lost", async () => {
    await ask(clientOf(async () => { throw new TodayApiError(0, "timeout", "The runtime took too long to answer."); }));
    const said = screen.getByText(/taking longer than expected/).textContent!;
    expect(said).toMatch(/not lost/);
    expect(said).not.toMatch(/could not reach/);
    expect(screen.queryByText("Still working…")).toBeNull();
  });

  it("a network failure keeps the could-not-reach words", async () => {
    await ask(clientOf(async () => { throw new TodayApiError(0, "network", "Can't reach the runtime."); }));
    expect(screen.getByText(/I could not reach the runtime, so I have no answer/)).toBeTruthy();
    expect(screen.queryByText(/taking longer than expected/)).toBeNull();
  });

  it("a refused sign-in is still said as such", async () => {
    await ask(clientOf(async () => { throw new TodayApiError(403, "error", "no"); }));
    expect(screen.getByText(/did not accept the request/)).toBeTruthy();
  });
});

describe("the Sidekick tab", () => {
  it("shows the same status while it waits, and says what went wrong when no answer comes", async () => {
    const client = clientOf(never);
    render(<SidekickTab client={client} go={() => {}} ctx={CTX} />);
    fireEvent.change(screen.getByLabelText("Ask Sidekick"), { target: { value: "what is overdue" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(8_500); });
    expect(screen.getByText("Still working…")).toBeTruthy();
    cleanup();
    const failing = clientOf(async () => { throw new TodayApiError(0, "timeout", "x"); });
    render(<SidekickTab client={failing} go={() => {}} ctx={CTX} />);
    fireEvent.change(screen.getByLabelText("Ask Sidekick"), { target: { value: "what is overdue" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/taking longer than expected/)).toBeTruthy();
  });
});
