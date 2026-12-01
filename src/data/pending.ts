// What waits for the person: ONE client-side store, one polling loop, one set of words.
//
// A screen that is left open must follow it without being left and reopened. Screens that show a server PROJECTION of what waits
// (Today, Attention, Summary, dashboards, an approval's detail) read it again when `rev` changes here (hooks/useLiveRead.ts).
// The app's approval reader answers one of five states (agentic_os/projects/pending.py): `ok` (the only state in which a list, a
// count or "nothing" may be shown as an answer), `unavailable`, `stale`, `forbidden`, `unsupported`. Every screen that says how
// many things wait (the menu badge, Approvals, Today, Attention, the dashboards) reads this store, so they cannot disagree and
// none of them can turn "I could not read it" into "0". Where the answer comes from (the installed app's /api/approvals, or the
// `pending` object of a deployment's /priorities) makes no difference: both go through `readingFrom`, and a state means the same.
import type { ApprovalCard, ApprovalListing } from "./desktop";

export type PendingState = "ok" | "unavailable" | "stale" | "forbidden" | "unsupported";
/** `unreported`: nothing has said anything about what waits (a deployment with no pending answer at all): no claim is made either way. */
export type KnownState = PendingState | "unreported";

/** The `status` object of GET /api/approvals and the `pending` object of GET /priorities. */
export interface PendingStatus {
  state: PendingState;
  count: number | null;
  authoritative: boolean;
  reason: string;
  as_of: number | null;
  notes: string[];
  cannot_tell: string;
  dismissals: number | null;
}

/** One answer from a source, before it becomes the store's snapshot. */
export interface Reading {
  state: KnownState;
  reason: string;
  asOf: number | null;
  /** the app's own sentence for an answer that is not authoritative (`status.cannot_tell`), shown as written; it may name a file */
  said?: string;
  /** everything that waits (`ok`), or what last waited (`stale`); empty for every other state */
  cards: ApprovalCard[];
  recent: ApprovalCard[];
  problems: string[];
  /** the number the source gave without a list (a deployment that only reports `pending`) */
  reportedCount: number | null;
  reportedDismissals: number | null;
}

export interface PendingSnapshot {
  /** the first answer (or the first failure) has arrived */
  loaded: boolean;
  source: "desktop" | "projection" | "none";
  state: KnownState;
  reason: string;
  asOf: number | null;
  said: string;
  cards: ApprovalCard[];
  recent: ApprovalCard[];
  problems: string[];
  /** how many wait now: a number only when the state is `ok`, never for any other state */
  count: number | null;
  /** of `count`, how many can be approved or rejected, and how many can only be dismissed */
  toDecide: number | null;
  toDismiss: number | null;
  /** the last known number, for a `stale` answer only. It is never what waits now. */
  lastKnown: number | null;
  /** changes whenever what is known about what waits changes (not on every poll that found the same): screens that show projections re-read on it */
  rev: number;
  /** when the last answer arrived (client clock) */
  readAt: number | null;
}

export const NO_PENDING: PendingSnapshot = {
  loaded: false, source: "none", state: "unreported", reason: "", asOf: null, said: "", cards: [], recent: [], problems: [],
  count: null, toDecide: null, toDismiss: null, lastKnown: null, rev: 0, readAt: null,
};

const STATES: PendingState[] = ["ok", "unavailable", "stale", "forbidden", "unsupported"];
const isState = (s: unknown): s is PendingState => typeof s === "string" && (STATES as string[]).includes(s);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The status object of a payload, or null when the payload carries none (an app that predates it, or a deployment that does not say). */
export function parseStatus(raw: unknown): PendingStatus | null {
  const s = raw as Partial<PendingStatus> | null | undefined;
  if (!s || typeof s !== "object" || !isState(s.state)) return null;
  return {
    state: s.state, count: num(s.count), authoritative: s.authoritative === true && s.state === "ok", reason: typeof s.reason === "string" ? s.reason : "",
    as_of: num(s.as_of), notes: Array.isArray(s.notes) ? s.notes.map(String) : [], cannot_tell: typeof s.cannot_tell === "string" ? s.cannot_tell : "",
    dismissals: num(s.dismissals),
  };
}

