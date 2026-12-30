import type { Citation, FollowupContext, FollowupProposal, FollowupProposed } from "./context";
// UI-facing projection contracts — stable user-concept shapes, decoupled from Runtime
// storage. Each projection carries provenance (source_runtime + refs) so advanced views
// can drill down without the frontend knowing Runtime internals. Mirrors
// redevops_projects_multi_runtime_ui_navigation.md §"UI-facing projection contracts".

export type SourceRuntime =
  | "mission" | "governance" | "discovery" | "connector" | "context" | "security" | "project";

export interface Provenance {
  source_runtime: SourceRuntime;
  source_refs: string[];
  advanced_refs?: string[];
}

export type Health = "ok" | "warn" | "bad" | "run" | "mut";

export interface ProjectRef {
  /** false on a deployment that serves no demo fixtures (a production deployment); absent on older servers. */
  sample?: boolean;
  id: string;
  name: string;
  health: Health;
  health_detail?: string;
  /** what was checked: a runtime that predates it says only `health` (data/health.ts) */
  health_check?: { state: "unchecked" | "checking" | "unavailable" | "checked"; result?: "ok" | "degraded" | "error" | null; detail?: string };
}

export type MissionState = "running" | "needs" | "scheduled" | "completed" | "failed";

export interface MissionSummary extends Provenance {
  id: string;
  title: string;
  workflow: string;
  state: MissionState;
  progress: string; // "4/7", "84%", "Verified"
  context_used?: string[]; // evidence sources the Mission read (doc §11)
}

export type WorkflowState = "active" | "scheduled" | "paused";

export interface WorkflowSummary extends Provenance {
  id: string;
  name: string;
  steps: string[]; // logical steps
  cadence: string;
  state: WorkflowState;
  runsNote: string;
}

export type AttentionKind =
  | "approval" | "clarification" | "reconnect" | "failed_verification"
  | "discovery_review" | "policy_exception" | "unmatched_identity"
  /** a state, not a thing to decide: the deployment could not say what waits for the person (see data/pending.ts) */
  | "unavailable";

export interface AttentionItem extends Provenance {
  id: string;
  kind: AttentionKind;
  title: string;
  reason: string;
  consequence: string;
  available_actions: string[];
  priority: number;
  deadline?: string;
  /** an approval nobody can approve any more (its agent was disconnected): reject is all there is */
  requires_dismissal?: boolean;
}

export interface DiscoveryFinding extends Provenance {
  id: string;
  title: string;
  detail: string;
  confidence: "High" | "Medium" | "Low" | "";
  needsReview: boolean;
  affects: { workflows: string[]; missions: string[]; scheduled: number };
}

export type SetupState =
  | "NOT_CONNECTED" | "AUTHORIZING" | "CONNECTED" | "VERIFIED_READ" | "VERIFIED_WRITE" | "MISSION_READY";

// `optional` / `example`: the desktop app's own connection service says which fields a check can do without, and shows an example.
export interface CredentialField { name: string; label: string; secret: boolean; optional?: boolean; example?: string; }

export interface AppCapability extends Provenance {
  provider: string;
  display_name: string;
  used_for: string;
  state: SetupState;
  health: Health;
  verified: string;
  capabilities: string[];
  // setup guide bits (from redevops_connectors ProviderSetupGuide)
  setup_url: string;
  manual_steps: string[];
  required_scopes: string[];
  credential_fields: CredentialField[];
  // Said by a server that keeps the connection itself (the desktop app): what the connection does here, where the key is kept, and
  // which follow-up actions it offers. Absent elsewhere; the screen then claims nothing about either.
  what_it_does?: string;
  storage_note?: string;
  account?: string;
  can_disconnect?: boolean;
  can_check?: boolean;
  kind?: "connector" | "business";
}

export interface ActivityEvent extends Provenance {
  id: string;
  time: string;
  text: string;
}

