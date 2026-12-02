import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { HttpDataClient, MockDataClient, TodayApiError } from "./data/client";
import { DesktopError, makeDesktopApi } from "./data/desktop";
import { makeContextApi } from "./data/context";
import { useNotifications } from "./hooks/useNotifications";
import { describeFailure } from "./data/failures";
import { CHECKING_LIMIT_MS, healthView } from "./data/health";
import { HIDDEN_POLL_MS, POLL_MS, PendingStore, STATE_BOUND_MS, fromListing } from "./data/pending";
import type { AttentionItem, ProjectRef, TodayFeed, TodayItem } from "./data/types";
import { answers, card, fakeDesktop } from "./test/pendingFixtures";

const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const text = () => (document.querySelector("section.content")?.textContent ?? "").replace(/\s+/g, " ");
const badge = (name: string) => [...document.querySelectorAll('nav[aria-label="Primary"] button')].find((b) => b.querySelector(".lbl")?.textContent === name)?.querySelector(".badge")?.textContent ?? "";
const RAW = "RAW-TRANSPORT-TEXT";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.useFakeTimers(); window.history.replaceState(null, "", "#"); });
afterEach(() => { cleanup(); vi.useRealTimers(); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); });

describe("how soon (the promise: 10 s while visible; on return, a read at once)", () => {
  it("the poll leaves room inside the bound for the read and the screen's follow-up read", () => {
    expect(STATE_BOUND_MS).toBe(10_000);
    expect(POLL_MS).toBeLessThanOrEqual(STATE_BOUND_MS / 2);
  });
  it("while hidden it keeps reading, slowly; on return it reads at once", async () => {
    let shown = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
    const read = vi.fn(async () => fromListing(answers.ok([])));
    const store = new PendingStore(read);
    const stop = store.start();
    await vi.advanceTimersByTimeAsync(0);
    shown = "hidden"; read.mockClear();
    await vi.advanceTimersByTimeAsync(4 * HIDDEN_POLL_MS);
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(read.mock.calls.length).toBeLessThanOrEqual(5);
    read.mockClear(); shown = "visible"; document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("the health indicator: four explicit states, green only for a check that ran and passed", () => {
  const p = (over: Partial<ProjectRef> = {}): ProjectRef => ({ id: "main", name: "Operations", health: "unknown" as never, ...over });
  it.each([
    [p({ health_check: { state: "unchecked" } }), "unchecked", "Health: not checked"],
    [p({ health_check: { state: "checking" } }), "checking", "Health: checking…"],
    [p({ health_check: { state: "unavailable", detail: "the deployment was not reached" } }), "unavailable", "Health: unavailable"],
    [p({ health_check: { state: "checked", result: "ok" } }), "checked", "Health: checked, OK"],
    [p({ health_check: { state: "checked", result: "degraded" } }), "checked", "Health: checked, needs attention"],
    [p({ health_check: { state: "checked", result: "error" } }), "checked", "Health: checked, failing"],
  ])("%#", (project, state, label) => {
    const v = healthView(project);
    expect([v.state, v.label]).toEqual([state, label]);
    expect(v.tone === "ok").toBe(state === "checked" && project.health_check?.result === "ok");
  });
  it("never green without a result: no answer, a failed read, 'checked' with no result, an older runtime's unknown", () => {
    for (const v of [healthView(null), healthView(p({ health_check: { state: "checked", result: "ok" } }), true), healthView(p({ health_check: { state: "checked" } })), healthView(p())]) {
      expect(v.tone).not.toBe("ok");
      expect(v.label).toMatch(/^Health: (checking…|unavailable|not checked)$/);
    }
  });
  it("checking ends: past the limit it is unavailable", () => {
    expect(healthView(p({ health_check: { state: "checking" } }), false, true).label).toBe("Health: unavailable");
  });
  it("in the app: a check that never finishes stops saying 'checking' within the limit, and its result is shown when it arrives", async () => {
    let check: ProjectRef["health_check"] = { state: "checking", detail: "the deployment inspection has not completed yet" };
    class C extends MockDataClient { async getOverview() { const o = await super.getOverview(); return { ...o, project: { ...o.project, health_check: check } }; } }
    render(<App client={new C()} desktop={null} />);
    await pass(200);
    const pill = () => document.querySelector(".healthpill")!.textContent;
    expect(pill()).toBe("Health: checking…");
    await pass(CHECKING_LIMIT_MS + 100);
    expect(pill()).toBe("Health: unavailable");
    check = { state: "checked", result: "ok" };
    await pass(31_000);
    expect(pill()).toBe("Health: checked, OK");
  });
});

describe("a failure is said in words a person can act on", () => {
  it.each([
    new TodayApiError(0, "network", RAW), new TodayApiError(0, "timeout", RAW), new TodayApiError(500, "error", RAW), new TodayApiError(403, "error", RAW),
    new DesktopError(401, RAW), new DesktopError(404, RAW), new SyntaxError(`Unexpected token ${RAW}`), new TypeError(RAW),
  ])("%s: a cause and something to do, never the raw text", (e) => {
    const f = describeFailure(e);
    expect(`${f.cause} ${f.action}`).not.toContain(RAW);
    expect(f.cause.length).toBeGreaterThan(20);
    expect(f.action).toMatch(/Try again|Start & open|update/i);
  });
  it("a body that starts and never ends is given up on, and a body that is not JSON is said plainly", async () => {
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => ({ ok: true, status: 200, statusText: "OK", headers: new Headers(),
      text: () => new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))) }));
    const slow = new HttpDataClient("http://x").getOverview("main").catch((e) => e);
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await slow).toMatchObject({ status: 0, code: "timeout" });
    vi.stubGlobal("fetch", async () => new Response("{not json", { status: 200 }));
    await expect(new HttpDataClient("http://x").getOverview("main")).rejects.toMatchObject({ code: "unreadable", message: "The app's answer could not be read." });
    await expect(makeDesktopApi("/", (async () => new Response("{not json", { status: 200 })) as never).approvals()).rejects.toMatchObject({ code: "unreadable" });
    await expect(makeDesktopApi("/", (async () => new Response('{"detail":"Internal Server Error"}', { status: 500 })) as never).approvals()).rejects.toThrow("The app answered with error 500.");
    vi.unstubAllGlobals();
  });
});

