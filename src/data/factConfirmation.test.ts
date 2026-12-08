import { describe, expect, it, vi } from "vitest";
import { FactConfirmationError, makeFactConfirmationApi } from "./factConfirmation";

// The client speaks agentic-os's published shapes (#1070 merged at aef6d509, agentic_os/projects/facts_api.py).
const SLOT = "fam:0123456789abcdef#slot:monthly fee", CAND = "reg:reg-1/A2.txt@" + "a".repeat(64) + "#p1#c1", RV = "1".repeat(64);
function fetcher(answer: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(answer), { status }); });
  return { f, calls };
}

describe("the fact-confirmation client", () => {
  it("reads the card by project, slot and candidate, naming the answer by fact_ref + resolution_version, at its as-of date", async () => {
    const { f, calls } = fetcher({ fact_ref: SLOT, resolution_version: RV, digest: "d", can_decide: true });
    const card = await makeFactConfirmationApi("/", "main", f as never).card(SLOT, CAND, RV, "2026-06-30");
    const u = new URL(calls[0].url, "http://x");
    expect(u.pathname).toBe("/api/knowledge/fact-candidate");
    expect(Object.fromEntries(u.searchParams)).toEqual({ project: "main", slot: SLOT, candidate: CAND, fact_ref: SLOT, resolution_version: RV, as_of: "2026-06-30" });
    expect(card.can_decide).toBe(true);
  });
  it("sends a decision as {project, slot, candidate, decision, digest, fact_ref, resolution_version, as_of}", async () => {
    const { f, calls } = fetcher({ record: { state: "active" } });
    const rec = await makeFactConfirmationApi("/", "main", f as never).decide(SLOT, CAND, "reject", "d", RV, "2026-12-06");
    expect(calls[0].url).toBe("/api/knowledge/fact-candidate/decision");
    expect(JSON.parse(String(calls[0].init!.body))).toEqual({ project: "main", slot: SLOT, candidate: CAND, decision: "reject", digest: "d", fact_ref: SLOT, resolution_version: RV, as_of: "2026-12-06" });
    expect(rec.state).toBe("active");
  });
  it.each([["stale"], ["already_decided"]])("a 409 %s keeps its code and the server's words", async (code) => {
    const { f } = fetcher({ detail: { error: "refused", code, detail: "This changed since you looked at it." } }, 409);
    const err = await makeFactConfirmationApi("/", "main", f as never).decide(SLOT, CAND, "confirm", "d", RV, "2026-12-06").catch((e) => e);
    expect(err).toBeInstanceOf(FactConfirmationError);
    expect([err.status, err.code]).toEqual([409, code]);
  });
  it("reads the records of several figures, at the answer's as-of date", async () => {
    const { f, calls } = fetcher({ records: [{ slot_ref: SLOT, state: "rejected" }] });
    const rs = await makeFactConfirmationApi("/", "main", f as never).records([SLOT, `${SLOT}x`], "2026-06-30");
    const u = new URL(calls[0].url, "http://x");
    expect(u.pathname).toBe("/api/knowledge/fact-confirmations");
    expect(u.searchParams.getAll("slot")).toEqual([SLOT, `${SLOT}x`]);
    expect(u.searchParams.get("as_of")).toBe("2026-06-30");
    expect(rs[0].state).toBe("rejected");
  });
  it("has no export call until an Export control draws it through the same view model (fourth review, F7)", () => {
    const api = makeFactConfirmationApi("/", "main", vi.fn() as never) as unknown as Record<string, unknown>;
    expect(Object.keys(api).sort()).toEqual(["card", "decide", "records"]);
  });
});