// ── Sources — the evidence plane (doc §6). Sources define what evidence is available;
// Context Runtime decides how to retrieve/represent it. A context grant (what may be read)
// is separate from an app's capability grant (what actions it may take, doc §14).
export type SourceKind = "files" | "cloud_files" | "database" | "app_evidence" | "website";
export type AccessMode = "read_only" | "allow_generated";
export type IndexingPolicy = "automatic" | "on_demand";
export type SourceHealthState = "healthy" | "degraded" | "stale" | "error";

export interface SourceHealthInfo {
  state: SourceHealthState;
  detail: string;
  last_observed_at: string;
}

export interface ContextSource extends Provenance {
  source_id: string;
  name: string;
  kind: SourceKind;
  provider: string;
  location: string;
  access_mode: AccessMode;
  indexing_policy: IndexingPolicy;
  refresh_policy: string;
  exposure_class: string;
  health: SourceHealthInfo;
  stats: Record<string, number | string>; // {discovered,indexed,skipped} | {schemas,tables} | {files}
  allowed_paths: string[];
  allowed_schemas: string[];
  allowed_tables: string[];
  allowed_content_types: string[];
  denied: string[];
  last_verified: string;
  source_fingerprint: string;
}

// ── Runtime/stack health (doc §17) — the compact "YOUR STACK" card.
export interface RuntimeUnit { name: string; state: Health; detail: string; }
/** `detail`: the app's words ("Selected", "Selected, but it cannot answer now: …", "Allowed, not selected"); an older app said "In use" or
 *  "Allowed, not in use", or nothing. `state` is "ok" only when the model is selected and can answer. */
export interface RuntimeModel { name: string; role: "primary" | "fallback"; state: Health; detail?: string; /** the authorized address (an app that sends it) */ url?: string }
export interface RuntimeHealth extends Provenance {
  runtimes: RuntimeUnit[];
  models: RuntimeModel[];
  security: { credential_broker: Health; policy: Health };
  apps: { name: string; state: Health }[];
  sources: { name: string; state: Health }[];
}

// ── Mission templates (doc §16) — preconfigured Missions with per-dependency readiness.
export interface MissionTemplate {
  id: string;
  goal: string;
  required_capabilities: string[];
  required_sources: string[];
  authority_requirements: string[];
  suggested_workflow: string;
  readiness: { label: string; ready: boolean }[];
}

// ── Add-source flow: confirm-first (LLM interprets · human confirms · runtime compiles).
export interface ProposedSourceSpec {
  kind: string;
  location: string;
  provider: string;
  access_mode: string;
  allowed_content_types: string[];
  allowed_schemas: string[];
  indexing_policy: string;
  name: string;
}
export interface SourceProposal {
  project_id: string;
  sources: ProposedSourceSpec[];
  assumptions: string[];
  questions: string[];
}

export interface ProjectOverview {
  project: ProjectRef;
  attention: AttentionItem[];
  missions: MissionSummary[];
  workflows: WorkflowSummary[];
  discovery: DiscoveryFinding[];
  apps: AppCapability[];
  sources: ContextSource[];
  runtime: RuntimeHealth;
}

// Sidekick context contract — every invocation carries where the user is.
export interface ViewRef {
  schema: "aos.interactive-view/v1";
  view_id: string;
  thread_id: string;
  kind: "case" | "run";
  step_id?: string;
}
export interface ViewQuestion {
  schema: "aos.interactive-view/v1";
  kind: "ask_sidekick";
  view_id: string;
  thread_id: string;
  event_id: string;
  step_id: string;
  selection: { binding: string; index: number } | null;
  question: string;
  expected_revision: string;
}
export interface SidekickContext {
  interactive?: ViewQuestion;
  projectId: string;
  section: string;
  objectRef?: string;
  tabRef?: string;
  selectionRef?: string;
}