// Two agents ask for the same thing: identical titles. Only who asked, and the id, tell them apart.
const ONE = card({ id: "mission_one", ref: "writes/mission_one", item_id: "approval:writes:mission_one", title: "Install the application Visit log", requested_by: "agent-alpha", requester_label: "" });
const TWO = card({ id: "mission_two", ref: "writes/mission_two", item_id: "approval:writes:mission_two", title: "Install the application Visit log", requested_by: "agent-beta", requester_label: "" });
class Twins extends MockDataClient {
  rows = [ONE, TWO];
  getToday = async (): Promise<TodayFeed> => ({ project_id: "main", generated_at: 1, basis: "live", simulated_actions: false, headline: "2 things need your decision.", counts: { needs_action: 2 } as TodayFeed["counts"],
    items: this.rows.map((c): TodayItem => ({ id: `att_${c.id}`, kind: "signal", user_title: `Applications: ${c.title}`, reason: "Waiting for a decision", state: "needs_action", priority: { tier: "high", score: 1, reason: "", policy_version: "s" },
      next_action: { capability_id: null, plain_language_label: "Open Approvals and decide", preview_ref: null, executable: false }, deadline: null, owner: null, source_refs: [c.item_id!], confidence: 1 } as unknown as TodayItem)),
    handled_automatically: 0, abstained: 0, supports: { capture: false, detail: false } });
  attention = (): AttentionItem[] => this.rows.map((c) => ({ id: c.item_id!, kind: "approval", title: `Applications: ${c.title}`, reason: "Waiting for a decision", consequence: "Nothing changes until you decide.", available_actions: ["Open Approvals"], priority: 90, source_runtime: "project", source_refs: [c.item_id!] }));
  getAttention = async () => this.attention();
  getOverview = async () => ({ ...(await new MockDataClient().getOverview()), attention: this.attention(), missions: [], discovery: [] });
  desktop = () => fakeDesktop({ approvals: async () => answers.ok(this.rows), approval: async (_s: string, id: string) => { const c = [ONE, TWO].find((x) => x.id === id); if (!c) throw new DesktopError(404, "no such approval"); return c; } });
}

