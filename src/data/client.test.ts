import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpDataClient, MockDataClient, SIDEKICK_TIMEOUT_MS, scriptedReply, type DataClient } from "./client";

describe("MockDataClient", () => {
  const c: DataClient = new MockDataClient();

  it("serves a composed overview projection", async () => {
    const ov = await c.getOverview("customer-ops");
    expect(ov.project.name).toBe("Customer Operations");
    expect(ov.missions.length).toBeGreaterThan(0);
    expect(ov.apps.some((a) => a.provider === "slack")).toBe(true);
    // every projection carries provenance for drill-down
    expect(ov.missions[0].source_runtime).toBe("mission");
  });

  it("exposes each section list", async () => {
    expect((await c.getWorkflows("p")).length).toBe(3);
    expect((await c.getAttention("p"))[0].kind).toBe("approval");
    expect((await c.getDiscovery("p"))[0].needsReview).toBe(true);
    expect((await c.getActivity("p")).length).toBeGreaterThan(0);
  });
});

describe("scriptedReply honours the Sidekick context contract", () => {
  it("resolves 'this' to the context object", () => {
    const r = scriptedReply(
      { projectId: "p", section: "Workflows", objectRef: "Customer Refund Handling" },
      "make this require two approvers above $500",
    );
    expect(r.text).toContain("Customer Refund Handling");
    expect(r.actions?.[0].kind).toBe("commit");
  });

  it("explains why a refund needs approval", () => {
    const r = scriptedReply({ projectId: "p", section: "Missions" }, "why does this need approval?");
    expect(r.text.toLowerCase()).toContain("tier-4");
  });
});

describe("the Sidekick request waits long enough for a model-backed answer", () => {
  // a server that never answers: the request ends only when the client aborts it
  const hang = () => vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_res, rej) => {
    init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })));
  }));
  const ctx = { projectId: "p", section: "Today" };
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("still waits after the ordinary 15 seconds, and says it was a timeout only after 120", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hang());
    const c = new HttpDataClient("http://api.local");
    let settled: unknown = "pending";
    const p = c.askSidekick(ctx, "hello").then((r) => { settled = r; }, (e) => { settled = e; });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toBe("pending");                                    // the old 15 s limit would have ended it
    await vi.advanceTimersByTimeAsync(SIDEKICK_TIMEOUT_MS - 30_000);
    await p;
    expect(settled).toMatchObject({ status: 0, code: "timeout" });
  });

  it("answers that arrive after 30 seconds are delivered", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise<Response>((res, rej) => {
      const t = setTimeout(() => res(new Response(JSON.stringify({ text: "late but here" }), { status: 200 })), 30_000);
      init.signal?.addEventListener("abort", () => { clearTimeout(t); rej(Object.assign(new Error("aborted"), { name: "AbortError" })); });
    })));
    const p = new HttpDataClient("http://api.local").askSidekick(ctx, "hello");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await p).toEqual({ text: "late but here" });
  });

  it("keeps the short limit for ordinary calls and reports a refused connection as a network failure", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hang());
    const c = new HttpDataClient("http://api.local");
    const p = c.getWorkflows("p").catch((e) => e);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await p).toMatchObject({ code: "timeout" });
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(c.askSidekick(ctx, "hi")).rejects.toMatchObject({ status: 0, code: "network" });
  });

  it("reads the message of a refusal sent as {code, message}", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: { code: "not_proposed", message: "Nobody proposed this folder." } }), { status: 403 })));
    await expect(new HttpDataClient("http://api.local").confirmSources("p", [], "you")).rejects.toMatchObject({ status: 403, code: "not_proposed", message: "Nobody proposed this folder." });
  });
});
