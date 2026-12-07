import { describe, expect, it, vi } from "vitest";
import { FactConfirmationError, makeFactConfirmationApi } from "./factConfirmation";

// The client speaks agentic-os's published shapes (#1070 at 3903164b, agentic_os/projects/facts_api.py).
const SLOT = "fam:0123456789abcdef#slot:monthly fee", CAND = "reg:reg-1/A2.txt@" + "a".repeat(64) + "#p1#c1", RV = "1".repeat(64);
function fetcher(answer: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(answer), { status }); });
  return { f, calls };
}

describe("the fact-confirmation client", () => {
  it("reads the card by project, slot and candidate", async () => {
    const { f, calls } = fetcher({ fact_ref: SLOT, resolution_version: RV, digest: "d", can_decide: true });
    const card = await makeFactConfirmationApi("/", "main", f as never).card(SLOT, CAND, RV);
    const u = new URL(calls[0].url, "http://x");
    expect(u.pathname).toBe("/api/knowledge/fact-candidate");
    expect(Object.fromEntries(u.searchParams)).toEqual({ project: "main", slot: SLOT, candidate: CAND });
    expect(card.can_decide).toBe(true);
  });
  it("sends a decision as {project, slot, candidate, decision, digest, fact_ref, resolution_version}", async () => {
    const { f, calls } = fetcher({ record: { state: "active" } });
    const rec = await makeFactConfirmationApi("/", "main", f as never).decide(SLOT, CAND, "reject", "d", RV);
    expect(calls[0].url).toBe("/api/knowledge/fact-candidate/decision");
    expect(JSON.parse(String(calls[0].init!.body))).toEqual({ project: "main", slot: SLOT, candidate: CAND, decision: "reject", digest: "d", fact_ref: SLOT, resolution_version: RV });
    expect(rec.state).toBe("active");
  });
  it.each([["stale"], ["already_decided"]])("a 409 %s keeps its code and the server's words", async (code) => {
    const { f } = fetcher({ detail: { error: "refused", code, detail: "This changed since you looked at it." } }, 409);
    const err = await makeFactConfirmationApi("/", "main", f as never).decide(SLOT, CAND, "confirm", "d", RV).catch((e) => e);
    expect(err).toBeInstanceOf(FactConfirmationError);
    expect([err.status, err.code]).toEqual([409, code]);
  });
  it("reads the records of several figures", async () => {
    const { f, calls } = fetcher({ records: [{ slot_ref: SLOT, state: "rejected" }] });
    const rs = await makeFactConfirmationApi("/", "main", f as never).records([SLOT, `${SLOT}x`]);
    const u = new URL(calls[0].url, "http://x");
    expect(u.pathname).toBe("/api/knowledge/fact-confirmations");
    expect(u.searchParams.getAll("slot")).toEqual([SLOT, `${SLOT}x`]);
    expect(rs[0].state).toBe("rejected");
  });
  it("exports an answer with {project, question}", async () => {
    const { f, calls } = fetcher({ schema: "agentic-os.answer-export/v1", question: "q", citations: [], facts: [], resolution: {}, verdict: {} });
    const out = await makeFactConfirmationApi("/", "main", f as never).exportAnswer("What is the monthly fee?");
    expect(calls[0].url).toBe("/api/knowledge/answer-export");
    expect(JSON.parse(String(calls[0].init!.body))).toEqual({ project: "main", question: "What is the monthly fee?" });
    expect(out.schema).toBe("agentic-os.answer-export/v1");
  });
});
