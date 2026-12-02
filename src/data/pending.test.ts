import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_PENDING, PendingStore, badgeOf, cannotTell, fromListing, fromProjection, fromReading, parseStatus, approvalRefOf, itemOf, approvalItemOf, cardNamed, namesApproval, insteadOfNothing, type PendingState } from "./pending";
import { DesktopError } from "./desktop";
import { AS_OF_SECONDS, answers, card, revoked, status } from "../test/pendingFixtures";

const snap = (l: ReturnType<typeof answers.ok>) => fromReading(fromListing(l), "desktop", NO_PENDING, 1_000_000);
const STATES: PendingState[] = ["unavailable", "stale", "forbidden", "unsupported"];

describe("a state that is not an answer can never be read as zero", () => {
  it("only an `ok` answer has a count; every other state has none, and a list only for `ok` and (as last known) `stale`", () => {
    expect(snap(answers.ok([card(), revoked()])).count).toBe(2);
    expect(snap(answers.ok([])).count).toBe(0);
    for (const s of [answers.unavailable(), answers.forbidden(), answers.unsupported()]) {
      const x = snap(s);
      expect([x.count, x.toDecide, x.toDismiss, x.cards.length]).toEqual([null, null, null, 0]);
    }
    const stale = snap(answers.stale([card()]));
    expect(stale.count).toBeNull();                       // what was last known is not what waits now
    expect(stale.lastKnown).toBe(1);
    expect(stale.cards).toHaveLength(1);
  });

  it("a list that rides along with a state that is not an answer is dropped (unavailable, forbidden, unsupported)", () => {
    for (const state of ["unavailable", "forbidden", "unsupported"] as const) {
      const x = snap({ waiting: [card()], recent: [card({ waiting: false })], problems: [], status: status({ state, count: null, authoritative: false }) });
      expect(x.cards).toEqual([]); expect(x.recent).toEqual([]);
    }
  });

  it("splits what can be decided from what can only be dismissed", () => {
    const x = snap(answers.ok([card(), revoked(), card({ id: "b", ref: "writes/b" })]));
    expect([x.count, x.toDecide, x.toDismiss]).toEqual([3, 2, 1]);
  });

  it("an app that predates `status` answered with a list: that is its answer", () => {
    const x = snap(answers.legacy([card()]));
    expect([x.state, x.count]).toEqual(["ok", 1]);
  });

  it("parses the status object defensively", () => {
    expect(parseStatus(undefined)).toBeNull();
    expect(parseStatus({ state: "maybe" })).toBeNull();
    expect(parseStatus({ state: "ok", count: "3" })?.count).toBeNull();
    expect(parseStatus({ state: "ok", count: 3, authoritative: true })?.authoritative).toBe(true);
    expect(parseStatus({ state: "stale", count: 3, authoritative: true })?.authoritative).toBe(false);   // stale is never authoritative
  });
});