describe("two approvals with the same title from two agents keep their identity", () => {
  const go = async (hash: string) => { const rt = new Twins(); window.history.replaceState(null, "", hash); render(<App client={rt} desktop={rt.desktop()} />); await pass(200); return rt; };
  for (const target of [ONE, TWO]) {
    const route = `#/approvals/writes:${target.id}`;
    it(`Today opens the one asked by ${target.requested_by}`, async () => {
      await go("#/today");
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`asked by ${target.requested_by}`) }));
      const aside = screen.getByRole("complementary", { name: "Item details" });
      expect(aside.textContent).toContain(`Asked by ${target.requested_by}`);
      fireEvent.click(within(aside).getByRole("button", { name: "Review in Approvals" })); await pass(100);
      expect(decodeURIComponent(window.location.hash)).toBe(route);
      expect(text()).toContain(`asked by ${target.requested_by}`);
    });
    for (const [name, hash] of [["Attention", "#/attention"], ["Summary", "#/overview"]] as const) {
      it(`${name} opens the one asked by ${target.requested_by}`, async () => {
        await go(hash);
        const row = [...document.querySelectorAll("section.content .row")].find((r) => r.textContent!.includes(`asked by ${target.requested_by}`))!;
        fireEvent.click(row.querySelector("button")!); await pass(100);
        expect(decodeURIComponent(window.location.hash)).toBe(route);
        expect(text()).toContain(`asked by ${target.requested_by}`);
      });
    }
  }
  it("a link to an approval that is not there says so, with the way back to what waits, and never shows another one", async () => {
    await go("#/approvals/writes:mission_gone");
    expect(screen.getByRole("alert").textContent).toContain("There is no approval with this address.");
    expect(text()).not.toContain("Visit log");
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "All approvals" })); await pass(100);
    expect(window.location.hash).toBe("#/approvals");
  });
});

describe("the installed app never calls a failed load 'part of the installed app', and its badge does not vanish", () => {
  for (const [name, features] of [["answers 404", async () => null], ["fails", async () => { throw new DesktopError(500, RAW); }], ["never answers", () => new Promise<never>(() => {})]] as const) {
    it(`when "what do you offer?" ${name}`, async () => {
      window.history.replaceState(null, "", "#/approvals");
      const down = async () => { throw new DesktopError(0, RAW); };
      class C extends MockDataClient { async getPriorities(): Promise<never> { throw new TodayApiError(0, "network", RAW); } async getNotifications(): Promise<never> { throw new TodayApiError(0, "network", RAW); } }
      const real = makeDesktopApi("/", ((_u: string, init: RequestInit) => new Promise((_ok, no) => init.signal!.addEventListener("abort", () => no(new Error("aborted"))))) as never);
      render(<App client={new C()} desktop={fakeDesktop({ features: name === "never answers" ? () => real.features() : features, approvals: down })} installed />);
      await pass(40_000);
      expect(text()).not.toContain("part of the installed app");
      expect(text()).not.toContain(RAW);
      expect(text()).toMatch(/Couldn.t load this screen/);
      expect(text()).toMatch(/What you can do:/);
      expect(badge("Approvals")).toBe("?");
      expect(badge("Today")).toBe("?");
      expect(document.querySelector(".toasts")?.textContent).toContain("Can't tell what needs you");
    });
  }
});