/** The ONE place that turns an answer into a reading. A list is read only out of `ok` (and, flagged as last known, out of `stale`). */
export function readingFrom(status: PendingStatus | null, waiting: ApprovalCard[], recent: ApprovalCard[], problems: string[]): Reading {
  // An app that predates `status` answered with a list and no word about whether it could read: that list is its answer.
  // An `ok` the app does not vouch for is no answer either: what it listed is shown as out of date, and with nothing listed nothing is known.
  const state: KnownState = !status ? "ok" : status.state === "ok" && !status.authoritative ? (waiting.length ? "stale" : "unavailable") : status.state;
  const withList = state === "ok" || state === "stale";
  return {
    state, reason: status?.reason ?? "", asOf: status?.as_of ?? null, said: status && state !== "ok" ? status.cannot_tell : "",
    cards: withList ? waiting : [], recent: state === "ok" ? recent : [], problems,
    reportedCount: status && state === "ok" ? status.count : null, reportedDismissals: status && state === "ok" ? status.dismissals : null,
  };
}

/** An answer this app cannot make sense of is not an answer: it must never be read as an empty list. */
const unreadable = (why = "the app's answer could not be understood"): Reading =>
  ({ state: "unavailable", reason: why, asOf: null, cards: [], recent: [], problems: [], reportedCount: null, reportedDismissals: null });

export function fromListing(l: ApprovalListing): Reading {
  const waiting = Array.isArray(l?.waiting) ? l.waiting : null;
  const problems = Array.isArray(l?.problems) ? l.problems.map(String) : [];
  const status = parseStatus(l?.status);
  if (!status) {
    if (l?.status !== undefined && l.status !== null) return unreadable();                 // a state this build does not know is not `ok`
    if (!waiting) return unreadable();                                                    // no status and no list
    if (waiting.length === 0 && problems.length) return unreadable(problems.join("; "));  // an app without `status` that says it could not read
  } else if ((status.state === "ok" || status.state === "stale") && !waiting) return unreadable();
  return readingFrom(status, waiting ?? [], Array.isArray(l.recent) ? l.recent : [], problems);
}

/** A deployment that answers only with the `pending` object of its priorities (no approval list of its own to show). */
export function fromProjection(raw: unknown): Reading {
  const said = (raw as { pending?: unknown } | null | undefined)?.pending;
  const status = parseStatus(said);
  if (!status) return said === undefined || said === null
    ? { state: "unreported", reason: "", asOf: null, cards: [], recent: [], problems: [], reportedCount: null, reportedDismissals: null }
    : unreadable("the deployment's answer could not be understood");
  if (status.state === "ok" && status.count === null) return unreadable("the deployment said ok without saying how many wait");
  return readingFrom(status, [], [], []);
}

export const decidable = (c: ApprovalCard) => !c.requires_dismissal;

export function fromReading(r: Reading, source: PendingSnapshot["source"], prev: PendingSnapshot, now: number): PendingSnapshot {
  const ok = r.state === "ok";
  const dismissals = r.cards.filter((c) => c.requires_dismissal).length;
  const haveList = r.cards.length > 0 || r.reportedCount === null;
  const count = ok ? (haveList ? r.cards.length : r.reportedCount) : null;
  const toDismiss = ok ? (haveList ? dismissals : r.reportedDismissals ?? 0) : null;
  const next: PendingSnapshot = {
    loaded: true, source, state: r.state, reason: r.reason, asOf: r.asOf, said: r.said ?? "", cards: r.cards, recent: r.recent, problems: r.problems,
    count, toDecide: count === null || toDismiss === null ? null : count - toDismiss, toDismiss,
    lastKnown: r.state === "stale" ? r.cards.length : null, rev: prev.rev, readAt: now,
  };
  const same = (a: PendingSnapshot, b: PendingSnapshot) => a.state === b.state && a.reason === b.reason && a.asOf === b.asOf && a.said === b.said && a.count === b.count
    && a.toDismiss === b.toDismiss && a.cards.map(sig).join("|") === b.cards.map(sig).join("|") && a.recent.map(sig).join("|") === b.recent.map(sig).join("|");
  if (!same(prev, next) || !prev.loaded) next.rev = prev.rev + 1;
  return next;
}
const sig = (c: ApprovalCard) => `${c.ref}:${c.state}:${c.requires_dismissal ? "d" : ""}:${c.digest ?? ""}:${(c.decisions ?? []).join(",")}:${c.running ? "r" : ""}:${c.blocked ?? ""}`;

