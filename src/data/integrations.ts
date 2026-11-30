// The installed app's integration routes (`aos.integration-ui/v1`, docs/integrations/UI_CONTRACTS.md in agentic-os): what Sidekick may do on its own,
// what was sent and done, and the connections to other services. Every screen is generic over the descriptors below (capabilities, providers, channels,
// roles); none names a workflow. These routes exist only in the installed app, behind its local gate, in the person's own session (the gate's shim adds the
// session and the CSRF header to same-origin /api/ requests). Everything the server says is untrusted text and is rendered as text.
import type { UiSchema, FieldError } from "./uiSchema";

export interface Tone { id: string; label: string; tone: "neutral" | "good" | "attention" | "bad"; help: string }
export interface Features {
  policies: boolean; grants: boolean; kill_switch: boolean; receipts: boolean; reconcile: boolean; bindings: boolean; credential_write: boolean; routes: boolean;
  paid_authorizations: boolean; provider_status: boolean; timelines: boolean; context_schemas: boolean;
}
export interface CapabilityDesc { id: string; label: string; summary: string; effect: string; approval: string; card: string; standing_authority: "standing_policy" | "terms_grant" | null; roles: string[] }
export interface ProviderDesc {
  id: string; label: string; channels: string[]; operations: string[]; modes: string[]; environments: string[]; has_connectivity_check: boolean;
  onboarding: { required_scopes: string[]; approvals: unknown[]; scopes_note: string; sandbox?: { available?: boolean; note?: string } | null }; integration_class?: string | null;
}
export interface ChannelDesc { id: string; label: string; recipient: { kind: string; label: string; masked_example: string }; quiet_hours: boolean; templates: boolean }
export interface RoleDesc { id: string; label: string; capabilities: string[]; providers: string[] }
export interface Descriptors {
  schema: string; tenant: string; features: Features; capabilities: CapabilityDesc[]; providers: ProviderDesc[]; channels: ChannelDesc[]; roles: RoleDesc[];
  message_classes: { id: string; label: string; description: string; purposes: string[] }[]; never_automatic: { id: string; label: string }[];
  recipient_selectors: { id: string; label: string; description: string }[]; connectivity_modes: { id: string; label: string; description: string }[];
  timelines: { kind: string; label: string; subject_label: string }[];
  vocabularies: Record<string, Tone[]> & { codes?: { code: string; label: string; help: string }[] } & Record<string, unknown>;
}

export interface ContextKeySchema {
  key: string; title: string; kind: string; role: string; capabilities: string[]; multiple: boolean; editable: boolean; help: string; effect: string;
  value: UiSchema; example?: unknown; summary: string; scopes: string[];
}
export interface Validation { ok: boolean; value: unknown; errors: FieldError[] }

export type PolicyState = "active" | "shadow" | "paused" | "halted" | "expired" | "revoked" | "needs_reauthorization";
export interface BindingSummary { binding_id: string; provider: string; provider_label: string; mode: string; environment: string; known?: boolean; metered?: boolean }
export interface Limits {
  max_calls: number; calls_used: number; calls_left: number; spend_limit_minor: number; spent_minor: number; spend_left_minor: number; currency: string;
  per_action_cap_minor: number | null; rate_calls: number | null; rate_window_s: number | null;
}
export interface Policy {
  policy_id: string; authority: "standing_policy" | "terms_grant"; state: PolicyState; mode: string; binding: BindingSummary; channel?: string; recipient_selector?: string;
  message_classes?: string[]; operations: string[]; limits: Limits; quiet_hours: { start: string; end: string; timezone: string } | null; expires_at: string;
  granted_by: string; created_at: number | null; note: string; needs_reauthorization: boolean; replaced_by: string | null; replaces: string | null;
}
export interface PolicyEvent { seq: number; event: string; actor: string; reason: string; at: number }
export interface Activity { effect_id: string; at: number; outcome: string; phase: string; code: string; cost_minor: number; currency: string; message_class: string; receipt_state: string | null; recipient: string | null }
export interface KillSwitch { halted: boolean; since: number | null; by: string; reason: string; last_changed_at: number | null; affects: { active_policies: number; grants: number; waiting_approvals: number } }
export interface Usage {
  groups: { currency: string; spent_minor: number; spend_limit_minor: number; calls_used: number; max_calls: number; policies: number }[];
  halted: boolean; expiring_soon: { policy_id: string; expires_at: string }[]; needs_reauthorization: string[]; as_of: number;
}

