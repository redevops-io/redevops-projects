// The Projects API client — the ONE seam between the UI and the Runtime. A MockDataClient
// serves the sample projections so the app runs standalone; the HttpDataClient talks to
// the agentic-os Projects API (thin read/action surface over go_live, ProviderSetupGuide/
// verify_setup, and Mission/Attention/Discovery projections). Views depend only on this
// interface, so the Runtime can evolve without a frontend rewrite.
import type {
  ActivityEvent, AppCapability, AppsConnectInfo, AttentionItem, ConnectOutcome, ContextSource, DeploymentInspection,
  DiscoveryFinding, MissionSummary, MissionDetail, MissionTemplate, ProjectOverview, ProjectRef,
  RuntimeHealth, ViewRef, SidekickContext, SidekickReply, SocialMissionView, SourceProposal, TodayDetail, TodayFeed,
  TodayItemOptions, WorkflowSummary, CaptureItem, BatchRequest, BatchResult, UndoResult, TodayNotifications,
  NotificationPrefs,
} from "./types";
import type { DashAction, DashCatalog, DashDrill, DashFilters, DashLayout, DashView, Dashboard } from "./dashboards";
import * as mock from "./mock";
import { MockToday, TodayApiError } from "./mockToday";
import { appIdentity } from "./appIdentity";

export { TodayApiError };

export interface DataClient {
  listProjects(): Promise<ProjectRef[]>;
  getOverview(projectId: string): Promise<ProjectOverview>;
  getMissions(projectId: string): Promise<MissionSummary[]>;
  getMissionDetail(projectId: string, missionId: string): Promise<MissionDetail>;
  getWorkflows(projectId: string): Promise<WorkflowSummary[]>;
  getAttention(projectId: string): Promise<AttentionItem[]>;
  /** The deployment's cross-app "what needs me" answer. Only its `pending` object (what waits for the person, and whether that is known) is read here. */
  getPriorities?(projectId: string): Promise<{ pending?: unknown }>;
  getDiscovery(projectId: string): Promise<DiscoveryFinding[]>;
  getApps(projectId: string): Promise<AppCapability[]>;
  /** The desktop app's notes and business applications beside the apps list; null where the server has none (a hosted or sample deployment). */
  getAppsConnectInfo(): Promise<AppsConnectInfo | null>;
  getSources(projectId: string): Promise<ContextSource[]>;
  getRuntime(projectId: string): Promise<RuntimeHealth>;
  getTemplates(projectId: string): Promise<MissionTemplate[]>;
  getActivity(projectId: string): Promise<ActivityEvent[]>;
  getDeploymentInspection(projectId: string): Promise<DeploymentInspection>;
  getSocialIntelligence(projectId: string): Promise<SocialMissionView>;
  getInteractive?(ref: ViewRef, project: string): Promise<{view_id: string; native_url?: string; origin: {thread_id: string; ref: string}}>;
  askSidekick(ctx: SidekickContext, text: string): Promise<SidekickReply>;
  proposeSource(projectId: string, text: string): Promise<SourceProposal>;
  confirmSources(projectId: string, sources: SourceProposal["sources"], confirmedBy: string): Promise<ContextSource[]>;
  // `fields`: what the person typed on the app's card. The server checks it with the app and keeps it only if the app accepted it.
  connectApp(provider: string, fields?: Record<string, string>): Promise<ConnectOutcome>;
  disconnectApp(provider: string): Promise<ConnectOutcome>;
  checkApp(provider: string): Promise<ConnectOutcome>;
  // Today — outcome-first feed. approve() binds the exact payload_digest the user reviewed; the server refuses
  // (409 stale_approval) if the content, recipients or attempt changed since.
  getToday(projectId: string): Promise<TodayFeed>;
  getTodayItem(projectId: string, itemId: string, opts?: TodayItemOptions): Promise<TodayDetail>;
  approveToday(projectId: string, itemId: string, req: { payload_digest: string; targets?: string[]; identity_id?: string }): Promise<TodayDetail>;
  snoozeToday(projectId: string, itemId: string, seconds: number): Promise<TodayDetail>;
  dismissToday(projectId: string, itemId: string): Promise<TodayDetail>;
  simulateTodayOutcome(projectId: string, itemId: string): Promise<TodayDetail>;
  // Quick Capture — a durable intake. Never sends or approves; routes to a reminder, a case, or Intake.
  capture(projectId: string, content: string, source?: string): Promise<CaptureItem>;
  listCaptures(projectId: string, status?: string): Promise<CaptureItem[]>;
  resolveCapture(projectId: string, captureId: string, caseId: string): Promise<CaptureItem>;
  archiveCapture(projectId: string, captureId: string): Promise<CaptureItem>;
  // Batch triage: reversible actions only (the server refuses approve). One undo token covers what succeeded.
  batchToday(projectId: string, req: BatchRequest): Promise<BatchResult>;
  undoBatch(projectId: string, token: string): Promise<UndoResult>;
  // Notifications are derived from Today; only genuinely actionable items interrupt.
  getNotifications(projectId: string): Promise<TodayNotifications>;
  ackNotifications(projectId: string, keys: string[]): Promise<{ acknowledged: number }>;
  setNotificationPrefs(projectId: string, prefs: Partial<NotificationPrefs> & { clear_quiet?: boolean }): Promise<NotificationPrefs>;
  // Dashboards — analytical projections the runtime computes; the UI renders them verbatim. A drill-down lists the
  // records one number counted; saved views are the viewer's own; an action hands a finding to a governed surface.
  getDashboardCatalog(): Promise<DashCatalog>;
  getDashboard(id: string, filters?: DashFilters, fresh?: boolean): Promise<Dashboard>;
  getDashboardDrill(id: string, key: string, filters?: DashFilters): Promise<DashDrill>;
  listDashboardViews(dashboard?: string): Promise<DashView[]>;
  saveDashboardView(view: { id?: string; name: string; dashboard: string; filters: DashFilters; layout: DashLayout; is_default?: boolean }): Promise<DashView>;
  deleteDashboardView(id: string): Promise<void>;
  trackDashboardFinding(id: string, key: string, filters?: DashFilters, note?: string): Promise<{ tracked: boolean }>;
  runDashboardAction(action: DashAction): Promise<unknown>;
}