/** The reference of a card in the Approvals route form (`<source>:<id>`), from `<source>/<id>`. */
export function itemOf(ref: string): string | null {
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(ref);
  return m ? `${m[1]}:${m[2]}` : null;
}
/** The approval (`<source>/<id>`) a row of Today, Attention, Summary or a dashboard stands for. The runtime names it `approval:<source>:<id>`
 *  (agentic_os/projects/approval_center.py, `Card.item_id`); `approval:<source>/<id>` is what an older runtime wrote. */
export function approvalRefOf(refs: readonly string[] | undefined): string | null {
  for (const r of refs ?? []) {
    const m = /^approvals?:([A-Za-z0-9_.-]+)[:/]([A-Za-z0-9_.-]+)$/.exec(r);
    if (m) return `${m[1]}/${m[2]}`;
  }
  return null;
}
export function approvalRefOfId(id: string): string | null {
  return approvalRefOf([id]);
}
/** Whether any of these references names an approval, also one whose id the runtime had to hash (`approval:x…`). The row that only says
 *  "I cannot tell" (`approvals:unavailable`, `approvals:state`) is not one. */
export const namesApproval = (refs: readonly string[]): boolean => refs.some((r) => /^approvals?:/.test(r) && r !== "approvals:state" && r !== "approvals:unavailable");
/** The card those references name, among the ones the app listed: the card's own `item_id` is authoritative. */
export function cardNamed(refs: readonly string[], cards: readonly ApprovalCard[]): ApprovalCard | undefined {
  const ref = approvalRefOf(refs);
  return cards.find((c) => (!!c.item_id && refs.includes(c.item_id)) || c.ref === ref);
}
/** Who asked, as the Approvals screen says it: what tells two approvals with the same title apart. */
export const askedBy = (c: Pick<ApprovalCard, "requester_label" | "requested_by">): string => c.requester_label || c.requested_by;
/** The Approvals route item (`<source>:<id>`) those references open; null when they name no approval this app can address. */
export function approvalItemOf(refs: readonly string[], cards: readonly ApprovalCard[]): string | null {
  const found = cardNamed(refs, cards);
  if (found) return `${found.source}:${found.id}`;
  const ref = approvalRefOf(refs);
  return ref ? itemOf(ref) : null;
}

export interface Words { headline: string; detail: string }