describe("the same words, whatever the source", () => {
  it("each state has plain words; ok and 'nobody said' have none", () => {
    const w = (state: PendingState, reason = "", asOf: number | null = null) => cannotTell({ state, reason, asOf });
    expect(w("ok")).toBeNull();
    expect(cannotTell({ state: "unreported", reason: "", asOf: null })).toBeNull();
    expect(w("unavailable", "the approvals could not be read")!.headline).toBe("I cannot tell right now what is waiting for you");
    expect(w("unavailable", "the approvals could not be read")!.detail).toBe("The approvals could not be read.");
    expect(w("stale", "the approvals could not be read", AS_OF_SECONDS)!.detail).toMatch(/This is what was waiting at \d{1,2}:\d{2}/);
    expect(w("forbidden")!.detail).toBe("Approvals are shown only to the person at the app.");
    expect(w("unsupported", "no pending reader for this deployment")!.headline).toBe("This deployment cannot tell what is waiting for you");
  });

  it("the installed app's list and a deployment's priorities produce the same state, the same words and the same badge", () => {
    for (const state of STATES) {
      const desk = fromReading(fromListing({ waiting: [], recent: [], problems: [], status: status({ state, count: null, authoritative: false, reason: "why", as_of: null }) }), "desktop", NO_PENDING, 0);
      const hosted = fromReading(fromProjection({ pending: status({ state, count: null, authoritative: false, reason: "why", as_of: null }) }), "projection", NO_PENDING, 0);
      expect(hosted.state).toBe(desk.state);
      expect(cannotTell(hosted)).toEqual(cannotTell(desk));
      expect(badgeOf(hosted)).toEqual(badgeOf(desk));
    }
  });

  it("a hosted deployment that answers `unsupported` is told as such, not as zero; one that says nothing at all makes no claim", () => {
    const hosted = fromReading(fromProjection({ pending: status({ state: "unsupported", count: null, authoritative: false, reason: "no pending reader for this deployment" }) }), "projection", NO_PENDING, 0);
    expect(cannotTell(hosted)!.headline).toBe("This deployment cannot tell what is waiting for you");
    expect(badgeOf(hosted)).toEqual({ text: "?", label: "This deployment cannot tell what is waiting for you" });
    const silent = fromReading(fromProjection({ summary: "Nothing needs you right now." }), "projection", NO_PENDING, 0);
    expect(silent.state).toBe("unreported");
    expect(badgeOf(silent)).toBeNull();
    expect(cannotTell(silent)).toBeNull();
  });

  it("the badge: a count for an answer, nothing for an empty answer, a question mark (never a number) for anything else", () => {
    expect(badgeOf(snap(answers.ok([])))).toBeNull();
    expect(badgeOf(snap(answers.ok([card(), revoked()])))).toEqual({ text: "2", label: "2 need you (1 to decide, 1 to dismiss)" });
    for (const a of [answers.unavailable(), answers.stale(), answers.forbidden(), answers.unsupported()]) expect(badgeOf(snap(a))!.text).toBe("?");
    expect(badgeOf(NO_PENDING)).toBeNull();                // not loaded yet: nothing is claimed
  });

  it("recognises the approval a row stands for and its route form", () => {
    expect(approvalRefOf(["x", "approval:writes/mission_a1"])).toBe("writes/mission_a1");
    expect(approvalRefOf(["approvals:writes/mission_a1"])).toBe("writes/mission_a1");
    expect(approvalRefOf(["approval:../../etc"])).toBeNull();
    expect(approvalRefOf(undefined)).toBeNull();
    expect(itemOf("writes/mission_a1")).toBe("writes:mission_a1");
    expect(itemOf("nonsense")).toBeNull();
  });

  it("recognises the runtime's own id, `approval:<source>:<id>`, and prefers the listed card's item_id", () => {
    expect(approvalRefOf(["approval:writes:mission_a1"])).toBe("writes/mission_a1");
    expect(approvalItemOf(["approval:writes:mission_a1"], [])).toBe("writes:mission_a1");
    const hashed = card({ item_id: "approval:x0123456789abcdef0123456789abcdef" });
    expect(approvalItemOf(["approval:x0123456789abcdef0123456789abcdef"], [hashed])).toBe("writes:mission_a1");
    expect(cardNamed(["approval:writes:mission_a1"], [card()])?.ref).toBe("writes/mission_a1");
    expect(namesApproval(["approvals:state"])).toBe(false);
    expect(namesApproval(["approvals:unavailable"])).toBe(false);
    expect(namesApproval(["approval:writes:mission_a1"])).toBe(true);
  });
});