interface DashFixtures { catalog: DashCatalog; dashboards: Record<string, Dashboard>; drills: Record<string, DashDrill> }

function dashQuery(f: DashFilters = {}, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams(extra);
  for (const k of ["project", "days", "since", "until", "product", "environment", "platform"] as const) {
    const v = f[k];
    if (v !== undefined && v !== "" && v !== 0) q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

export class MockDataClient implements DataClient {
  async listProjects() { return [mock.PROJECT]; }
  async getOverview() { return mock.OVERVIEW; }
  async getMissions() { return mock.MISSIONS; }
  async getMissionDetail(_p: string, missionId: string) { return mock.missionDetail(missionId); }
  async getWorkflows() { return mock.WORKFLOWS; }
  async getAttention() { return mock.ATTENTION; }
  async getPriorities() { return {}; }                    // the sample has no pending reader: it says nothing about what waits
  async getDiscovery() { return mock.DISCOVERY; }
  // Live connection set so Connect updates apps + template readiness standalone too.
  private connected = new Set<string>(["whatsapp_business", "hubspot", "slack", "stripe", "polar"]);
  async getApps(): Promise<AppCapability[]> {
    return mock.APPS.map((a) => this.connected.has(a.provider)
      ? { ...a, state: a.state === "NOT_CONNECTED" ? "VERIFIED_READ" as const : a.state, health: "ok" as const }
      : { ...a, state: "NOT_CONNECTED" as const, health: "mut" as const });
  }
  async getAppsConnectInfo(): Promise<AppsConnectInfo | null> { return null; }
  async connectApp(provider: string, fields: Record<string, string> = {}): Promise<ConnectOutcome> {
    const app = mock.APPS.find((a) => a.provider === provider);
    const missing = (app?.credential_fields ?? []).filter((f) => f.secret && !f.optional && !(fields[f.name] ?? "").trim());
    if (missing.length) throw new TodayApiError(422, "invalid", `Fill in: ${missing.map((f) => f.label).join(", ")}.`);
    this.connected.add(provider);
    return { provider, state: "VERIFIED_READ", connected: true, verified: true, detail: `Connected to ${app?.display_name ?? provider} (sample: nothing was checked).` };
  }
  async disconnectApp(provider: string): Promise<ConnectOutcome> {
    this.connected.delete(provider);
    return { provider, state: "NOT_CONNECTED", connected: false, detail: "Disconnected (sample)." };
  }
  async checkApp(provider: string): Promise<ConnectOutcome> {
    return { provider, state: "VERIFIED_READ", connected: this.connected.has(provider), verified: this.connected.has(provider), detail: "Sample: nothing was checked." };
  }
  async getSources() { return mock.SOURCES; }
  async getRuntime() { return mock.RUNTIME; }
  async getTemplates() {
    // recompute readiness against the live connection set (app labels map via APP_ID; sources stay ready)
    return mock.TEMPLATES.map((t) => ({
      ...t,
      readiness: t.readiness.map((r) => mock.APP_ID[r.label]
        ? { ...r, ready: this.connected.has(mock.APP_ID[r.label]) }
        : r),
    }));
  }
  async getActivity() { return mock.ACTIVITY; }
  async getDeploymentInspection() { return mock.DEPLOYMENT_INSPECTION; }
  async getSocialIntelligence() { return mock.SOCIAL_INTELLIGENCE; }
  private today: MockToday;
  constructor(clock?: () => number) { this.today = new MockToday(clock); }
  async getToday(_p?: string) { return this.today.feed(); }
  async getTodayItem(_p: string, id: string, o?: TodayItemOptions) { return this.today.item(id, o); }
  async approveToday(_p: string, id: string, req: { payload_digest: string; targets?: string[]; identity_id?: string }) { return this.today.approve(id, req); }
  async snoozeToday(_p: string, id: string, seconds: number) { return this.today.snooze(id, seconds); }
  async dismissToday(_p: string, id: string) { return this.today.dismiss(id); }
  async simulateTodayOutcome(_p: string, id: string) { return this.today.simulateOutcome(id); }
  async capture(_p: string, content: string, source = "manual") { return this.today.capture(content, source); }
  async listCaptures(_p: string, status?: string) { return this.today.listCaptures(status); }
  async resolveCapture(_p: string, id: string, caseId: string) { return this.today.resolveCapture(id, caseId); }
  async archiveCapture(_p: string, id: string) { return this.today.archiveCapture(id); }
  async batchToday(_p: string, req: BatchRequest) { return this.today.batch(req); }
  async undoBatch(_p: string, token: string) { return this.today.undo(token); }
  async getNotifications(_p?: string) { return this.today.notifications(); }
  async ackNotifications(_p: string, keys: string[]) { return this.today.ack(keys); }
  async setNotificationPrefs(_p: string, prefs: Partial<NotificationPrefs> & { clear_quiet?: boolean }) { return this.today.setPrefs(prefs); }
  async askSidekick(ctx: SidekickContext, text: string) {
    if (ctx.objectRef?.startsWith("dashboard:")) {
      const [id, key] = ctx.objectRef.slice("dashboard:".length).split("#");
      const fx = await this.fixtures();
      const dr = key ? fx.drills[`${id}|${this.lastProject}|${key}`] ?? fx.drills[`${id}||${key}`] : undefined;
      if (dr) return { text: `${dr.title}: ${dr.total} record(s). ${dr.note} Sources: ${dr.sources.map((x) => `${x.label} (${x.state})`).join("; ") || "none"}. (Example data.)`,
                       actions: [{ label: "Open dashboards", kind: "navigate", ref: "dashboards" }] };
    }
    return scriptedReply(ctx, text);
  }
  // Dashboards: example projections generated by the runtime's own builders (code-split; loaded only when standalone).
  private fx?: Promise<DashFixtures>;
  private fixtures(): Promise<DashFixtures> { return (this.fx ??= import("./mockDashboards.json").then((m) => ((m as any).default ?? m) as DashFixtures)); }
  private lastProject = "";
  private views: DashView[] = [];
  async getDashboardCatalog() { return (await this.fixtures()).catalog; }
  async getDashboard(id: string, f: DashFilters = {}) {
    const fx = await this.fixtures();
    this.lastProject = f.project ?? "";
    const d = fx.dashboards[`${id}|${f.project ?? ""}`] ?? fx.dashboards[`${id}|`];
    if (!d) throw new TodayApiError(404, "not_found", "no such dashboard");
    return d;
  }
  async getDashboardDrill(id: string, key: string, f: DashFilters = {}) {
    const fx = await this.fixtures();
    const d = fx.drills[`${id}|${f.project ?? ""}|${key}`] ?? fx.drills[`${id}||${key}`];
    if (!d) throw new TodayApiError(404, "not_found", "no such record list");
    return d;
  }
  async listDashboardViews(dashboard?: string) { return this.views.filter((v) => !dashboard || v.dashboard === dashboard); }
  async saveDashboardView(v: { id?: string; name: string; dashboard: string; filters: DashFilters; layout: DashLayout; is_default?: boolean }) {
    if (!v.name.trim()) throw new TodayApiError(422, "bad_name", "a view needs a name of 1 to 80 characters");
    const extra = Object.keys(v).filter((k) => !["id", "name", "dashboard", "filters", "layout", "is_default"].includes(k));
    if (extra.length) throw new TodayApiError(422, "invalid", "body must be {name, dashboard, filters?, layout?, is_default?, id?}");   // as the runtime does
    const now = Date.now() / 1000;
    if (v.is_default) this.views.forEach((x) => { if (x.dashboard === v.dashboard) x.is_default = false; });
    const prev = this.views.find((x) => x.id === v.id);
    const out: DashView = { id: prev?.id ?? `view-${Math.random().toString(16).slice(2, 18).padEnd(16, "0")}`, name: v.name.trim(), dashboard: v.dashboard,
      filters: v.filters, layout: v.layout, is_default: !!v.is_default, created_at: prev?.created_at ?? now, updated_at: now };
    this.views = [...this.views.filter((x) => x.id !== out.id), out];
    return out;
  }
  async deleteDashboardView(id: string) { this.views = this.views.filter((x) => x.id !== id); }
  async trackDashboardFinding(_id: string, key: string) { await this.today.capture(`Dashboard finding: ${key}`, "manual"); return { tracked: true }; }
  async runDashboardAction(_a: DashAction) { throw new TodayApiError(501, "unsupported", "The example data has no connected product to act on."); }
  async proposeSource(projectId: string, text: string) { return scriptedSourceProposal(projectId, text); }
  async confirmSources(_projectId: string, sources: SourceProposal["sources"]) {
    // A mock connect: reflect each proposed source back as a freshly-connected ContextSource.
    return sources.map((s, i): ContextSource => ({
      source_id: `new-${i}`, name: s.name || s.location || s.kind, kind: (s.kind as ContextSource["kind"]) || "files",
      provider: s.provider, location: s.location, access_mode: (s.access_mode as ContextSource["access_mode"]) || "read_only",
      indexing_policy: (s.indexing_policy as ContextSource["indexing_policy"]) || "automatic", refresh_policy: "on_change",
      exposure_class: "internal", health: { state: "healthy", detail: "Connected", last_observed_at: "just now" },
      stats: s.kind === "files" ? { discovered: 12, indexed: 12, skipped: 0 }
        : s.kind === "database" ? { schemas: (s.allowed_schemas || []).length || 2, tables: 42 }
        : s.kind === "cloud_files" ? { files: 128, indexed: 128 } : {}, allowed_paths: [],
      allowed_schemas: s.allowed_schemas || [], allowed_tables: [], allowed_content_types: s.allowed_content_types || [],
      denied: [], last_verified: "just now", source_fingerprint: "mock", source_runtime: "context", source_refs: [`source:new-${i}`],
    }));
  }
}

// A deterministic "use my X as context" interpreter — mirrors the backend propose_sources.
export function scriptedSourceProposal(projectId: string, text: string): SourceProposal {
  const t = text.toLowerCase();
  const sources: SourceProposal["sources"] = [];
  const assumptions: string[] = [];
  const questions: string[] = [];
  const quoted = text.match(/"([^"\r\n]+)"/);
  const path = quoted ?? text.match(/(~?\/[\w./-]+)/);
  if (path) {
    sources.push({ kind: "files", location: path[1], provider: "", access_mode: "read_only", allowed_content_types: [], allowed_schemas: [], indexing_policy: "automatic", name: path[1].split("/").filter(Boolean).pop() ?? path[1] });
    assumptions.push(`${path[1]} — read-only, automatic indexing, common document types`);
  }
  if (t.includes("postgres") || t.includes("database")) {
    sources.push({ kind: "database", location: "localhost/customer_ops", provider: "postgres", access_mode: "read_only", allowed_content_types: [], allowed_schemas: [], indexing_policy: "automatic", name: "customer_ops" });
    assumptions.push("localhost/customer_ops — read-only connection");
    questions.push("Which schemas/tables may be used as context?");
  }
  if (t.includes("google drive") || t.includes("gdrive")) {
    sources.push({ kind: "cloud_files", location: "Google Drive", provider: "google_drive", access_mode: "read_only", allowed_content_types: [], allowed_schemas: [], indexing_policy: "automatic", name: "Google Drive" });
    assumptions.push("Google Drive — connect via provider OAuth, then pick folders");
  }
  return { project_id: projectId, sources, assumptions, questions };
}

// A deterministic Sidekick stand-in until the real conversational backend is wired. It
// honours the context contract — "this" resolves to ctx.objectRef — exactly as the real
// one must.
export function scriptedReply(ctx: SidekickContext, text: string): SidekickReply {
  const t = text.toLowerCase();
  // External Agent Gateway entrances — resolve the goal, hand off via a navigate action (mirrors the
  // backend sidekick_reply; Sidekick contains no workflow).
  if ((t.includes("inspect") || t.includes("check") || t.includes("review") || t.includes("audit")) &&
      (t.includes("deployment") || t.includes("demo") || t.includes("infra"))) {
    return { text: "Starting 'Inspect current ReDevOps demo deployments' — Edge Sentinel examines the live deployment read-only; any remediation is governed and simulated, so the live SOC is never changed.", actions: [{ label: "Open inspection", kind: "navigate", ref: "inspection" }] };
  }
  if (t.includes("social intelligence") || t.includes("market signal") ||
      ((t.includes("find") || t.includes("discussions")) && (t.includes("social") || t.includes("struggling") || t.includes("reddit")))) {
    return { text: "Opening Social Intelligence — evidence-backed opportunities from permitted sources, with each provider's real availability (Reddit policy-scoped; Meta/Muse unverified).", actions: [{ label: "Open social intelligence", kind: "navigate", ref: "social" }] };
  }
  if (t.includes("two approver") || t.includes("$500")) {
    return { text: `Proposed on ${ctx.objectRef ?? "this workflow"}: refunds above $500 require two approvers. Governed policy change — confirm to commit.`, actions: [{ label: "Confirm", kind: "commit" }] };
  }
  if (t.includes("why") && t.includes("approv")) {
    return { text: "This is billing.refund.execute — a tier-4 action that moves money, so policy requires your approval. It runs under a GovernedEnvelope and is verified by re-reading the refund." };
  }
  if (t.includes("affected") || t.includes("which active mission")) {
    return { text: "The Stripe refund-API finding affects 1 workflow, 1 active Mission (#4821), and 4 scheduled Missions.", actions: [{ label: "Pause scheduled", kind: "pause" }] };
  }
  if ((t.includes("refund") && t.includes("whatsapp")) || t.includes("connect whatever") || t.includes("handle refund")) {
    return { text: "I'd wire: WhatsApp → HubSpot → Stripe → Slack approval → refund → verify → reply. You already have Slack, HubSpot, Stripe; still needed: WhatsApp. Refund needs approval; Stripe test mode first.", actions: [{ label: "Set this up", kind: "setup" }, { label: "Change something", kind: "edit" }] };
  }
  return { text: "I can turn that into a governed Mission across your connected apps. Want me to propose the steps?" };
}

// The demo sandbox is keyed by this id. It is kept in localStorage (not sessionStorage) so that restarting the desktop
// app — or reopening a browser — reconnects to the SAME server-side ledger instead of starting an empty one. A real
// deployment keys state by authenticated tenant + actor instead; this id then carries no authority at all.
function newSession(): string {
  const k = "redevops.today.session";
  const fresh = () => Math.random().toString(36).slice(2, 12);
  for (const store of ["localStorage", "sessionStorage"] as const) {
    try {
      const s = window[store]; const have = s.getItem(k);
      if (have) return have;
      const id = fresh(); s.setItem(k, id); return id;
    } catch { /* this store is blocked; try the next */ }
  }
  return fresh();                                                    // a per-load id still isolates
}

// ── one request path: timeouts and failures become typed errors the UI can explain ─────────────────────────────────
const REQUEST_TIMEOUT_MS = 15_000;
/** A model-backed answer can legitimately take 6 to 30 seconds, so Sidekick waits far longer than an ordinary read. */
export const SIDEKICK_TIMEOUT_MS = 120_000;
// Connect & verify waits for the app itself to answer (the server gives each check up to 15 s), so it gets more than a plain request.
const CONNECT_TIMEOUT_MS = 40_000;
async function request(url: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (typeof r.text !== "function" || r.status === 204 || r.status === 304) return r;
    // the body is read inside the time limit: an answer that starts and never ends must not leave a screen waiting for ever
    const body = await r.text();
    return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new TodayApiError(0, "timeout", "The runtime took too long to answer.");
    throw new TodayApiError(0, "network", "Can't reach the runtime.");
  } finally { clearTimeout(timer); }
}
/** An answer that is not what it claims to be is a failure with plain words, never the parser's own. */
async function read<T>(r: Response): Promise<T> {
  try { return (await r.json()) as T; }
  catch { throw new TodayApiError(r.status, "unreadable", "The app's answer could not be read."); }
}
async function failure(r: Response, path: string): Promise<TodayApiError> {
  let code = "error", msg = `The app answered with error ${r.status}.`;
  void path;
  try {
    const d = (await r.json())?.detail;
    if (r.status >= 500 && typeof d === "string") msg = "The app had an internal error.";
    else if (typeof d === "string" && d) msg = d;
    else if (d && typeof d === "object") { code = d.error ?? d.code ?? code; msg = d.detail ?? d.message ?? msg; }
  } catch { /* keep the generic message */ }
  return new TodayApiError(r.status, code, msg);
}