export function clock(at: number | null): string {
  if (!at) return "";
  return new Date(at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Whether a screen may say that nothing needs the person. null: it may. Otherwise what it says instead. `failed`: the screen's own last
 *  read failed, so what it shows may be old. A list that is only empty because it is old, or because nobody could read, is never "nothing". */
export function insteadOfNothing(s: Pick<PendingSnapshot, "state" | "reason" | "asOf" | "count">, failed = false): { text: string; unknown: boolean } | null {
  const w = cannotTell(s);
  if (w) return { text: `${w.headline}.`, unknown: true };
  if (failed) return { text: "I cannot tell right now what needs you.", unknown: true };
  if (s.state === "ok" && (s.count ?? 0) > 0) return { text: `${s.count} approval${s.count === 1 ? " is" : "s are"} waiting for you.`, unknown: false };
  return null;
}

/** Plain words for a state that is not an answer; null for `ok` and for `unreported` (nothing to say). The same words wherever the state came from. */
export function cannotTell(s: Pick<PendingSnapshot, "state" | "reason" | "asOf">): Words | null {
  const why = s.reason ? s.reason.charAt(0).toUpperCase() + s.reason.slice(1).replace(/[.]+$/, "") + "." : "";
  switch (s.state) {
    case "unavailable":
      return { headline: "I cannot tell right now what is waiting for you", detail: why || "The approvals could not be read." };
    case "stale":
      return { headline: "I cannot confirm right now what is waiting for you",
        detail: `${why ? why + " " : ""}${s.asOf ? `This is what was waiting at ${clock(s.asOf)}.` : "This is what was waiting when I last could read it."}` };
    case "forbidden":
      return { headline: "I cannot show what is waiting for you here", detail: "Approvals are shown only to the person at the app." };
    case "unsupported":
      return { headline: "This deployment cannot tell what is waiting for you", detail: `Nothing is counted here, so a zero would be wrong.${why ? " " + why : ""}` };
    default:
      return null;
  }
}

export interface Badge { text: string; label: string }
/** The menu badge: the count when it is an answer, "?" when it is not, nothing when the answer is nothing or there is none to give. */
export function badgeOf(s: PendingSnapshot): Badge | null {
  if (!s.loaded || s.state === "unreported") return null;
  if (s.state !== "ok") {
    const w = cannotTell(s)!;
    return { text: "?", label: `${w.headline}` };
  }
  if (!s.count) return null;
  const dismiss = s.toDismiss ?? 0;
  const decide = (s.count ?? 0) - dismiss;
  const parts = [decide ? `${decide} to decide` : "", dismiss ? `${dismiss} to dismiss` : ""].filter(Boolean).join(", ");
  return { text: String(s.count), label: `${s.count} need you (${parts})` };
}

const EMPTY: Reading = { state: "unavailable", reason: "", asOf: null, cards: [], recent: [], problems: [], reportedCount: null, reportedDismissals: null };

export type ReadFn = () => Promise<Reading>;

export interface StoreOptions {
  /** the app is expected to say what waits, so a first failed read is "cannot tell" rather than silence */
  claimOnFailure?: boolean;
  /** how often to read while the page is visible */
  intervalMs?: number;
  now?: () => number;
  source?: PendingSnapshot["source"];
  timeoutMs?: number;
}

/** The promise (docs/PENDING_DECISIONS.md, "How soon"): while the window is visible, every surface shows a change in what waits within
 *  STATE_BOUND_MS. The poll leaves the rest of that time for the read and the screen's own follow-up read. */
export const STATE_BOUND_MS = 10_000;
export const POLL_MS = 5_000;
/** While hidden the app keeps reading, slowly, so the window title and badges are not frozen. Browsers may slow or suspend timers of a
 *  hidden page, so nothing is promised until the page is shown again, when it reads at once. */
export const HIDDEN_POLL_MS = 30_000;
/** A read that has not answered by then has failed: without this, a read that hangs would leave the last answer ("nothing") standing. */
export const READ_TIMEOUT_MS = 15_000;

const statusOf = (e: unknown): number | undefined => (e as { status?: number } | null)?.status;

/** One store, one loop. `refresh` is also what a person's own decision calls (`decided`), so nothing waits for the next tick. */
export class PendingStore {
  private snap: PendingSnapshot = NO_PENDING;
  private subs = new Set<() => void>();
  private seq = 0;               // a read that started before a later change (a decision, a newer read) is dropped when it arrives
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = 0;
  private inFlight = 0;
  private readonly timeout: number;
  private readonly claimOnFailure: boolean;
  private readonly interval: number;
  private readonly now: () => number;
  private readonly source: PendingSnapshot["source"];

  constructor(private readonly read: ReadFn, opts: StoreOptions = {}) {
    this.interval = opts.intervalMs ?? POLL_MS;
    this.now = opts.now ?? (() => Date.now());
    this.source = opts.source ?? "desktop";
    this.timeout = opts.timeoutMs ?? READ_TIMEOUT_MS;
    this.claimOnFailure = opts.claimOnFailure ?? false;
  }

  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  getSnapshot = (): PendingSnapshot => this.snap;
  private set(next: PendingSnapshot) { if (next !== this.snap) { this.snap = next; this.subs.forEach((f) => f()); } }

  /** Read now. Never throws: a failure is itself an answer (`stale` with what was last known, or `unavailable`). */
  async refresh(): Promise<void> {
    const mine = ++this.seq;
    this.inFlight++;
    let reading: Reading | null = null, failure: unknown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      reading = await Promise.race([this.read(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), this.timeout); })]);
    } catch (e) {
      failure = e;
    } finally { clearTimeout(timer); this.inFlight--; }
    if (mine !== this.seq) return;                          // a newer read, or the person's decision, came after this one began
    this.set(reading ? fromReading(reading, this.source, this.snap, this.now()) : this.lapse(failure));
  }

  private lapse(e: unknown): PendingSnapshot {
    const code = statusOf(e);
    const prev = this.snap;
    // A deployment that reports only through its priorities and has never said anything about what waits: no claim either way. Once it has said
    // something, a failure to answer is "cannot tell", never silence (which would leave its last "nothing" standing).
    if (this.source === "projection" && !this.claimOnFailure && (!prev.loaded || prev.state === "unreported")) return fromReading({ ...EMPTY, state: "unreported" }, this.source, prev, this.now());
    let reading: Reading;
    if (code === 401 || code === 403) reading = { ...EMPTY, state: "forbidden", reason: "approvals are shown only to the person at the app" };
    else if (code === 404 || code === 501) reading = { ...EMPTY, state: "unsupported", reason: "this deployment has no pending reader" };
    else if (prev.loaded && (prev.state === "ok" || prev.state === "stale") && prev.cards.length > 0) {
      // the app did not answer: what was last read is kept, said to be that, with the time of that read
      reading = { ...EMPTY, state: "stale", reason: "the app did not answer", asOf: prev.state === "stale" ? prev.asOf : prev.readAt === null ? null : Math.floor(prev.readAt / 1000), cards: prev.cards };
    } else reading = { ...EMPTY, state: "unavailable", reason: code ? "the app could not be read just now" : "the app did not answer" };
    return fromReading(reading, this.source, prev, this.now());
  }

  /** The person decided `ref` and the app confirmed it: drop it from what waits at once (and add the card to Recent), then read to confirm. */
  async decided(ref: string, card?: ApprovalCard): Promise<void> {
    this.seq++;                                            // reads already in flight began before this decision
    const prev = this.snap;
    if (prev.loaded && (prev.state === "ok" || prev.state === "stale")) {
      const cards = prev.cards.filter((c) => c.ref !== ref);
      const recent = card && !card.waiting ? [card, ...prev.recent.filter((c) => c.ref !== ref)].slice(0, 20) : prev.recent;
      this.set(fromReading({ ...EMPTY, state: prev.state, reason: prev.reason, asOf: prev.asOf, said: prev.said, cards, recent, problems: prev.problems }, this.source, prev, this.now()));
    }
    await this.refresh();
  }

  /** Begin the one loop. It reads now, then every `intervalMs` while the page is visible; it stops while hidden and reads at once on return. */
  start(): () => void {
    this.running++;
    if (this.running > 1) return () => this.stop();
    const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
    // a tick never overtakes a read that is still running: starting one would drop the older read's answer, and with a slow app none would ever land
    let lastTick = this.now();
    const tick = () => {
      if (this.inFlight > 0 || (!visible() && this.now() - lastTick < HIDDEN_POLL_MS)) return;
      lastTick = this.now();
      void this.refresh();
    };
    // on return to the foreground: at once, even if a read is in flight (it may have been suspended with the page)
    const onVisible = () => { if (visible()) { lastTick = this.now(); void this.refresh(); } };
    void this.refresh();
    this.timer = setInterval(tick, this.interval);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    if (typeof window !== "undefined") window.addEventListener("focus", onVisible);
    this.detach = () => {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
      if (typeof window !== "undefined") window.removeEventListener("focus", onVisible);
    };
    return () => this.stop();
  }
  private detach: (() => void) | null = null;
  private stop() { this.running = Math.max(0, this.running - 1); if (this.running === 0) { this.detach?.(); this.detach = null; } }
}