export type ReceiptState = "pending" | "sent" | "confirmed" | "unknown_outcome" | "failed" | "refused";
export interface Receipt {
  effect_id: string; state: ReceiptState; code: string; executed: boolean; outcome_known: boolean; operation: string; capability: string; binding: BindingSummary;
  recipient: string | null; channel: string | null; provider_ref: string; authority: { kind: string; id: string; label: string }; cost: { amount_minor: number; currency: string };
  attempts: number; entry_point: string; created_at: number | null; as_of: number; allowed_actions: ("reconcile" | "release")[]; next: string | null; title: string; message_class: string | null;
}
export interface TrailRow { seq: number; at: number; phase: string; code: string; entry_point: string; principal: string }
export interface ReceiptDetail { receipt: Receipt; trail: TrailRow[]; log: { at: number; event: string; detail: string }[] }
export interface ReconcileOutcome extends ReceiptDetail { changed: boolean; outcome_words: string }

export interface TimelineSubject { id: string; label: string; state: string; state_label: string; updated_at: number | null }
export interface TimelineEvent { seq: number; at: number; kind: string; title: string; tone: string; detail: { label: string; value: string }[]; ref: { kind: string; id: string } | null }
export interface TimelineView { subject: { id: string; label: string; state: string; state_label: string; summary: { label: string; value: string }[] }; events: TimelineEvent[] }

export interface SetupNeed { code: string; label: string; state: string; detail: string; blocks: string[]; who_can_act: string }
export interface Setup { state: "ready" | "setup_needed"; ready_for: Record<string, boolean>; needed: SetupNeed[] }
export interface Binding {
  binding_id: string; provider: string; provider_label: string; mode: string; environment: string; holder: { kind: string; id: string }; base_url: string;
  credential: { present: boolean; ref: string }; metered: boolean; cost_model_ref: string; fingerprint: string; roles: string[];
  authorizations: { policies: number; grants: number; needs_reauthorization: number }; setup: Setup;
  status?: { connectivity?: { status: string; checked_at: number | null; source: string | null; detail: string; evidence_for_this_binding: boolean }; scopes?: { required: string[]; granted: string[] | null; missing: string[]; note: string };
             capability_class?: { overall: string; source: string }; costs?: { connectivity?: { metered: boolean }; provider_fees?: { currency: string; metered_by: string; default_cost_minor: number } | null };
             approvals?: { id: string; label: string; state: string; source: string }[] };
}
export interface Candidate { binding_id: string; provider: string; provider_label: string; mode: string; environment: string; metered: boolean; setup_state: string; authorizations: Binding["authorizations"] }
export interface RoleItem { role: string; label: string; capabilities: string[]; providers: string[]; binding_id: string | null; candidates: Candidate[]; history: { binding_id: string; actor: string; at: number }[] }
export interface Void { kind: string; id: string; label: string }
export interface SwitchPreview {
  role: string; from: BindingSummary | null; to: BindingSummary; voids: Void[]; reauthorization_required: { kind: string; id: string; suggested: Record<string, unknown> | null }[];
  queued: { kind: string; id: string; consequence: string }[]; consent: { carry_over_required: boolean; records: number; carried_over: boolean };
  metered: boolean; needs_paid_authorization: boolean; paid_authorization_form: UiSchema | null; setup: { state: string; needed: SetupNeed[] }; warnings: string[]; preview_digest: string;
}
export interface Switched { switched: boolean; role: RoleItem; voided: Void[]; reauthorization_required: SwitchPreview["reauthorization_required"]; consent: SwitchPreview["consent"]; paid_authorization_id: string | null; warnings: string[] }
export interface PaidAuthorization {
  authorization_id: string; from_binding_id: string; to_binding_id: string; cost_cap_minor: number; spent_minor: number; currency: string; expires_at: string;
  authorized_by: string; state: "active" | "expired" | "revoked";
}
export interface ProviderCatalog extends ProviderDesc { }

export interface Listing<T> { items: T[]; next_cursor: string | null; total: number; as_of: number; counts?: Record<string, number> }

export class IntegrationError extends Error {
  constructor(public status: number, public code: string, message: string, public fields: FieldError[] = [], public extra: Record<string, unknown> = {}, public retryable = false) { super(message); }
}