describe("an answer nobody can make sense of is never `nothing`", () => {
  it.each([
    ["an empty object", {}],
    ["a state this build does not know", { waiting: [], recent: [], problems: [], status: { state: "paused" } }],
    ["ok without a list", { status: status() }],
    ["no status, an empty list and a problem", { waiting: [], recent: [], problems: ["the approvals could not be read"] }],
  ])("the installed app: %s", (_n, body) => {
    const x = fromReading(fromListing(body as never), "desktop", NO_PENDING, 0);
    expect([x.state, x.count]).toEqual(["unavailable", null]);
    expect(insteadOfNothing(x)).not.toBeNull();
  });
  it("a deployment: ok without a count, or a state this build does not know", () => {
    for (const pending of [status({ count: null }), { state: "paused" }]) {
      const x = fromReading(fromProjection({ pending }), "projection", NO_PENDING, 0);
      expect([x.state, x.count]).toEqual(["unavailable", null]);
    }
  });
  it("says what to say instead of `nothing`: cannot tell, a failed read, or what the app itself still lists", () => {
    expect(insteadOfNothing(snap(answers.ok([])))).toBeNull();
    expect(insteadOfNothing(snap(answers.ok([])), true)).toEqual({ text: "I cannot tell right now what needs you.", unknown: true });
    expect(insteadOfNothing(snap(answers.ok([card()])))).toEqual({ text: "1 approval is waiting for you.", unknown: false });
    expect(insteadOfNothing(snap(answers.unavailable()))!.unknown).toBe(true);
  });
});