/** The time zone of the computer this page runs on: its name (America/New_York) and its offset east of UTC now, in minutes. */
export function clockOfThisComputer(): { tz?: string; tz_offset_minutes: number } {
  let tz: string | undefined;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { tz = undefined; }
  return { ...(tz && tz.length <= 64 ? { tz } : {}), tz_offset_minutes: -new Date().getTimezoneOffset() };
}

export type ConnectionKind = "unavailable" | "unauthenticated" | "incompatible" | "unsupported" | "error";
export interface ConnectionProblem { kind: ConnectionKind; title: string; detail: string; retryable: boolean }
// The same words in the browser and the desktop shell. "Unavailable" is the only retryable-by-waiting state.
export function classifyConnectionError(e: unknown): ConnectionProblem {
  // Only a typed API/transport failure can say anything about the runtime. An unrelated bug must not claim an outage.
  if (!(e instanceof TodayApiError)) return { kind: "error", retryable: true, title: "Something went wrong", detail: (e as Error)?.message || String(e) };
  const a = e, status = a.status, code = a.code;
  if (status === 0 || (status >= 500 && status !== 501))
    return appIdentity.installed
      // the app on this computer: its data is here, and there is no server or administrator to point at (UIA-12)
      ? { kind: "unavailable", retryable: true, title: status === 0 ? "The app isn't responding" : "The app ran into a problem",
          detail: status === 0 ? "Nothing you saved is lost. This page keeps trying and refreshes by itself when the app answers again."
            : "Nothing you saved is lost. This page tries again by itself; if this stays, quit the app and open it again." }
      : { kind: "unavailable", retryable: true, title: "The runtime isn't responding",
          detail: "Your work is safe — everything is saved on the server. We'll keep trying and this will refresh by itself." };
  if (status === 401 || status === 403)
    return appIdentity.installed
      ? { kind: "unauthenticated", retryable: false, title: "This page is no longer signed in",
          detail: `Go back to the ${appIdentity.name} window and open the app from there to sign in again. Nothing was changed.` }
      : { kind: "unauthenticated", retryable: false, title: "This deployment didn't accept your sign-in",
          detail: "Check the connection settings or ask your administrator for access. Nothing was changed." };
  if (status === 501) return { kind: "unsupported", retryable: false, title: "This deployment doesn't provide this feature", detail: a.message || "" };
  if (status === 404 && code === "error")
    return { kind: "incompatible", retryable: false, title: "This deployment is out of date",
             detail: "It doesn't have the Today feed yet. Update the runtime, then reconnect." };
  return { kind: "error", retryable: true, title: "Something went wrong", detail: a.message };
}