export interface IntegrationsApi {
  descriptors(): Promise<Descriptors>;
  contextSchemas(): Promise<ContextKeySchema[]>;
  validateContext(key: string, value: unknown): Promise<Validation>;
  policies(q?: { binding_id?: string; state?: string; authority?: string }): Promise<Listing<Policy>>;
  policy(id: string): Promise<{ policy: Policy; events: PolicyEvent[] }>;
  policyForm(binding_id: string, authority: "standing_policy" | "terms_grant"): Promise<{ form: UiSchema; notes?: string[] }>;
  createPolicy(body: Record<string, unknown>, key: string): Promise<{ policy: Policy; created: boolean }>;
  revisePolicy(id: string, body: Record<string, unknown>, key: string): Promise<{ policy: Policy; replaced: Policy }>;
  revokePolicy(id: string, reason: string, key: string): Promise<{ policy: Policy }>;
  pausePolicy(id: string, key: string): Promise<{ policy: Policy }>;
  resumePolicy(id: string, key: string): Promise<{ policy: Policy }>;
  policyMode(id: string, mode: "shadow" | "enforce", reason: string, key: string): Promise<{ policy: Policy }>;
  activity(id: string): Promise<Listing<Activity>>;
  killSwitch(): Promise<KillSwitch>;
  setKillSwitch(on: boolean, reason: string, key: string): Promise<KillSwitch>;
  usage(): Promise<Usage>;
  receipts(q?: { state?: string; policy_id?: string; binding_id?: string }): Promise<Listing<Receipt>>;
  receipt(id: string): Promise<ReceiptDetail>;
  reconcile(id: string, key: string): Promise<ReconcileOutcome>;
  reconcileAll(key: string): Promise<{ reconciled: Record<string, string> }>;
  release(id: string, reason: string, key: string): Promise<ReceiptDetail & { released: boolean; next: string }>;
  timelineSubjects(kind: string, q?: string): Promise<Listing<TimelineSubject>>;
  timeline(kind: string, id: string): Promise<TimelineView>;
  providers(): Promise<ProviderCatalog[]>;
  bindings(): Promise<Listing<Binding>>;
  binding(id: string): Promise<Binding>;
  bindingForm(id?: string): Promise<{ form: UiSchema }>;
  createBinding(body: Record<string, unknown>, key: string): Promise<{ binding: Binding; created: boolean }>;
  updateBinding(id: string, body: Record<string, unknown>, key: string): Promise<{ binding: Binding; voids: Void[] }>;
  setCredential(id: string, value: string, key: string): Promise<{ credential: { present: boolean; ref: string } }>;
  checkBinding(id: string, key: string): Promise<Binding>;
  roles(): Promise<Listing<RoleItem>>;
  switchPreview(role: string, to: string): Promise<SwitchPreview>;
  switchRole(role: string, body: Record<string, unknown>, key: string): Promise<Switched>;
  carryOver(from: string, to: string, evidence: string, key: string): Promise<{ recorded: boolean; already: boolean }>;
  paid(): Promise<Listing<PaidAuthorization>>;
  paidForm(): Promise<{ form: UiSchema }>;
  createPaid(body: Record<string, unknown>, key: string): Promise<{ authorization: PaidAuthorization }>;
  revokePaid(id: string, key: string): Promise<{ authorization: PaidAuthorization }>;
}

const enc = encodeURIComponent;

/** One key per action (per dialog opened), not per click: a double click or a retry after a lost answer is then harmless. */
export const newKey = (): string => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  const r = c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `ui-${r}`.slice(0, 80);
};