describe("the store: one reader, optimistic after the person's own decision, visibility-aware", () => {
  beforeEach(() => { vi.useFakeTimers(); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); });
  afterEach(() => { vi.useRealTimers(); });
  const make = (read: () => Promise<ReturnType<typeof answers.ok>>, opts = {}) => new PendingStore(async () => fromListing(await read()), { now: () => 1_000_000, ...opts });

  it("a decision drops the card from every reader at once, before the confirming read has answered", async () => {
    let n = 0; let release: (l: ReturnType<typeof answers.ok>) => void = () => {};
    const store = make(() => (n++ === 0 ? Promise.resolve(answers.ok([card(), revoked()])) : new Promise((r) => { release = r; })));
    await store.refresh();
    expect(store.getSnapshot().count).toBe(2);
    const done = store.decided("writes/mission_a1", card({ waiting: false, state: "executed_verified", state_words: "Done and verified" }));
    expect(store.getSnapshot().count).toBe(1);                                        // before the re-read answered
    expect(store.getSnapshot().recent.map((c) => c.ref)).toEqual(["writes/mission_a1"]);
    release(answers.ok([revoked()])); await done;
    expect(store.getSnapshot().count).toBe(1);
  });

  it("a read that began before the decision cannot bring the decided card back", async () => {
    let release: (l: ReturnType<typeof answers.ok>) => void = () => {};
    let n = 0;
    const store = make(() => (n++ === 0 ? Promise.resolve(answers.ok([card()])) : n === 2 ? new Promise((r) => { release = r; }) : Promise.resolve(answers.ok([]))));
    await store.refresh();
    const slow = store.refresh();                                                      // a poll is in flight, and still shows the card
    await store.decided("writes/mission_a1");
    release(answers.ok([card()])); await slow;
    expect(store.getSnapshot().count).toBe(0);
  });

  it("polls once per interval, with ONE loop however many screens start it, and stops when the last one leaves", async () => {
    const read = vi.fn(async () => answers.ok([card()]));
    const store = make(read, { intervalMs: 8_000 });
    const stopA = store.start(), stopB = store.start();
    await vi.advanceTimersByTimeAsync(0); expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8_000); expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8_000); expect(read).toHaveBeenCalledTimes(3);
    stopA(); await vi.advanceTimersByTimeAsync(8_000); expect(read).toHaveBeenCalledTimes(4);   // still one loop for the other
    stopB(); await vi.advanceTimersByTimeAsync(40_000); expect(read).toHaveBeenCalledTimes(4);
  });

  it("does not poll while the page is hidden, and reads at once when it is shown again", async () => {
    let state = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    const read = vi.fn(async () => answers.ok([card()]));
    const store = make(read, { intervalMs: 8_000 });
    const stop = store.start();
    await vi.advanceTimersByTimeAsync(0); expect(read).toHaveBeenCalledTimes(1);
    state = "hidden";
    await vi.advanceTimersByTimeAsync(60_000); expect(read).toHaveBeenCalledTimes(1);
    state = "visible"; document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0); expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("when the app does not answer, what was last known is kept and said to be that; with nothing known it is unavailable, not zero", async () => {
    let up = true;
    const store = make(async () => { if (!up) throw new DesktopError(0, "Can't reach the app."); return answers.ok([card()]); });
    await store.refresh(); expect(store.getSnapshot().state).toBe("ok");
    up = false; await store.refresh();
    const s = store.getSnapshot();
    expect([s.state, s.count, s.lastKnown, s.cards.length, s.reason]).toEqual(["stale", null, 1, 1, "the app did not answer"]);
    const fresh = make(async () => { throw new DesktopError(0, "Can't reach the app."); });
    await fresh.refresh();
    expect([fresh.getSnapshot().state, fresh.getSnapshot().count]).toEqual(["unavailable", null]);
  });

  it("maps refusals the same way the app's reader does: 401/403 forbidden, 404/501 unsupported", async () => {
    for (const [code, state] of [[401, "forbidden"], [403, "forbidden"], [404, "unsupported"], [501, "unsupported"]] as const) {
      const store = make(async () => { throw new DesktopError(code, "x"); });
      await store.refresh();
      expect([store.getSnapshot().state, store.getSnapshot().count]).toEqual([state, null]);
    }
  });

  it("a read that hangs is given up on: the last `nothing` does not stand", async () => {
    let hang = false;
    const store = make(() => (hang ? new Promise<never>(() => {}) : Promise.resolve(answers.ok([]))), { intervalMs: 8_000, timeoutMs: 15_000 });
    const stop = store.start();
    await vi.advanceTimersByTimeAsync(0); expect(store.getSnapshot().count).toBe(0);
    hang = true;
    await vi.advanceTimersByTimeAsync(8_000 + 15_000);
    expect([store.getSnapshot().state, store.getSnapshot().count]).toEqual(["unavailable", null]);
    stop();
  });

  it("an app slower than the poll interval is still heard: a tick does not overtake a read in flight", async () => {
    const read = vi.fn(() => new Promise<ReturnType<typeof answers.ok>>((r) => setTimeout(() => r(answers.ok([card()])), 11_000)));
    const store = make(read, { intervalMs: 8_000, timeoutMs: 15_000 });
    const stop = store.start();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(store.getSnapshot().count).toBe(1);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(read.mock.calls.length).toBeLessThanOrEqual(5);
    stop();
  });

  it("`rev` moves when the content under the same card moves", async () => {
    let digest = "d".repeat(64);
    const store = make(async () => answers.ok([card({ digest })]));
    await store.refresh(); const r1 = store.getSnapshot().rev;
    digest = "f".repeat(64); await store.refresh();
    expect(store.getSnapshot().rev).toBe(r1 + 1);
  });

  it("a deployment that has said what waits and then fails to answer cannot tell, rather than falling silent", async () => {
    let up = true;
    const store = new PendingStore(async () => { if (!up) throw new Error("down"); return fromProjection({ pending: status() }); }, { source: "projection" });
    await store.refresh(); expect(store.getSnapshot().count).toBe(0);
    up = false; await store.refresh();
    expect([store.getSnapshot().state, store.getSnapshot().count]).toEqual(["unavailable", null]);
  });

  it("a deployment known only through its priorities that fails to answer makes no claim", async () => {
    const store = new PendingStore(async () => { throw new Error("down"); }, { source: "projection" });
    await store.refresh();
    expect(store.getSnapshot().state).toBe("unreported");
  });

  it("`rev` moves when what is known moves, not on every identical poll", async () => {
    const store = make(async () => answers.ok([card()]));
    await store.refresh(); const r1 = store.getSnapshot().rev;
    await store.refresh(); await store.refresh();
    expect(store.getSnapshot().rev).toBe(r1);
  });
});