export class HttpDataClient implements DataClient {
  constructor(private base: string) {}
  private async get<T>(path: string): Promise<T> {
    const r = await request(this.base.replace(/\/$/, "") + path, { headers: { Accept: "application/json" } });
    if (!r.ok) throw await failure(r, path);
    return read<T>(r);
  }
  listProjects() { return this.get<ProjectRef[]>("/api/projects"); }
  getOverview(id: string) { return this.get<ProjectOverview>(`/api/projects/${id}/overview`); }
  getMissions(id: string) { return this.get<MissionSummary[]>(`/api/projects/${id}/missions`); }
  getMissionDetail(id: string, mid: string) { return this.get<MissionDetail>(`/api/projects/${id}/missions/${mid}`); }
  getWorkflows(id: string) { return this.get<WorkflowSummary[]>(`/api/projects/${id}/workflows`); }
  getAttention(id: string) { return this.get<AttentionItem[]>(`/api/projects/${id}/attention`); }
  getPriorities(id: string) { return this.get<{ pending?: unknown }>(`/api/projects/${id}/priorities`); }
  getDiscovery(id: string) { return this.get<DiscoveryFinding[]>(`/api/projects/${id}/discovery`); }
  getApps(id: string) { return this.get<AppCapability[]>(`/api/projects/${id}/apps`); }
  getSources(id: string) { return this.get<ContextSource[]>(`/api/projects/${id}/sources`); }
  getRuntime(id: string) { return this.get<RuntimeHealth>(`/api/projects/${id}/runtime`); }
  getTemplates(id: string) { return this.get<MissionTemplate[]>(`/api/projects/${id}/templates`); }
  getActivity(id: string) { return this.get<ActivityEvent[]>(`/api/projects/${id}/activity`); }
  getDeploymentInspection(id: string) { return this.get<DeploymentInspection>(`/api/projects/${id}/deployment-inspection`); }
  getSocialIntelligence(id: string) { return this.get<SocialMissionView>(`/api/projects/${id}/social-intelligence`); }
  private async post<T>(path: string, body: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    const r = await request(this.base.replace(/\/$/, "") + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, timeoutMs);
    if (!r.ok) throw await failure(r, path);
    return read<T>(r);
  }
  // Today calls carry a per-tab session id so an anonymous demo gets its own sandbox ledger server-side.
  private session = newSession();
  private async today<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    const r = await request(this.base.replace(/\/$/, "") + path, {
      method, headers: { Accept: "application/json", "X-Demo-Session": this.session, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw await failure(r, path);
    return read<T>(r);
  }
  getToday(id: string) { return this.today<TodayFeed>("GET", `/api/projects/${id}/today`); }
  getTodayItem(id: string, itemId: string, o: TodayItemOptions = {}) {
    const q = new URLSearchParams();
    if (o.targets?.length) q.set("targets", o.targets.join(","));
    if (o.identityId) q.set("identity_id", o.identityId);
    return this.today<TodayDetail>("GET", `/api/projects/${id}/today/${encodeURIComponent(itemId)}${q.size ? `?${q}` : ""}`);
  }
  approveToday(id: string, itemId: string, req: { payload_digest: string; targets?: string[]; identity_id?: string }) {
    return this.today<TodayDetail>("POST", `/api/projects/${id}/today/${encodeURIComponent(itemId)}/approve`, req);
  }
  snoozeToday(id: string, itemId: string, seconds: number) { return this.today<TodayDetail>("POST", `/api/projects/${id}/today/${encodeURIComponent(itemId)}/snooze`, { seconds }); }
  dismissToday(id: string, itemId: string) { return this.today<TodayDetail>("POST", `/api/projects/${id}/today/${encodeURIComponent(itemId)}/dismiss`, {}); }
  simulateTodayOutcome(id: string, itemId: string) { return this.today<TodayDetail>("POST", `/api/projects/${id}/today/${encodeURIComponent(itemId)}/simulate-outcome`, {}); }
  // "tomorrow" and "Friday" are the person's own days: the server is told their time zone (and its current offset, for a server that cannot
  // read zone names), so a reminder is set for 09:00 on their clock, not UTC (UIA-09)
  capture(id: string, content: string, source = "manual") { return this.today<CaptureItem>("POST", `/api/projects/${id}/capture`, { content, source, ...clockOfThisComputer() }); }
  listCaptures(id: string, status?: string) { return this.today<CaptureItem[]>("GET", `/api/projects/${id}/capture${status ? `?status=${encodeURIComponent(status)}` : ""}`); }
  resolveCapture(id: string, captureId: string, caseId: string) { return this.today<CaptureItem>("POST", `/api/projects/${id}/capture/${encodeURIComponent(captureId)}/resolve`, { case_id: caseId }); }
  archiveCapture(id: string, captureId: string) { return this.today<CaptureItem>("POST", `/api/projects/${id}/capture/${encodeURIComponent(captureId)}/archive`, {}); }
  batchToday(id: string, req: BatchRequest) { return this.today<BatchResult>("POST", `/api/projects/${id}/today/batch`, req); }
  undoBatch(id: string, token: string) { return this.today<UndoResult>("POST", `/api/projects/${id}/today/batch/undo`, { token }); }
  getNotifications(id: string) { return this.today<TodayNotifications>("GET", `/api/projects/${id}/today/notifications`); }
  ackNotifications(id: string, keys: string[]) { return this.today<{ acknowledged: number }>("POST", `/api/projects/${id}/today/notifications/ack`, { keys }); }
  setNotificationPrefs(id: string, prefs: Partial<NotificationPrefs> & { clear_quiet?: boolean }) { return this.today<NotificationPrefs>("PUT", `/api/projects/${id}/today/notification-prefs`, prefs); }
  getInteractive(ref: ViewRef, project: string) {
    const query = new URLSearchParams({ thread: ref.thread_id, project });
    return this.get<{view_id: string; native_url?: string; origin: {thread_id: string; ref: string}}>(`/api/products/interactive/${encodeURIComponent(ref.view_id)}?${query}`);
  }
  askSidekick(ctx: SidekickContext, text: string) { return this.post<SidekickReply>("/api/sidekick", { ctx: { ...ctx, ...browserZone() }, text }, SIDEKICK_TIMEOUT_MS); }
  proposeSource(projectId: string, text: string) { return this.post<SourceProposal>("/api/sources/propose", { project_id: projectId, text }); }
  confirmSources(projectId: string, sources: SourceProposal["sources"], confirmedBy: string) {
    return this.post<ContextSource[]>("/api/sources/confirm", { project_id: projectId, sources, confirmed_by: confirmedBy });
  }
  async getAppsConnectInfo(): Promise<AppsConnectInfo | null> {
    try {
      return await this.get<AppsConnectInfo>("/api/apps/connect-info");
    } catch (e) {
      if (e instanceof TodayApiError && e.status === 404) return null;     // not the desktop app: the list says everything there is
      throw e;
    }
  }
  connectApp(provider: string, fields: Record<string, string> = {}) {
    return this.post<ConnectOutcome>(`/api/apps/${encodeURIComponent(provider)}/connect`, { fields }, CONNECT_TIMEOUT_MS);
  }
  disconnectApp(provider: string) { return this.post<ConnectOutcome>(`/api/apps/${encodeURIComponent(provider)}/disconnect`, {}); }
  checkApp(provider: string) { return this.post<ConnectOutcome>(`/api/apps/${encodeURIComponent(provider)}/check`, {}, CONNECT_TIMEOUT_MS); }
  getDashboardCatalog() { return this.today<DashCatalog>("GET", "/api/dashboards"); }
  getDashboard(id: string, f: DashFilters = {}, fresh = false) { return this.today<Dashboard>("GET", `/api/dashboards/${encodeURIComponent(id)}${dashQuery(f, fresh ? { fresh: "true" } : {})}`); }
  getDashboardDrill(id: string, key: string, f: DashFilters = {}) { return this.today<DashDrill>("GET", `/api/dashboards/${encodeURIComponent(id)}/drill${dashQuery(f, { key })}`); }
  async listDashboardViews(dashboard?: string) { return (await this.today<{ views: DashView[] }>("GET", `/api/dashboards/views${dashboard ? `?dashboard=${encodeURIComponent(dashboard)}` : ""}`)).views; }
  saveDashboardView(v: { id?: string; name: string; dashboard: string; filters: DashFilters; layout: DashLayout; is_default?: boolean }) { return this.today<DashView>("PUT", "/api/dashboards/views", v); }
  async deleteDashboardView(id: string) { await this.today<unknown>("DELETE", `/api/dashboards/views/${encodeURIComponent(id)}`); }
  trackDashboardFinding(id: string, key: string, filters: DashFilters = {}, note = "") { return this.today<{ tracked: boolean }>("POST", `/api/dashboards/${encodeURIComponent(id)}/track`, { key, note, filters }); }
  // Only a relative product route the runtime itself handed out is ever called, and the runtime re-checks who is acting.
  runDashboardAction(a: DashAction) {
    if (a.kind !== "product" || a.method !== "POST" || !a.path || !/^\/api\/products\/[a-z0-9-]+\/[a-z]+\/[A-Za-z0-9-]+\/[a-z]+$/.test(a.path))
      return Promise.reject(new TodayApiError(422, "invalid", "This action cannot be run from here."));
    return this.today<unknown>("POST", a.path, a.body ?? {});
  }
}

// Pick the client from the environment: a Projects API base URL → live; otherwise mock.
export function makeClient(): DataClient {
  const base = (import.meta as any).env?.VITE_PROJECTS_API as string | undefined;
  return base ? new HttpDataClient(base) : new MockDataClient();
}

/** The person's time zone, so that a time Sidekick says is their local time (the app's "From this app, at …" line): the IANA name, and the
 *  offset east of UTC in minutes for a server that cannot read the name. Nothing else about the browser is sent. */
export function browserZone(now: Date = new Date()): { tz?: string; tz_offset_minutes: number } {
  let tz: string | undefined;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { tz = undefined; }
  return { ...(tz ? { tz } : {}), tz_offset_minutes: 0 - now.getTimezoneOffset() || 0 };   // never -0 (in UTC)
}