export function makeIntegrationsApi(base: string, doFetch: typeof fetch = (...a) => fetch(...a)): IntegrationsApi {
  const root = base.replace(/\/$/, "") + "/api/integrations/v1";
  async function call<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
    let r: Response;
    try {
      const headers: Record<string, string> = body === undefined ? {} : { "content-type": "application/json" };
      if (key) headers["Idempotency-Key"] = key;
      r = await doFetch(`${root}${path}`, method === "GET" ? {} : { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch { throw new IntegrationError(0, "unreachable", "Can't reach the app.", [], {}, true); }
    if (!r.ok) {
      let code = "", said = `The app answered ${r.status}.`, fields: FieldError[] = [], extra: Record<string, unknown> = {}, retryable = false;
      try {
        const d = (await r.json())?.detail;
        if (typeof d === "string") said = d;
        else if (d && typeof d === "object" && !Array.isArray(d)) {
          code = typeof d.error === "string" ? d.error : typeof d.code === "string" ? d.code : "";
          said = (typeof d.detail === "string" && d.detail) || said;
          fields = Array.isArray(d.fields) ? d.fields : [];
          retryable = d.retryable === true;
          const { error: _e, detail: _d, fields: _f, retryable: _r, ...rest } = d;
          extra = rest;
        }
      } catch { /* keep the generic words */ }
      throw new IntegrationError(r.status, code, said, fields, extra, retryable);
    }
    return r.json() as Promise<T>;
  }
  const qs = (q?: Record<string, string | undefined>) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(q ?? {})) if (v) u.set(k, v); const s = u.toString(); return s ? `?${s}` : ""; };
  return {
    descriptors: () => call("GET", "/descriptors"),
    contextSchemas: async () => (await call<{ keys: ContextKeySchema[] }>("GET", "/context-schemas")).keys,
    validateContext: (key, value) => call("POST", "/context-schemas/validate", { key, value }),
    policies: (q) => call("GET", `/policies${qs(q)}`),
    policy: (id) => call("GET", `/policies/${enc(id)}`),
    policyForm: (binding_id, authority) => call("GET", `/policy-schema${qs({ binding_id, authority })}`),
    createPolicy: (body, key) => call("POST", "/policies", body, key),
    revisePolicy: (id, body, key) => call("POST", `/policies/${enc(id)}/revise`, body, key),
    revokePolicy: (id, reason, key) => call("POST", `/policies/${enc(id)}/revoke`, { reason }, key),
    pausePolicy: (id, key) => call("POST", `/policies/${enc(id)}/pause`, {}, key),
    resumePolicy: (id, key) => call("POST", `/policies/${enc(id)}/resume`, {}, key),
    policyMode: (id, mode, reason, key) => call("POST", `/policies/${enc(id)}/mode`, { mode, reason }, key),
    activity: (id) => call("GET", `/policies/${enc(id)}/activity?limit=100`),
    killSwitch: () => call("GET", "/kill-switch"),
    setKillSwitch: (on, reason, key) => call("POST", "/kill-switch", reason ? { on, reason } : { on }, key),
    usage: () => call("GET", "/usage"),
    receipts: (q) => call("GET", `/receipts${qs({ ...q, limit: "100" })}`),
    receipt: (id) => call("GET", `/receipts/${enc(id)}`),
    reconcile: (id, key) => call("POST", `/receipts/${enc(id)}/reconcile`, {}, key),
    reconcileAll: (key) => call("POST", "/receipts/reconcile-all", {}, key),
    release: (id, reason, key) => call("POST", `/receipts/${enc(id)}/release`, { reason }, key),
    timelineSubjects: (kind, q) => call("GET", `/timelines/${enc(kind)}${qs({ q, limit: "100" })}`),
    timeline: (kind, id) => call("GET", `/timelines/${enc(kind)}/${enc(id)}`),
    providers: async () => (await call<Listing<ProviderCatalog>>("GET", "/providers")).items,
    bindings: () => call("GET", "/bindings"),
    binding: async (id) => (await call<{ binding: Binding }>("GET", `/bindings/${enc(id)}`)).binding,
    bindingForm: (id) => call("GET", `/binding-schema${qs({ binding_id: id })}`),
    createBinding: (body, key) => call("POST", "/bindings", body, key),
    updateBinding: (id, body, key) => call("PUT", `/bindings/${enc(id)}`, body, key),
    setCredential: (id, value, key) => call("PUT", `/bindings/${enc(id)}/credential`, { value }, key),
    checkBinding: async (id, key) => (await call<{ binding: Binding }>("POST", `/bindings/${enc(id)}/check`, {}, key)).binding,
    roles: () => call("GET", "/roles"),
    switchPreview: (role, to) => call("POST", `/roles/${enc(role)}/switch-preview`, { to_binding_id: to }),
    switchRole: (role, body, key) => call("POST", `/roles/${enc(role)}/switch`, body, key),
    carryOver: (from, to, evidence, key) => call("POST", "/consent/carry-over", { from_binding_id: from, to_binding_id: to, evidence_ref: evidence }, key),
    paid: () => call("GET", "/paid-authorizations"),
    paidForm: () => call("GET", "/paid-authorization-schema"),
    createPaid: (body, key) => call("POST", "/paid-authorizations", body, key),
    revokePaid: (id, key) => call("POST", `/paid-authorizations/${enc(id)}/revoke`, {}, key),
  };
}

// ---- words for a person --------------------------------------------------------------------------------------------

/** The label the app gave a vocabulary id, else the id itself (an unknown id is shown, never an error). */
export function vocab(d: Descriptors | null, name: string, id: string): Tone {
  const list = (d?.vocabularies?.[name] as Tone[] | undefined) ?? [];
  return list.find((t) => t.id === id) ?? { id, label: id.replace(/_/g, " "), tone: "neutral", help: "" };
}
export function codeWords(d: Descriptors | null, code: string): { label: string; help: string } {
  const c = d?.vocabularies?.codes?.find((x) => x.code === code) ?? d?.vocabularies?.codes?.find((x) => code.startsWith(x.code + ":"));
  return c ? { label: c.label, help: c.help } : { label: code.replace(/[_:]/g, " "), help: "" };
}
export const toneClass = (t: Tone["tone"]) => (t === "good" ? "ok" : t === "attention" ? "warn" : t === "bad" ? "bad" : "mut");

export function whenWords(epoch: number | null | undefined): string {
  return epoch ? new Date(epoch * 1000).toLocaleString() : "";
}
export function dateWords(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
export const MODE_WORDS: Record<string, string> = { direct: "your own account", self_hosted: "a server you run", managed: "a managed service" };
export const ENV_WORDS: Record<string, string> = { sandbox: "test account", production: "real account" };
