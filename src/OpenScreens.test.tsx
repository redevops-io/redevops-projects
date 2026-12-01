import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockDataClient, TodayApiError } from "./data/client";
import { DesktopError, makeDesktopApi, type ApprovalCard, type ApprovalListing, type DesktopApi } from "./data/desktop";
import type { AttentionItem, TodayFeed, TodayItem } from "./data/types";
import { answers, card, fakeDesktop, revoked } from "./test/pendingFixtures";

// A person leaves a screen open. Each screen here is mounted ONCE, before anything waits, and is never navigated again: only time passes
// (the app's own polling) while what waits changes underneath it. A test that opens a screen after the change would pass on a screen that
// reads once, which is what the shipped 0.5.4 did.

const A = card();
const B = card({ id: "mission_b2", ref: "writes/mission_b2", item_id: "approval:writes:mission_b2", title: "Install the application Beta" });
const LATE = revoked();
const NOTHING = /nothing needs (you|a person)|no items need you|nothing is waiting\./i;
const CANNOT = /cannot (tell|confirm|show)|out of date/i;

type Mode = "ok" | "unavailable" | "stale" | "forbidden" | "unsupported" | "throws" | "hangs";

/** One pretend runtime: every route it answers is computed from the same state, as the app's one pending reader does. */
class Runtime extends MockDataClient {
  waiting: ApprovalCard[] = [];
  mode: Mode = "ok";
  private known = () => (this.mode === "ok" || this.mode === "stale" ? this.waiting : []);
  private broken() { if (this.mode === "throws") throw new Error("the app did not answer"); }
  listing = async (): Promise<ApprovalListing> => {
    this.broken();
    if (this.mode === "hangs") return new Promise(() => {});
    if (this.mode === "ok") return answers.ok(this.waiting);
    return this.mode === "stale" ? answers.stale(this.waiting) : answers[this.mode as "unavailable" | "forbidden" | "unsupported"]();
  };
  attentionRows = (): AttentionItem[] => [
    ...this.known().map((c): AttentionItem => ({ id: c.item_id!, kind: "approval", title: `Applications: ${c.title}`, reason: "Waiting for a decision", consequence: "Nothing changes until you decide.",
      available_actions: ["Open Approvals"], priority: 90, source_runtime: "project", source_refs: [c.item_id!], requires_dismissal: !!c.requires_dismissal })),
    ...(this.mode === "unavailable" || this.mode === "stale" ? [{ id: "approvals:unavailable", kind: "unavailable", title: "I cannot tell right now", reason: "the approvals could not be read",
      consequence: "", available_actions: ["Open Approvals"], priority: 95, source_runtime: "project", source_refs: ["approvals:state"] } as AttentionItem] : []),
  ];
  getAttention = async () => { this.broken(); return this.attentionRows(); };
  getOverview = async () => { this.broken(); const base = await new MockDataClient().getOverview(); return { ...base, attention: this.attentionRows(), missions: [], discovery: [] }; };
  getToday = async (): Promise<TodayFeed> => {
    this.broken();
    const items: TodayItem[] = this.known().map((c) => ({ id: `att_${c.id}`, kind: "signal", user_title: `Applications: ${c.title}`, reason: "Waiting for a decision", state: "needs_action",
      priority: { tier: "high", score: 1, reason: "", policy_version: "static-0" }, next_action: { capability_id: null, plain_language_label: "Open Approvals and decide", preview_ref: null, executable: false },
      lifecycle: { suggested: true, approved: false, sent: false, delivery_verified: false, outcome_observed: false }, deadline: null, owner: null, source_refs: [c.item_id!],
      evidence_refs: [], confidence: 1, stale: false, approval_ref: null, last_receipt_ref: null, verification_ref: null, outcome_ref: null } as unknown as TodayItem));
    const n = items.length;
    const headline = n ? `${n} thing${n === 1 ? "" : "s"} ${n === 1 ? "needs" : "need"} your decision.` : this.mode === "ok" ? "Nothing needs you right now." : "I cannot tell right now (the approvals could not be read).";
    return { project_id: "main", generated_at: 1, basis: "live", simulated_actions: false, headline, counts: { needs_action: n } as TodayFeed["counts"], items, handled_automatically: 0, abstained: 0, supports: { capture: false, detail: false } };
  };
  getNotifications = async () => { this.broken(); const n = this.known().length; return { generated_at: 1, count: n, summary: "", pending: [], suppressed: 0, quiet_now: false, prefs: { enabled: true, quiet_start: null, quiet_end: null, tz_offset_minutes: 0 } } as never; };
  desktop(): DesktopApi {
    return fakeDesktop({
      approvals: this.listing,
      approval: async (_s: string, id: string) => { this.broken(); const c = this.waiting.find((x) => x.id === id); return c ?? card({ id, ref: `writes/${id}`, waiting: false, state: "rejected", state_words: "Rejected", decisions: [] }); },
    });
  }
}