// The installed app's answer may also carry what it quoted from the person's documents (`citations`, with `grounded` /
// `extractive` saying how the words were made) and follow-up proposals (`followups`, with the context that shaped
// them). A reply without these is drawn exactly as before.
/** What kind of result a reply is, in the app's own words. `label` is shown exactly as sent. */
export interface ReplyProvenance {
  class: "evidence" | "model_interpretation" | "deterministic" | (string & {});
  label: string; checked?: string[]; not_checked?: string[];
}
/** What the app itself said about approvals in a reply (agentic-os: agentic_os/projects/app_state.py): the same reader as the Approvals badge, read when the reply was made. */
export interface ReplyAppState { state: string; authoritative: boolean; count: number | null; dismissals: number | null; reason?: string; read_at?: number;
  /** the time label the app's sentence used, on the person's own clock ("14:55:57 CET"); older apps do not send it */
  read_at_words?: string; sentence?: string }
export interface SidekickReply {
  interactive_view?: ViewRef;
  text: string;
  provenance?: ReplyProvenance;
  /** a model only chose the quoted lines (or the built-in help entry); none of its words is in `text` */
  model_selected?: boolean;
  app_state?: ReplyAppState;
  actions?: { label: string; kind: string; ref?: string }[];
  topic?: string;
  citations?: Citation[];
  grounded?: boolean;
  extractive?: boolean;
  followups?: FollowupProposed | FollowupProposal[];
  context?: FollowupContext;
  /** a document answer's contract figures: the aos.resolution-response/v1 envelope (validated decisions; read only through
   *  data/contractFacts.ts), and the server's verdict on each figure. A reply with only `resolved_context` has no decision: its figures are withheld. */
  resolution?: unknown;
  /** the server's verdict (runtime-contracts present()): {withheld_all, facts: {fact_ref: {presentable, reasons, resolution_version}}} */
  verdict?: unknown;
  resolved_context?: unknown;
}

// ── Mission detail: the Used+Why half of the Available/Used/Why symmetry (doc). Actions =
// the steps run + why; Evidence = context used, distinguishing QUERY evidence (records
// retrieved live) from CATALOG/FILE evidence (identity fingerprint/version).
export interface MissionStep {
  n: number;
  capability: string;
  provider: string;
  tier: number;
  status: "done" | "waiting" | "todo";
  why: string;
}
export interface EvidenceItem {
  source_id: string;
  source_name: string;
  provider: string;
  kind: string;
  evidence_kind: "query" | "catalog" | "file";
  retrieved: { count: number; observed_at: string } | null;
  identity: { fingerprint?: string; version?: string } | null;
  refs: { ref: string; summary: string }[];
  why: string;
  preview?: string; // optional image URL for a created visual artifact
}
export interface MissionDetail {
  summary: MissionSummary;
  steps: MissionStep[];
  context_used: EvidenceItem[];
  context_plan_note: string;
}

// What the desktop app adds to the apps list (GET /api/apps/connect-info): the list itself stays the shipped connector catalogue, so
// where a key is kept and what a connection does in this version are said once here, beside the business applications the dashboards read.
export interface AppsConnectInfo {
  storage_note?: string;
  connector_note?: string;
  business_apps?: AppCapability[];
  /** The headings of the Available list (agentic-os app_connections.GROUPS): what feeds a dashboard, then what is connect-only. */
  groups?: { feeds: { title: string; note: string }; connect_only: { title: string; note: string } };
}

// Connect outcome (mirrors agentic_os ConnectOutcome) — what a "Connect <app>" returns.
export interface ConnectOutcome {
  provider: string;
  state: string;
  connected: boolean;
  account_ref?: string;
  scopes?: string[];
  credential_ref?: string;
  detail?: string;
  // false when a stored connection was checked again and the app refused it (it stays connected until it is removed)
  verified?: boolean;
}

