// A stand-in for the installed app's integration routes, for the UI's own tests. It speaks the contract (`aos.integration-ui/v1`): the descriptors, forms,
// vocabularies and the first state come from `scenario.json`, which is the recorded answer of the app's real generic routes after a short run against
// its simulators; the changes a person makes (give or take back a permission, stop everything, reconcile, release, switch a connection) are applied to a
// copy of that state with the same rules the contract states. It is test infrastructure and is not imported by the application.
import scenarioJson from "./scenario.json";
import { checkSchema, type UiSchema } from "../data/uiSchema";

/* eslint-disable @typescript-eslint/no-explicit-any */
type J = any;
export interface Call { method: string; path: string; body: J; headers: Record<string, string> }
export interface Fixture {
  fetch: typeof fetch; calls: Call[]; state: J;
  /** the calls that changed something (not a read, not a preview, not a check of a value) */
  changes(): Call[];
  /** make the next call to a route (`"POST /api/integrations/v1/kill-switch"`) answer with this status and error, once */
  fail(route: string, status: number, error: string, detail: string, extra?: J): void;
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const V1 = "/api/integrations/v1";

export function scenario(): J { return clone(scenarioJson); }

/** `over` edits the first state before the first request; `features` replaces what `/api/desktop` says; `descriptorFeatures` what the descriptors say. */
export function makeFixture(over: (s: J) => void = () => {}, opts: { features?: Record<string, boolean>; descriptorFeatures?: Record<string, boolean> } = {}): Fixture {
  const s: J = scenario();
  s.desktop = { ...s.desktop, ...(opts.features ?? {}) };
  if (opts.descriptorFeatures) s.descriptors.features = { ...s.descriptors.features, ...opts.descriptorFeatures };
  s.context = s.context ?? { entries: [], rev: 1 };
  over(s);
  const calls: Call[] = [];
  const failures = new Map<string, { status: number; body: J }>();
  const seen = new Map<string, { hash: string; status: number; body: J }>();
  let n = 0;
  const id = (p: string) => `${p}${(++n).toString(36)}`;
  const now = () => Date.now() / 1000;

  const err = (status: number, error: string, detail: string, extra: J = {}) => ({ status, body: { detail: { error, detail, retryable: false, ...extra } } });
  const ok = (body: J, status = 200) => ({ status, body });
  const fieldsErr = (fields: J[]) => err(422, "invalid", "Some answers need another look.", { fields });
  const doc = (kind: string, x: J) => ({ schema: "aos.integration-ui/v1", kind, ...x });

  const policy = (pid: string) => s.policies.items.find((p: J) => p.policy_id === pid);
  const binding = (bid: string) => s.bindings.items.find((b: J) => b.binding_id === bid);
  const summary = (bid: string) => { const b = binding(bid); return b ? { binding_id: b.binding_id, provider: b.provider, provider_label: b.provider_label, mode: b.mode, environment: b.environment, known: true } : { binding_id: bid, known: false }; };
  const receipt = (eid: string) => s.receipts.items.find((r: J) => r.effect_id === eid);
  const refreshKill = () => {
    s.kill_switch.affects = {
      active_policies: s.policies.items.filter((p: J) => p.authority === "standing_policy" && ["active", "shadow", "paused", "halted"].includes(p.state)).length,
      grants: s.policies.items.filter((p: J) => p.authority === "terms_grant" && ["active", "halted"].includes(p.state)).length, waiting_approvals: s.approvals.waiting.length };
  };
  const setHalt = (on: boolean) => {
    s.kill_switch.halted = on; s.kill_switch.since = on ? now() : null; s.kill_switch.by = on ? "person:local-owner" : ""; s.kill_switch.last_changed_at = now();
    for (const p of s.policies.items) { if (on && ["active", "shadow"].includes(p.state)) p.state = "halted"; if (!on && p.state === "halted") p.state = p.mode === "shadow" ? "shadow" : "active"; }
    s.usage.halted = on;
  };
  const formFor = (authority: string) => (authority === "terms_grant" ? s.policy_form_grant.form : s.policy_form_policy.form) as UiSchema;
  const withLimits = (p: J) => { p.limits = { ...p.limits, calls_left: Math.max(0, p.limits.max_calls - p.limits.calls_used), spend_left_minor: Math.max(0, p.limits.spend_limit_minor - p.limits.spent_minor) }; return p; };
  const addEvent = (pid: string, event: string, reason = "") => { const d = s.policy_details[pid]; d.events.push({ seq: d.events.length + 1, event, actor: "person:local-owner", reason, at: now() }); };
  const policyDoc = (p: J) => ({ schema: "aos.integration-ui/v1", kind: "policy", policy: p, events: s.policy_details[p.policy_id]?.events ?? [] });
  const voidsFor = (from: string): J[] => s.policies.items.filter((p: J) => p.binding.binding_id === from && !["revoked", "expired"].includes(p.state))
    .map((p: J) => ({ kind: p.authority, id: p.policy_id, label: `${p.authority === "standing_policy" ? "Standing permission" : "Standing allowance"} ${p.policy_id}` }));

  function newPolicy(body: J, authority: string): { status: number; body: J } {
    const form = formFor(authority);
    const { policy_id, authority: _a, ...rest } = body;
    if (!binding(rest.binding_id)) return fieldsErr([{ path: "/binding_id", code: "enum", message: "Choose one of your connections." }]);
    const errs = checkSchema(form, rest);
    if (errs.length) return fieldsErr(errs);
    if (Date.parse(rest.expires_at) <= Date.now()) return err(422, "refused", "the policy expires in the past", { code: "already_expired" });
    const pid = policy_id ?? id(authority === "terms_grant" ? "grant_" : "pol_");
    if (policy(pid)) return err(409, "policy_exists", "A permission with that id already exists with different terms.");
    const p: J = { policy_id: pid, authority, state: rest.mode === "shadow" ? "shadow" : s.kill_switch.halted ? "halted" : "active", mode: rest.mode ?? "enforce", binding: summary(rest.binding_id),
      channel: rest.channel, recipient_selector: rest.recipient_selector, message_classes: rest.message_classes, operations: rest.operations,
      limits: { max_calls: rest.max_calls, calls_used: 0, calls_left: rest.max_calls, spend_limit_minor: rest.spend_limit_minor ?? 0, spent_minor: 0, spend_left_minor: rest.spend_limit_minor ?? 0,
        currency: rest.currency, per_action_cap_minor: rest.per_action_cap_minor ?? null, rate_calls: rest.rate_calls ?? null, rate_window_s: rest.rate_window_s ?? null },
      quiet_hours: rest.quiet_hours ?? null, expires_at: rest.expires_at, granted_by: "person:local-owner", created_at: now(), note: rest.note ?? "", needs_reauthorization: false, replaced_by: null, replaces: null };
    if (authority === "terms_grant") { delete p.channel; delete p.recipient_selector; delete p.message_classes; }
    s.policies.items.unshift(p); s.policies.total = s.policies.items.length;
    s.policy_details[pid] = { policy: p, events: [{ seq: 1, event: "registered", actor: "person:local-owner", reason: "", at: now() }] };
    s.activity[pid] = { items: [], next_cursor: null, total: 0, as_of: now() };
    refreshKill();
    return ok(doc("policy", { policy: p, created: true }), 201);
  }

  // The slice of the person's own context routes the structured entries use (the real routes are the app's; this answers what they answer).
  function contextRoute(method: string, p: string, body: J): { status: number; body: J } {
    const c = s.context;
    if (p === "/api/context/state") return ok({ state: "ok", detail: "", revision: c.rev, entries: c.entries.length, by_kind: {}, limit: 500, location: "/home/someone/.rails/context", storage_note: "Your context is kept on this computer only.", conflicts: 0 });
    if (p === "/api/context/entries" && method === "GET") return ok({ state: { state: c.entries.length ? "ok" : "empty", detail: "" }, entries: c.entries, conflicts: [] });
    if (p === "/api/context/declarations") {
      const keys = s.context_schemas.keys.filter((k: J) => k.editable).map((k: J) => ({ key: k.key, role: k.role, type: k.value.type === "object" ? "object" : k.value.type, description: k.title, scopes: k.scopes, choices: null, effect: k.effect }));
      return ok({ capabilities: [{ capability_id: "acquisition.lead_qualification", title: "Lead qualification", summary: "What makes a lead a good one for you.", keys }], applications: [], kinds: ["preference", "rule", "convention", "objective", "term", "note"], scopes: ["global", "app", "workflow"] });
    }
    const schema = (key: string) => s.context_schemas.keys.find((k: J) => k.key === key);
    if (p === "/api/context/entries" && method === "POST") {
      const sc = schema(body.key);
      const errs = sc ? checkSchema(sc.value, body.value) : [];
      if (errs.length) return err(422, "bad_value", errs[0].message);
      const e = { id: id("uc_"), kind: body.kind, level: body.level ?? "global", ref: body.ref ?? "", key: body.key ?? "", value: body.value ?? null, text: body.text ?? "", enabled: true, source: "user", created: now(), updated: now(), version: 1 };
      c.entries.push(e); c.rev++; return ok({ entry: e, declared_by: sc ? sc.capabilities : [], conflicts: [] });
    }
    const m = /^\/api\/context\/entries\/([^/]+)$/.exec(p);
    if (m && method === "PUT") {
      const e = c.entries.find((x: J) => x.id === m[1]); if (!e) return err(422, "not_found", "No such entry.");
      if (body.version !== undefined && body.version !== e.version) return err(409, "stale", "This entry was changed somewhere else since you opened it.");
      const sc = schema(e.key); const errs = sc && body.value !== undefined ? checkSchema(sc.value, body.value) : []; if (errs.length) return err(422, "bad_value", errs[0].message);
      Object.assign(e, { value: body.value ?? e.value, version: e.version + 1, updated: now() }); c.rev++; return ok({ entry: e, conflicts: [] });
    }
    if (m && method === "DELETE") { const i = c.entries.findIndex((x: J) => x.id === m[1]); if (i >= 0) c.entries.splice(i, 1); return ok({ deleted: i >= 0 }); }
    if (/^\/api\/context\/entries\/([^/]+)\/enabled$/.test(p)) return ok({ entry: {}, conflicts: [] });
    return err(404, "not_found", `the fixture has no route ${method} ${p}`);
  }

  function settle(r: J): string {
    const i = s.unknown_effects.indexOf(r.effect_id);
    if (i % 2 === 1) { r.state = "failed"; r.code = "absent_at_reconcile"; r.executed = false; r.outcome_known = true; r.allowed_actions = ["release"]; r.next = null; }
    else { r.state = "confirmed"; r.code = ""; r.executed = true; r.outcome_known = true; r.allowed_actions = []; r.next = null; r.provider_ref = r.provider_ref || "msg_fixture"; }
    return r.state;
  }

  function route(method: string, path: string, body: J): { status: number; body: J } {
    if (path === "/api/desktop") return ok(s.desktop);
    if (path === "/api/approvals") return ok(s.approvals);
    let m = /^\/api\/approvals\/([^/]+)\/([^/]+)$/.exec(path);
    if (m && method === "GET") { const c = [...s.approvals.waiting, ...s.approvals.recent].find((x: J) => x.id === m![2]); return c ? ok(c) : err(404, "refused", "no such request"); }
    m = /^\/api\/approvals\/([^/]+)\/([^/]+)\/decision$/.exec(path);
    if (m && method === "POST") {
      const i = s.approvals.waiting.findIndex((x: J) => x.id === m![2]); if (i < 0) return err(404, "refused", "no such request");
      const c = s.approvals.waiting[i];
      if (body.digest !== c.digest) return err(409, "refused", "what you decided on is not what is waiting now");
      s.approvals.waiting.splice(i, 1); c.waiting = false; c.decisions = []; c.state = body.decision === "approve" ? "executed_verified" : "rejected"; c.state_words = body.decision === "approve" ? "Done" : "Rejected";
      s.approvals.recent.unshift(c); refreshKill(); return ok(c);
    }
    if (path.startsWith("/api/context/")) return contextRoute(method, path.split("?")[0], body);
    if (!path.startsWith(V1)) return err(404, "not_found", "no such route");
    const p = path.slice(V1.length).split("?")[0];
    const q = new URLSearchParams(path.split("?")[1] ?? "");

    if (p === "/descriptors" && method === "GET") return ok(s.descriptors);
    if (p === "/context-schemas" && method === "GET") return ok(s.context_schemas);
    if (p === "/context-schemas/validate" && method === "POST") {
      const k = s.context_schemas.keys.find((x: J) => x.key === body.key); if (!k) return err(404, "not_found", "No form is defined for that key.");
      const errors = checkSchema(k.value, body.value); return ok(doc("validation", { ok: errors.length === 0, value: errors.length ? null : body.value, errors }));
    }
    if (p === "/policy-schema") { if (!binding(q.get("binding_id") ?? "")) return err(404, "not_found", "There is no such connection."); return ok(q.get("authority") === "terms_grant" ? s.policy_form_grant : s.policy_form_policy); }
    if (p === "/policies" && method === "GET") {
      const items = s.policies.items.filter((x: J) => (!q.get("state") || x.state === q.get("state")) && (!q.get("binding_id") || x.binding.binding_id === q.get("binding_id"))).map(withLimits);
      return ok({ ...s.policies, items, total: items.length });
    }
    if (p === "/policies" && method === "POST") return newPolicy(body, body.authority ?? "standing_policy");
    m = /^\/policies\/([^/]+)(?:\/([\w-]+))?$/.exec(p);
    if (m) {
      const pol = policy(m[1]); const act = m[2];
      if (!pol) return err(404, "not_found", "There is no such permission.");
      if (method === "GET" && !act) return ok(policyDoc(withLimits(pol)));
      if (method === "GET" && act === "activity") return ok(s.activity[pol.policy_id] ?? doc("list", { items: [], next_cursor: null, total: 0, as_of: now() }));
      if (method === "POST") {
        if (act === "revoke") { if (pol.state !== "revoked") { pol.state = "revoked"; addEvent(pol.policy_id, "revoked", body.reason ?? ""); } refreshKill(); return ok(policyDoc(pol)); }
        if (pol.state === "revoked") return err(409, "conflict", "That permission was taken back; it cannot be changed.");
        if (act === "pause") { if (pol.state !== "paused") { pol.state = "paused"; addEvent(pol.policy_id, "killed"); } return ok(policyDoc(pol)); }
        if (act === "resume") { if (pol.state === "paused") { pol.state = s.kill_switch.halted ? "halted" : "active"; addEvent(pol.policy_id, "resumed"); } return ok(policyDoc(pol)); }
        if (act === "mode") {
          if (!body.reason) return fieldsErr([{ path: "/reason", code: "required", message: "Give a reason of a few words; it is kept with the record." }]);
          pol.mode = body.mode; pol.state = body.mode === "shadow" ? "shadow" : "active"; return ok(policyDoc(pol));
        }
        if (act === "revise") {
          const base: J = { binding_id: pol.binding.binding_id, authority: pol.authority, operations: pol.operations, max_calls: pol.limits.max_calls, spend_limit_minor: pol.limits.spend_limit_minor,
            currency: pol.limits.currency, expires_at: pol.expires_at, ...(pol.authority === "standing_policy" ? { channel: pol.channel, recipient_selector: pol.recipient_selector, message_classes: pol.message_classes } : {}) };
          const { reason, ...changes } = body;
          const r = newPolicy({ ...base, ...changes }, pol.authority); if (r.status !== 201) return r;
          r.body.policy.replaces = pol.policy_id; pol.state = "revoked"; pol.replaced_by = r.body.policy.policy_id; addEvent(pol.policy_id, "revoked", reason ?? ""); refreshKill();
          return ok({ ...r.body, replaced: pol }, 201);
        }
      }
    }
    if (p === "/kill-switch" && method === "GET") { refreshKill(); return ok(doc("kill_switch", s.kill_switch)); }
    if (p === "/kill-switch" && method === "POST") {
      if (typeof body.on !== "boolean") return err(422, "invalid", "on is true or false.");
      if (body.on !== s.kill_switch.halted) setHalt(body.on);
      if (body.reason) s.kill_switch.reason = body.reason;
      refreshKill(); return ok(doc("kill_switch", s.kill_switch));
    }
    if (p === "/usage") return ok(s.usage);
    if (p === "/receipts" && method === "GET") {
      const items = s.receipts.items.filter((r: J) => (!q.get("state") || r.state === q.get("state")) && (!q.get("policy_id") || r.authority.id === q.get("policy_id")));
      const counts: J = {}; for (const r of s.receipts.items) counts[r.state] = (counts[r.state] ?? 0) + 1;
      return ok({ ...s.receipts, items, total: items.length, counts });
    }
    if (p === "/receipts/reconcile-all" && method === "POST") {
      const out: J = {}; for (const r of s.receipts.items.filter((x: J) => x.state === "unknown_outcome")) out[r.effect_id] = settle(r);
      return ok(doc("reconcile_all", { reconciled: out }));
    }
    m = /^\/receipts\/([^/]+)(?:\/(\w+))?$/.exec(p);
    if (m) {
      const r = receipt(m[1]); if (!r) return err(404, "not_found", "There is no such record.");
      if (method === "GET") return ok({ ...s.receipt_details[r.effect_id], receipt: r });
      if (m[2] === "reconcile") {
        if (r.state !== "unknown_outcome") return err(409, "nothing_to_reconcile", "Only a message whose outcome is not known can be checked with the provider.", { state: r.state });
        const before = r.state; settle(r);
        const words = r.code === "absent_at_reconcile" ? "The provider has no trace of it, so it was probably never sent. You can let it be tried again." : "The provider confirms it went out.";
        return ok({ ...s.receipt_details[r.effect_id], receipt: r, changed: r.state !== before, outcome_words: words });
      }
      if (m[2] === "release") {
        if (!body.reason || String(body.reason).trim().length < 3) return fieldsErr([{ path: "/reason", code: "required", message: "Give a reason of a few words; it is kept with the record." }]);
        if (!(r.state === "failed" && r.code === "absent_at_reconcile")) return err(409, "not_releasable", "Only a message the provider has no trace of can be let go for another try.", { state: r.state, code: r.code });
        r.state = "pending"; r.code = ""; r.allowed_actions = []; r.next = null;
        return ok({ ...s.receipt_details[r.effect_id], receipt: r, released: true, next: "Nothing was sent. The workflow can ask again; it takes a fresh check of everything." });
      }
    }
    m = /^\/timelines\/([^/]+)(?:\/([^/]+))?$/.exec(p);
    if (m) {
      if (m[1] !== "lead") return err(404, "not_found", "There is no timeline of that kind.");
      if (!m[2]) return ok(s.timeline_subjects);
      return s.timelines[m[2]] ? ok(s.timelines[m[2]]) : err(404, "not_found", "There is no such item.");
    }
    if (p === "/providers") return ok(s.providers);
    if (p === "/binding-schema") return ok(s.binding_form);
    if (p === "/bindings" && method === "GET") return ok(s.bindings);
    if (p === "/bindings" && method === "POST") {
      const { binding_id, ...rest } = body; const errs = checkSchema(s.binding_form.form, rest);
      if (errs.length) return fieldsErr(errs);
      const bid = binding_id ?? `${rest.provider}-${rest.mode}-${id("")}`.replace(/_/g, "-"); if (binding(bid)) return err(409, "binding_exists", "A connection with that name already exists.");
      const prov = s.providers.items.find((x: J) => x.id === rest.provider);
      const b: J = { binding_id: bid, provider: rest.provider, provider_label: prov?.label ?? rest.provider, mode: rest.mode, environment: rest.environment, holder: { kind: rest.holder_kind ?? "customer", id: rest.holder_id ?? "owner" },
        base_url: rest.base_url ?? "", credential: { present: false, ref: rest.credential_ref }, metered: rest.mode === "managed" || !!rest.cost_model_ref, cost_model_ref: rest.cost_model_ref ?? "", fingerprint: "rcv1:fixture", roles: [],
        authorizations: { policies: 0, grants: 0, needs_reauthorization: 0 },
        setup: { state: "setup_needed", ready_for: { sandbox: false, production: false }, needed: [{ code: "credential_missing", label: "No credential is stored for this connection", state: "needed", detail: "Add the credential the connection refers to; its value is never shown here.", blocks: ["sandbox", "production"], who_can_act: "owner" }] } };
      s.bindings.items.push(b); s.bindings.total = s.bindings.items.length; s.binding_details[bid] = doc("binding", { binding: b });
      return ok(doc("binding", { binding: b, created: true }), 201);
    }
    m = /^\/bindings\/([^/]+)(?:\/(\w+))?$/.exec(p);
    if (m) {
      const b = binding(m[1]); if (!b) return err(404, "not_found", "There is no such connection.");
      if (method === "GET") return ok(s.binding_details[b.binding_id] ?? doc("binding", { binding: b }));
      if (method === "PUT" && !m[2]) {
        const voids = voidsFor(b.binding_id);
        if (voids.length && !body.confirm_voids) return err(409, "confirmation_required", "Changing this connection ends the permissions given for it. They would need to be given again.", { voids });
        if (body.base_url !== undefined) b.base_url = body.base_url;
        if (body.credential_ref) b.credential = { ...b.credential, ref: body.credential_ref };
        for (const v of voids) { const pol = policy(v.id); if (pol) pol.state = "needs_reauthorization"; }
        return ok(doc("binding", { binding: b, voids: body.confirm_voids ? voids : [] }));
      }
      if (m[2] === "credential" && method === "PUT") {
        if (typeof body.value !== "string" || !body.value || /[\r\n]/.test(body.value)) return fieldsErr([{ path: "/value", code: "format", message: "Paste the credential as one line." }]);
        b.credential = { ...b.credential, present: true }; b.setup.needed = b.setup.needed.filter((x: J) => x.code !== "credential_missing");
        return ok(doc("credential", { credential: b.credential }));
      }
      if (m[2] === "check" && method === "POST") return ok(doc("binding", { binding: b }));
    }
    if (p === "/roles") return ok(s.roles);
    m = /^\/roles\/([^/]+)\/(switch-preview|switch)$/.exec(p);
    if (m && method === "POST") {
      const role = s.roles.items.find((r: J) => r.role === m![1]); if (!role) return err(404, "not_found", "There is no such role.");
      const to = binding(body.to_binding_id);
      if (!to || !role.providers.includes(to.provider)) return fieldsErr([{ path: "/to_binding_id", code: "enum", message: "Choose a connection for this role." }]);
      if (role.binding_id === to.binding_id) return err(409, "conflict", "That is already the connection used for this.");
      const from = role.binding_id;
      const prev = { schema: "aos.integration-ui/v1", kind: "switch_preview", role: role.role, from: from ? summary(from) : null, to: { ...summary(to.binding_id), metered: to.metered },
        voids: from ? voidsFor(from) : [], reauthorization_required: from ? voidsFor(from).map((v: J) => ({ kind: v.kind, id: v.id, suggested: null })) : [], queued: [],
        consent: { carry_over_required: !!from, records: from ? 2 : 0, carried_over: false }, metered: to.metered, needs_paid_authorization: !!(to.metered && from),
        paid_authorization_form: to.metered && from ? s.switch_preview_managed.paid_authorization_form : null, setup: { state: to.setup.state, needed: to.setup.needed },
        warnings: to.setup.state !== "ready" ? ["setup_needed"] : [], preview_digest: `d-${from}-${to.binding_id}-${voidsFor(from ?? "").length}` };
      if (m[2] === "switch-preview") return ok(prev);
      if (body.preview_digest !== prev.preview_digest) return err(409, "stale_preview", "What you confirmed is not what would happen now. Look at it again.", { preview: prev });
      let paidId: string | null = null;
      if (prev.needs_paid_authorization) {
        const pa = body.paid_authorization;
        if (!pa) return err(422, "paid_connectivity_not_authorized", "This connection is metered: switching to it needs an authorization with a spending cap.", { code: "paid_connectivity_not_authorized", form: prev.paid_authorization_form });
        const errs = checkSchema(prev.paid_authorization_form, pa); if (errs.length) return fieldsErr(errs.map((e) => ({ ...e, path: "/paid_authorization" + e.path })));
        paidId = id("pa_"); s.paid.items.push({ authorization_id: paidId, from_binding_id: from, to_binding_id: to.binding_id, cost_cap_minor: pa.cost_cap_minor, spent_minor: 0, currency: pa.currency, expires_at: pa.expires_at, authorized_by: "person:local-owner", state: "active" });
      }
      for (const v of prev.voids) { const pol = policy(v.id); if (pol) pol.state = "revoked"; }
      role.history.push({ binding_id: to.binding_id, actor: "person:local-owner", at: now() }); role.binding_id = to.binding_id;
      for (const b of s.bindings.items) b.roles = b.roles.filter((r: string) => r !== role.role);
      to.roles.push(role.role);
      return ok(doc("switch", { switched: true, role, voided: prev.voids, reauthorization_required: prev.reauthorization_required, consent: prev.consent, paid_authorization_id: paidId, warnings: prev.warnings }));
    }
    if (p === "/consent/carry-over" && method === "POST") {
      if (!body.evidence_ref || String(body.evidence_ref).trim().length < 3) return fieldsErr([{ path: "/evidence_ref", code: "minLength", message: "A few words about why their consent still holds (3 to 200 characters)." }]);
      return ok(doc("consent_carry_over", { recorded: true, already: false }));
    }
    if (p === "/paid-authorization-schema") return ok(doc("form", { form: s.switch_preview_managed.paid_authorization_form }));
    if (p === "/paid-authorizations" && method === "GET") return ok({ ...s.paid, items: s.paid.items, total: s.paid.items.length });
    if (p === "/paid-authorizations" && method === "POST") {
      const { from_binding_id, to_binding_id, ...f } = body; const errs = checkSchema(s.switch_preview_managed.paid_authorization_form, f); if (errs.length) return fieldsErr(errs);
      const a = { authorization_id: id("pa_"), from_binding_id, to_binding_id, cost_cap_minor: f.cost_cap_minor, spent_minor: 0, currency: f.currency, expires_at: f.expires_at, authorized_by: "person:local-owner", state: "active" };
      s.paid.items.push(a); return ok(doc("paid_authorization", { authorization: a }), 201);
    }
    m = /^\/paid-authorizations\/([^/]+)\/revoke$/.exec(p);
    if (m && method === "POST") {
      const a = s.paid.items.find((x: J) => x.authorization_id === m![1]); if (!a) return err(404, "not_found", "There is no such authorization.");
      a.state = "revoked"; return ok(doc("paid_authorization", { authorization: a }));
    }
    return err(404, "not_found", `the fixture has no route ${method} ${path}`);
  }

  const json = (status: number, body: J) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fx: Fixture = {
    calls, state: s,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.pathname + input.search : input.url;
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
      calls.push({ method, path, body, headers });
      const rk = `${method} ${path.split("?")[0]}`;
      const f = failures.get(rk); if (f) { failures.delete(rk); return json(f.status, f.body); }
      // the contract's idempotency: the same key and body again is the same answer, done once
      const k = headers["Idempotency-Key"];
      const h = JSON.stringify(body ?? null);
      if (k && method !== "GET") {
        const prior = seen.get(`${rk}|${k}`);
        if (prior) return prior.hash === h ? json(prior.status, prior.body) : json(409, err(409, "idempotency_conflict", "That Idempotency-Key was already used for a different request.").body);
      }
      const out = route(method, path, body ?? {});
      if (k && method !== "GET" && out.status < 300) seen.set(`${rk}|${k}`, { hash: h, status: out.status, body: out.body });
      return json(out.status, out.body);
    }) as typeof fetch,
    changes: () => calls.filter((c) => c.method !== "GET" && !/switch-preview|context-schemas\/validate/.test(c.path)),
    fail: (route, status, error, detail, extra = {}) => { failures.set(route, { status, body: { detail: { error, detail, retryable: false, ...extra } } }); },
  };
  return fx;
}
