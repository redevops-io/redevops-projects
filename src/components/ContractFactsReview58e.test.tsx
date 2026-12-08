import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidekick } from "./Sidekick";
import { DocumentAnswer } from "./ContractFacts";
import { PendingProvider } from "../hooks/usePending";
import { makeFactConfirmationApi, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import replyFx from "../test/reply_shapes/sidekick_reply.json";
import exportFx from "../test/reply_shapes/export.json";
import recordsFx from "../test/reply_shapes/records.json";
import { BY_STATUS, answer, decideFor } from "../test/factFixtures";

// Fifth review of #58 (blockers only), each as a regression test on agentic-os's golden replies.
afterEach(cleanup);
type O = Record<string, unknown>;
const TEXT_FIGURE = /LATE FEE: in force as of/;

function sidekick(reply: unknown, facts: FactConfirmationApi | undefined) {
  const client = { askSidekick: vi.fn(async () => reply), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
  return render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}}
    seed={{ text: "what is the monthly fee?", send: true, nonce: 1 }} facts={facts} /></PendingProvider>);
}

describe("B1: the reply's written answer is never drawn beside a figure this screen withholds", () => {
  it("the golden reply states the late fee in its own text (what this guards against)", () => {
    expect(String(replyFx.text)).toMatch(TEXT_FIGURE);
  });
  it("records that cannot be read: every figure withheld, and the text that states one is not drawn", async () => {
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => { throw new Error("unavailable"); }) };
    sidekick(replyFx, api as never);
    expect(await screen.findByTestId("answer-text-withheld")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(TEXT_FIGURE);               // (the documents' own lines stay quoted, folded, as passages)
  });
  it("while the records are still being read: not drawn either", async () => {
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(() => new Promise(() => {})) };
    sidekick(replyFx, api as never);
    expect(await screen.findByTestId("answer-text-withheld")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(TEXT_FIGURE);
  });
  it("a figure withheld for a pending proposal: the text is not drawn (it would state the other figure beside it)", async () => {
    sidekick(replyFx, { card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => []) } as never);
    expect(await screen.findByTestId("answer-text-withheld")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(TEXT_FIGURE);
  });
  it("an invalidated confirmation: the figure is withheld and the text that states the confirmed value is not drawn", async () => {
    const r0 = { ...(recordsFx.records as O[])[0], state: "invalidated", reason: "document changed" };
    render(<DocumentAnswer reply={exportFx} text="WRITTEN: MONTHLY FEE IN FORCE" api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => [r0]) } as never} />);
    expect(await screen.findByTestId("answer-text-withheld")).toBeTruthy();
    expect(document.body.textContent).not.toContain("WRITTEN: MONTHLY FEE IN FORCE");
    expect(document.querySelector("[data-testid=current-value] b")?.textContent ?? "").not.toContain("15,000");
  });
  it("every figure shown (the export with its confirmation read): the text is drawn", async () => {
    render(<DocumentAnswer reply={exportFx} text="THE WRITTEN ANSWER" api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => recordsFx.records) } as never} />);
    expect(await screen.findByText("THE WRITTEN ANSWER")).toBeTruthy();
    expect(screen.queryByTestId("answer-text-withheld")).toBeNull();
  });
  it("an answer with no figures at all keeps its text", () => {
    const passages = { ...(replyFx as O), resolution: { ...(replyFx.resolution as O), decisions: [],
      context: { ...((replyFx.resolution as O).context as O), facts: [] } }, verdict: { withheld_all: null, facts: {} } };
    render(<DocumentAnswer reply={passages} text="ONLY PASSAGES" />);
    expect(screen.getByText("ONLY PASSAGES")).toBeTruthy();
  });
});

describe("B2: Review and the records work for an answer to a dated question", () => {
  it("the card and the records are read at the figure's as-of date, so the server resolves the same answer", async () => {
    // "what is the monthly fee as of 30 June 2026?": the server resolves at that date, and the figure's version is that date's
    const f = { ...BY_STATUS.unresolved[0], as_of: "2026-06-30" };
    const dated = answer([[f, decideFor(f)]]);
    (dated.resolution.context as O).as_of = "2026-06-30";
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      calls.push(url);
      const u = new URL(url, "http://app");
      if (u.pathname === "/api/knowledge/fact-confirmations") return new Response(JSON.stringify({ records: [] }), { status: 200 });
      return new Response(JSON.stringify({ detail: { error: "refused", code: "stale", detail: "This changed since you looked at it." } }), { status: 409 });
    });
    const api = makeFactConfirmationApi("/", "main", fetcher as never);
    sidekick(dated, api);
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    await waitFor(() => expect(calls.some((c) => c.startsWith("/api/knowledge/fact-candidate?"))).toBe(true));
    const recs = new URL(calls.find((c) => c.startsWith("/api/knowledge/fact-confirmations?"))!, "http://app").searchParams;
    const card = new URL(calls.find((c) => c.startsWith("/api/knowledge/fact-candidate?"))!, "http://app").searchParams;
    expect(recs.get("as_of")).toBe("2026-06-30");
    expect(card.get("as_of")).toBe("2026-06-30");
  });
});