// ── External Agent Gateway cards (Phase 9). These mirror the backend projections
//    (agentic_os/agent_gateway/external/projections.py) and are rendered VERBATIM — the UI must not
//    re-derive severity, provider availability, approval or verification. ──
export interface DeploymentFinding {
  source: string;
  kind: string;
  severity: string;          // "critical" | "high" | "medium" | "low" (rendered literally)
  detail: string;
  evidence_ref: string;
}

export interface GovernedActionView {
  origin: string;
  provider: string;
  capability: string;
  goal: string;
  intent_digest: string;
  approval: { required: boolean; state: string; decision_id: string; authorized: boolean };
  evidence_refs: string[];
  task_state: string;
  receipt: { status: string; provider_post_id: string; receipt_id: string; decision_id: string };
  verification: string;      // "verified" | "abstained" | "refuted" | "n/a" | "" (rendered literally)
  failed: boolean;
}

export interface DeploymentInspection {
  mission: string;
  target: string;
  connected: boolean;
  boundary: { inspection: string; remediation: string };
  /** Why the inspection did not run, when the server says. */
  reason?: string;
  kpis: { label: string; value: string; note?: string }[];
  findings: DeploymentFinding[];
  findings_by_severity: Record<string, DeploymentFinding[]>;
  finding_count: number;
  proposed_actions: string[];
  governed_action: GovernedActionView | null;
}

export interface SocialSource { source: string; status: string; }   // status rendered literally
export interface SocialOpportunityCounts {
  total: number;
  problem_signals: number;
  solution_seeking: number;
  commercial_intent_evidence: number;
  unknown_commercial_intent: number;   // UNKNOWN must survive to the screen
}
export interface SocialMissionView {
  mission: string;
  sources: SocialSource[];
  observations: number;
  opportunities: SocialOpportunityCounts;
  market_signals: number;
  proposed_actions: string[];
  opportunity_cards: Record<string, unknown>[];
  data_source?: string;
}

// ── Today (CONTROL_SURFACES_UX plan §3): an outcome-first AttentionItem projection. Mirrors
//    agentic_os/today.py. The UI renders these VERBATIM — it never derives state, priority, approval,
//    verification or the payload digest itself. ──
export type TodayState =
  | "needs_action" | "waiting" | "scheduled" | "running" | "verified" | "failed" | "dismissed";

export interface TodayLifecycle {
  suggested: boolean; approved: boolean; sent: boolean; delivery_verified: boolean; outcome_observed: boolean;
}

export interface TodayItem {
  id: string;
  kind: "case" | "signal" | "reminder";
  user_title: string;
  reason: string;
  state: TodayState;
  priority: { tier: "high" | "medium" | "low"; score: number; reason: string; policy_version: string };
  next_action: { capability_id: string | null; plain_language_label: string; preview_ref: string | null; executable: boolean };
  lifecycle: TodayLifecycle;
  deadline: number | null;
  owner: string | null;
  source_refs: string[];
  evidence_refs: string[];
  confidence: number | null;
  stale: boolean;
  resurfaced?: boolean;
  category?: string;
  epoch?: number;
  simulated?: boolean;
  /** "you": the person's own note (a reminder they captured), not something a connected product reported. Absent from older servers. */
  origin?: "you" | (string & {});
  domain?: string;
  channel?: string;
  status_line?: string;
  source_app?: string;
  risk_tier?: string;
  requires_approval?: boolean;
  approval_ref: string | null;
  last_receipt_ref: string | null;
  verification_ref: string | null;
  outcome_ref: string | null;
}