describe("counts read before a failure are marked as old", () => {
  it("Today, Attention and Summary say when their numbers were last read", async () => {
    for (const [hash, expected] of [["#/today", /last read at .*last known|last known.*/i], ["#/attention", /last known/i], ["#/overview", /may be out of date, last read at/i]] as const) {
      const rt = new Twins(); window.history.replaceState(null, "", hash);
      const r = render(<App client={rt} desktop={rt.desktop()} />); await pass(200);
      rt.getToday = async () => { throw new TodayApiError(503, "error", RAW); };
      rt.getAttention = async () => { throw new TodayApiError(503, "error", RAW); };
      rt.getOverview = async () => { throw new TodayApiError(503, "error", RAW); };
      await act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); }); await pass(100);
      expect(text()).toMatch(expected);
      expect(text()).not.toContain(RAW);
      r.unmount();
    }
  });
});

// No screen may load for ever. Each data screen is opened while its read hangs or fails: within the transport's 15 s limit it says what
// failed and what to do, with a retry, and it recovers by itself.
describe("no screen stays on 'Loading…'", () => {
  const SCREENS: [string, string, keyof MockDataClient][] = [
    ["Activity", "#/activity", "getActivity"], ["Workflows", "#/workflows", "getWorkflows"], ["Discovery", "#/discovery", "getDiscovery"], ["Missions", "#/missions", "getMissions"],
    ["Data sources", "#/sources", "getSources"], ["Connections", "#/apps", "getApps"], ["Deployment health", "#/inspection", "getDeploymentInspection"], ["Social", "#/social", "getSocialIntelligence"],
    ["Attention", "#/attention", "getAttention"], ["Summary", "#/overview", "getOverview"], ["Today", "#/today", "getToday"],
  ];
  it.each(SCREENS)("%s", async (_name, hash, method) => {
    const c = new MockDataClient();
    const real = (c[method] as (...a: unknown[]) => Promise<unknown>).bind(c);
    let down = true;
    (c as unknown as Record<string, unknown>)[method] = async (...a: unknown[]) => { if (down) throw new TodayApiError(0, "timeout", RAW); return real(...a); };
    window.history.replaceState(null, "", hash);
    render(<App client={c} desktop={null} />); await pass(200);
    expect(text()).not.toMatch(/Loading|Checking the deployment/);
    expect(text()).not.toContain(RAW);
    expect(text()).toMatch(/Couldn.t load|didn.t answer|took too long|did not answer|isn.t responding/i);
    expect(text()).toContain("What you can do:");
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
    down = false; await pass(31_000);
    expect(text()).not.toMatch(/Couldn.t load|isn.t responding|What you can do:/i);
  });
});

describe("the context screens' own transport has the same end and the same plain words", () => {
  it("a read that never answers, and one that answers garbage", async () => {
    const hang = ((_u: string, init: RequestInit) => new Promise((_ok, no) => init.signal!.addEventListener("abort", () => no(new Error("aborted"))))) as never;
    const slow = makeContextApi("/", hang).declarations().catch((e) => e);
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await slow).toMatchObject({ code: "timeout" });
    await expect(makeContextApi("/", (async () => new Response("{not json", { status: 200 })) as never).egress()).rejects.toMatchObject({ code: "unreadable", message: "The app's answer could not be read." });
    await expect(makeContextApi("/", (async () => new Response('{"detail":"Internal Server Error"}', { status: 500 })) as never).egress()).rejects.toThrow("The app answered with error 500.");
  });
});

describe("the notification count cannot be put back by a late answer", () => {
  it("an older request that answers after a newer one is dropped", async () => {
    const waiting: ((n: number) => void)[] = [];
    class C extends MockDataClient { getNotifications = () => new Promise<never>((r) => waiting.push((n) => r({ generated_at: 1, count: n, summary: "", pending: [], suppressed: 0, quiet_now: false, prefs: { enabled: true, quiet_start: null, quiet_end: null, tz_offset_minutes: 0 } } as never))); }
    const { result } = renderHook(() => useNotifications(new C(), "main", 0));
    await pass(10);
    await act(async () => { void result.current.refresh(); await Promise.resolve(); });
    await act(async () => { waiting[1](0); waiting[0](3); await Promise.resolve(); });
    expect(result.current.state?.count).toBe(0);
  });
});