const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
/** Long enough for the store's poll (8 s), a hung read's time limit (15 s) and the screen's follow-up read. */
const follow = () => pass(33_000);
const text = () => (document.querySelector("section.content")?.textContent ?? "").replace(/\s+/g, " ");
const badge = (name: string) => [...document.querySelectorAll('nav[aria-label="Primary"] button')].find((b) => b.querySelector(".lbl")?.textContent === name)?.querySelector(".badge")?.textContent ?? "";
// (found by what a person reads, not by a test id, so this file also runs against a build that predates the fix)
const needsCount = () => [...document.querySelectorAll("section.content .card")].find((c) => c.querySelector(".hd")?.textContent?.includes("Needs you"))!.querySelector(".hd .eyebrow")!.textContent;

async function open(runtime: Runtime, hash: string) {
  window.history.replaceState(null, "", hash);
  render(<App client={runtime} desktop={runtime.desktop()} />);
  await pass(50);
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

interface ScreenCase { name: string; hash: string; ok: (waiting: ApprovalCard[], decided: string[]) => void }
const lists = (waiting: ApprovalCard[], decided: string[]) => {
  for (const c of waiting) expect(text()).toContain(c.title);
  for (const t of decided) expect(text()).not.toContain(t);
};
const CASES: ScreenCase[] = [
  { name: "Today", hash: "#/today", ok: (w, d) => {
    lists(w, d);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(w.length ? `${w.length} thing${w.length === 1 ? "" : "s"} ${w.length === 1 ? "needs" : "need"} your decision.` : "Nothing needs you right now.");
    if (w.length) expect(text()).not.toMatch(/nothing needs you/i);
  } },
  { name: "Attention", hash: "#/attention", ok: (w, d) => { lists(w, d); if (w.length) expect(text()).not.toMatch(NOTHING); else expect(text()).toContain("No items need you right now."); } },
  { name: "Summary", hash: "#/overview", ok: (w, d) => { lists(w, d); expect(needsCount()).toBe(String(w.length)); } },
  { name: "Approvals", hash: "#/approvals", ok: (w) => {
    expect(screen.queryAllByRole("button", { name: /^Review: / }).map((b) => b.getAttribute("aria-label"))).toEqual(w.filter((c) => c.waiting).map((c) => `Review: ${c.title}`));
    if (!w.length) expect(text()).toContain("Nothing is waiting.");
  } },
];

describe.each(CASES)("$name, left open from before anything waits", ({ hash, ok, name }) => {
  const unknown = (mode: Mode) => {
    expect(text()).not.toMatch(NOTHING);
    expect(text()).toMatch(CANNOT);
    expect(badge("Today")).toBe("?");
    expect(badge("Approvals")).toBe("?");
    if (name === "Summary") expect(needsCount()).toBe("?");
    if (name === "Approvals" && mode === "forbidden") expect(text()).not.toContain(LATE.title);
  };
  const known = (w: ApprovalCard[], decided: string[]) => {
    ok(w, decided);
    expect(badge("Approvals")).toBe(w.length ? String(w.length) : "");
    expect(badge("Today")).toBe(w.length ? String(w.length) : "");
  };

  it("follows: nothing, one, two, a rejection, an approval, a disconnected agent, a source that cannot be read, and its return", async () => {
    const rt = new Runtime();
    await open(rt, hash);
    known([], []);
    rt.waiting = [A]; await follow(); known([A], []);
    rt.waiting = [A, B]; await follow(); known([A, B], []);
    rt.waiting = [B]; await follow(); known([B], [A.title]);                         // rejected elsewhere
    rt.waiting = []; await follow(); known([], [A.title, B.title]);                  // approved elsewhere
    rt.waiting = [LATE]; await follow(); known([LATE], [A.title, B.title]);          // its agent was disconnected
    rt.mode = "stale"; await follow(); unknown("stale");
    rt.mode = "ok"; await follow(); known([LATE], []);
    rt.waiting = []; await follow(); known([], [LATE.title]);
    rt.mode = "unavailable"; await follow(); unknown("unavailable");
    rt.mode = "ok"; await follow(); known([], []);
    expect(decodeURIComponent(window.location.hash)).toBe(hash);                    // the screen was never moved
  });

  it.each(["forbidden", "unsupported", "throws", "hangs"] as Mode[])("never turns '%s' into 'nothing needs you', and recovers by itself", async (mode) => {
    const rt = new Runtime();
    await open(rt, hash);
    known([], []);
    rt.mode = mode; await follow(); unknown(mode);
    rt.mode = "ok"; rt.waiting = [A]; await follow(); known([A], []);
  });
});

describe("an approval's detail left open", () => {
  const detail = `#/approvals/writes:${A.id}`;
  it("stops offering Approve when its agent is disconnected, and offers nothing once it was decided elsewhere", async () => {
    const rt = new Runtime(); rt.waiting = [A];
    await open(rt, detail);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    rt.waiting = [{ ...A, requires_dismissal: true, dismissal_reason: "this agent was disconnected", decisions: ["reject"], blocked: "It cannot be approved" }];
    await follow();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(text()).toContain("Needs dismissal");
    rt.waiting = []; await follow();
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
    expect(text()).toContain("Rejected");
  });

  it("says it cannot confirm what it shows while the approvals cannot be read", async () => {
    const rt = new Runtime(); rt.waiting = [A];
    await open(rt, detail);
    rt.mode = "stale"; await follow();
    expect(text()).toMatch(CANNOT);
    rt.mode = "ok"; await follow();
    expect(text()).not.toMatch(CANNOT);
  });

  it("says when what is proposed changed under the person, and takes back a tick given for the earlier content", async () => {
    const rt = new Runtime(); rt.waiting = [{ ...A, attestation: "I checked the amount" }];
    await open(rt, detail);
    fireEvent.click(screen.getByRole("checkbox", { name: "I checked the amount" }));
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
    rt.waiting = [{ ...rt.waiting[0], digest: "f".repeat(64) }];
    await follow();
    expect(text()).toContain("changed while it was open");
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a screen whose own read fails while the approvals still answer", () => {
  it.each(CASES.filter((c) => c.name !== "Approvals"))("$name keeps what it last read, says it may be old, never 'nothing', and reads again until it can", async ({ hash, ok }) => {
    const rt = new Runtime();
    await open(rt, hash);
    ok([], []);
    const real = { today: rt.getToday, attention: rt.getAttention, overview: rt.getOverview };
    rt.getToday = rt.getAttention = rt.getOverview = async () => { throw new Error("this route fails"); };
    rt.waiting = [A]; await follow();                                                // the badge knows; the screen's own list does not
    expect(text()).not.toMatch(/nothing needs you right now|no items need you right now/i);
    expect(badge("Approvals")).toBe("1");
    rt.getToday = real.today; rt.getAttention = real.attention; rt.getOverview = real.overview;
    await follow();
    ok([A], []);
  });
});

// A screen opened WHILE the source fails. Every way of failing the transport knows: a status, a body that is not JSON, no connection.
const RAW = "RAW-TRANSPORT-TEXT";
const FAILURES: [string, () => Error, () => Error][] = [
  ...[401, 403, 404, 500, 503].map((status): [string, () => Error, () => Error] => [String(status), () => new TodayApiError(status, "error", RAW), () => new DesktopError(status, RAW)]),
  ["a body that is not JSON", () => new SyntaxError(`Unexpected token ${RAW}`), () => new SyntaxError(`Unexpected token ${RAW}`)],
  ["no connection", () => new TodayApiError(0, "network", RAW), () => new DesktopError(0, RAW)],
];
const COULD_NOT = /couldn.t load|could not|cannot (tell|show)|isn.t responding|didn.t accept|out of date|doesn.t provide/i;
const FIRST: [string, string, (w: ApprovalCard[]) => void][] = [
  ...CASES.map((c): [string, string, (w: ApprovalCard[]) => void] => [c.name, c.hash, (w) => c.ok(w, [])]),
  ["an approval\x27s detail", `#/approvals/writes:${A.id}`, () => { expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy(); }],
];

describe.each(FIRST)("%s, opened while the source fails", (_name, hash, recovered) => {
  const failing = (data: () => Error, desk: () => Error) => {
    const rt = new Runtime();
    rt.waiting = [A];
    const real = { today: rt.getToday, attention: rt.getAttention, overview: rt.getOverview };
    let down = true;
    rt.getToday = async () => { if (down) throw data(); return real.today(); };
    rt.getAttention = async () => { if (down) throw data(); return real.attention(); };
    rt.getOverview = async () => { if (down) throw data(); return real.overview(); };
    const listing = rt.listing;
    const desktop = rt.desktop();
    const approval = desktop.approval;
    desktop.approvals = async () => { if (down) throw desk(); return listing(); };
    desktop.approval = async (a, b) => { if (down) throw desk(); return approval(a, b); };
    return { rt, desktop, back: () => { down = false; } };
  };
  const unavailable = () => {
    const shown = text();
    expect(shown).not.toMatch(/^\s*Loading/);
    expect(shown).not.toContain(RAW);
    expect(shown).not.toContain("part of the installed app");
    expect(shown).not.toMatch(NOTHING);
    expect(shown).toMatch(COULD_NOT);
    expect(document.querySelector("section.content")!.textContent).toContain("Try again");
  };
  const mount = async (rt: Runtime, desktop: DesktopApi) => {
    window.history.replaceState(null, "", hash);
    render(<App client={rt} desktop={desktop} />);
    await follow();
  };

  it.each(FAILURES)("%s: says it could not be loaded, offers a retry, and recovers by itself when the source returns", async (_mode, data, desk) => {
    const f = failing(data, desk);
    await mount(f.rt, f.desktop);
    unavailable();
    f.back(); await follow();
    recovered([A]);
    expect(decodeURIComponent(window.location.hash)).toBe(hash);
  });

  it("Try again reads at once", async () => {
    const f = failing(...([FAILURES[3][1], FAILURES[3][2]] as const));
    await mount(f.rt, f.desktop);
    f.back();
    for (const b of [...document.querySelectorAll("section.content button")].filter((x) => x.textContent === "Try again")) fireEvent.click(b);
    await pass(100);
    recovered([A]);
  });
});

describe("the question \x27is this the installed app?\x27 fails", () => {
  it("an Approvals screen says it could not ask, offers a retry, and appears by itself once the app answers", async () => {
    const rt = new Runtime(); rt.waiting = [A];
    const desktop = rt.desktop();
    let down = true;
    desktop.features = async () => { if (down) throw new DesktopError(500, RAW); return { approvals: true, agents: true, applications: true }; };
    window.history.replaceState(null, "", "#/approvals");
    render(<App client={rt} desktop={desktop} />);
    await follow();
    expect(text()).not.toContain("part of the installed app");
    expect(text()).not.toContain(RAW);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    down = false; await pass(6_000); await follow();
    expect(screen.getByRole("button", { name: `Review: ${A.title}` })).toBeTruthy();
    expect(badge("Approvals")).toBe("1");
  });

  it("the client says \x27not the installed app\x27 only for an answer that means it; anything else is a question to ask again", async () => {
    const answers_ = (status: number, body: string, type = "application/json") => makeDesktopApi("/", (async () => new Response(body, { status, headers: { "content-type": type } })) as unknown as typeof fetch);
    expect(await answers_(404, "{}").features()).toBeNull();
    expect(await answers_(501, "{}").features()).toBeNull();
    expect(await answers_(200, JSON.stringify({ ok: true })).features()).toBeNull();
    expect(await answers_(200, "<!doctype html>", "text/html").features()).toBeNull();
    for (const [status, body] of [[401, "{}"], [403, "{}"], [500, "{}"], [503, "{}"], [200, "{not json"]] as const) await expect(answers_(status, body).features()).rejects.toBeInstanceOf(DesktopError);
    await expect(makeDesktopApi("/", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch).features()).rejects.toBeInstanceOf(DesktopError);
  });
});