export interface TodayFeed {
  project_id: string;
  generated_at: number;
  basis: string;                       // "sample" | "unavailable" | …
  simulated_actions: boolean;
  headline: string;
  counts: Partial<Record<TodayState, number>>;
  items: TodayItem[];
  handled_automatically: number;
  abstained: number;
  // What this deployment can do with Today. Absent on older servers: then every feature is assumed and a 501 answer switches it off.
  supports?: { capture?: boolean; detail?: boolean };
  /** The saved notes and reminders behind Quick Capture, as a state (the pending reader's words): `ok`, `unsupported` (none here: say nothing), or `unavailable`
   *  (they exist and cannot be read: no reminder is counted, and nothing may be said about them), or `loading` (another request is still reading them: no reminder is counted
   *  YET, and the answer is no all-clear). Absent on older servers. */
  captures?: { state: "ok" | "unsupported" | "unavailable" | "loading" | (string & {}); authoritative?: boolean; reason?: string; cannot_tell?: string };
}

export interface TodayRecipient { id: string; label: string; address: string }
export interface TodayAction {
  kind: "send_message";
  channel: string;
  to: TodayRecipient[];
  skipped: { id: string; label: string; reason: string }[];
  subject: string;
  body: string;
  payload_digest: string | null;       // what an approval binds; null until the action is sendable
  attempt: number;
  will_happen: string;
  nothing_sent_yet: boolean;
  policy: { decision: string; reason: string };
  blocked_reason: string;
  disambiguate: { id: string; label: string; email: string; detail: string }[];
  can_approve: boolean;
}
export interface TodayDetail extends TodayItem {
  why: string;
  evidence: { kind: string; label: string; observed_at: number; ref: string }[];
  action: TodayAction | null;
  history: { at: number; kind: string; text: string }[];
  receipt: { status?: string; receipt_id?: string; provider?: string; error?: string } | null;
  replayed?: boolean;
}
export interface TodayItemOptions { targets?: string[]; identityId?: string }

// ── Quick Capture (agentic_os/capture.py): a durable intake. The original words are never rewritten; what the
//    system understood is an annotation, and routing is explicit. Capturing never sends or approves anything. ──
export type CaptureStatus = "new" | "needs_clarification" | "classified" | "archived";
export interface CaptureItem {
  id: string;
  source: string;
  content: string;                       // the user's original words
  captured_at: number;
  status: CaptureStatus;
  classification: { intent: string; confidence: number; entities: string[]; method: string; reasons: string[] } | null;
  suggested_action: { kind: string; label?: string; approval_required?: boolean; due?: number } | null;
  question: { text: string; why: string; options: { case_id: string; label: string }[] } | null;
  routing: { kind: "reminder" | "case" | "investigation_candidate" | "intake"; item_id?: string; title?: string; due?: number; in_today_now: boolean } | null;
  linked_entity_refs: string[];
  evidence_refs: string[];
  events: { at: number; kind: string; text: string; version: number }[];
  version: number;
  duplicate?: boolean;
}

// ── Batch triage (reversible only) + notifications derived from Today (agentic_os/today.py) ──
export type BatchAction = "snooze" | "dismiss" | "assign" | "categorize";   // never approve: that is one exact payload at a time
export interface BatchRequest { action: BatchAction; item_ids: string[]; seconds?: number; assignee?: string; category?: string }
export interface BatchResult {
  action: BatchAction;
  results: { id: string; ok: boolean; error?: string; detail?: string }[];
  ok_count: number; failed_count: number;
  undo: { token: string; expires_at: number } | null;
}
export interface UndoResult { action: BatchAction; results: { id: string; restored: boolean; reason?: string }[]; restored_count: number }
export interface TodayNotification { key: string; id: string; title: string; reason: string; kind: string; resurfaced: boolean }
export interface NotificationPrefs { enabled: boolean; quiet_start: number | null; quiet_end: number | null; tz_offset_minutes: number }
export interface TodayNotifications {
  generated_at: number;
  count: number;                       // genuinely actionable items
  summary: string;                     // content-free: safe for a lock screen / the window title
  pending: TodayNotification[];        // not yet acknowledged; empty during quiet hours or when disabled
  suppressed: number; quiet_now: boolean; prefs: NotificationPrefs;
}
