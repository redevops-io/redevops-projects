// The installed app's own routes: approvals, connected agents and installed applications. They exist only behind the
// desktop's local gate and need the session of the person who opened the app (the gate's shim adds it to same-origin
// /api/ requests). Anywhere else `/api/desktop` does not answer, and these screens are not offered.
import { makeContextApi, type ContextApi } from "./context";
import { makeFactConfirmationApi, type FactConfirmationApi } from "./factConfirmation";
import type { PendingStatus } from "./pending";

// `context` is the person's own context (what Sidekick knows, their documents, model addresses). It is absent from an
// installed app that predates it, and then nothing of it is offered or requested.
// `fact_confirmation`: a person may confirm a model's proposed contract figure here (absent in an app that predates it: not offered).
// `answer_export`: the server offers an answer as a record to keep (same envelope and verdict as the answer); this app has no Export control yet.
// `app`: how the installed app is named and whether it is the Mac App Store build. `settings`: Members, Security and Retention are answered by
// the app itself (/api/desktop/settings). `folders`: the folders allowed in the app's window can be listed (/api/desktop/folders). Absent in an
// app that predates them: then nothing of it is offered or requested.
export interface DesktopFeatures { approvals: boolean; agents: boolean; applications: boolean; context?: boolean; fact_confirmation?: boolean; answer_export?: boolean;
  app?: { name: string; store: boolean }; settings?: boolean; folders?: boolean }

/** One row of Settings, Security: a protection in force, in the app's own words. */
export interface SecurityRow { label: string; value: string; detail: string; tone: "ok" | "warn" | "mut" | (string & {}) }
/** One thing the app keeps on this computer, with its size and how it is cleared (here, on its own page, or not at all and why). */
export interface KeptItem {
  id: string; label: string; where: string; bytes: number; files: number; complete: boolean; count: number | null; count_words: string | null;
  clear: { here: boolean; words: string; warning?: string; section?: string } | null; kept_because?: string;
}
export interface Retention { items: KeptItem[]; total: { bytes: number; files: number; complete: boolean }; sentences: string[] }
export interface LocalSettings {
  app: { name: string; store: boolean };
  members: { person: { full_name: string; login: string }; agents_active: number; sentences: string[] };
  security: { rows: SecurityRow[] };
  retention: Retention;
}
export interface AllowedFolders { store: boolean; granted: string[]; how?: string; app: { name: string; store: boolean } }

export interface Pair { label: string; value: string }
export interface ApprovalCard {
  source: string; id: string; ref: string; title: string; application: string; state: string; state_words: string;
  requested_by: string; requester_label: string; waiting: boolean; running?: boolean; blocked: string;
  decisions: string[]; digest: string; attestation: string; technical: string; created_at: number | null; expires_at: number | null;
  changes: Pair[]; outcome: Pair[]; tables: { title: string; columns: string[]; rows: string[][] }[];
  affected: { label: string; url?: string }[]; native_note: string;
  /** How Today, Attention, Summary and the dashboards name this approval: `approval:<source>:<id>`. Absent in an app that predates it. */
  item_id?: string;
  /** Nobody can approve it (its agent was disconnected, or its authority ended): reject is all there is. Absent in an app that predates it. */
  requires_dismissal?: boolean;
  /** Why, said plainly by the app. */
  dismissal_reason?: string;
}
/** `status` says whether `waiting` is an answer (state `ok`), what was last known (`stale`), or that there is none to give. Absent in an app that predates it. */
export interface ApprovalListing { waiting: ApprovalCard[]; recent: ApprovalCard[]; problems: string[]; status?: PendingStatus }

export interface Grantable { grant: string; meaning: string; changes: boolean }
// label: how every screen names the agent (its name, with its id appended when another agent's name reads the same); older apps send none
/** Whether an agent can reach the app, from evidence (a request with its token since this run of the app started, its token file, whether
 * the settings its client was given still lead to the app), never from its record alone. `setup` (state `needs_settings`): the new settings,
 * which name the token file and hold no secret. `action` says what the person can do. Absent in an app that predates it. */
export interface AgentHealth {
  state: "connected" | "not_seen" | "needs_settings" | "needs_reconnect" | "revoked"; detail: string; last_seen_at?: number | null;
  action?: "copy_settings" | "reconnect" | "connect_again"; setup?: ClientSetup[]; setup_notes?: string[];
}
export interface LocalAgent { id: string; name: string; label?: string; grants: string[]; created_at: number; last_used_at: number | null; revoked_at: number | null; client: string; active: boolean; health?: AgentHealth }
export interface AgentListing { agents: LocalAgent[]; grantable: Grantable[]; clients: string[]; default_days: number; max_days: number }
/** One document source this session has registered, and whether the agent may read passages of it now. */
export interface AgentSource { source_id: string; name: string; kind: string; allowed: boolean }
/** One client's settings for connecting it (the Mac App Store build): `text` is what is pasted or run, with the token in it. */
/** One client's settings. `advanced` marks the bare web address: it sends the token to whatever holds the agent port, so it is
 * folded away with its warning (in `where`); every other entry starts the app's helper, which checks the app before it sends it. */
export interface ClientSetup { client: string; title: string; kind: "json" | "command"; where: string; text: string; advanced?: boolean }
/** What connecting returned. The default build names a token file and never returns the token. The Store build writes no file and
 * returns the token once (`token_shown_once`), inside `setup`, one entry per client; `setup_notes` says what is not offered, and why. */
export interface Connected {
  agent: LocalAgent; token_file: string; expires_in_days: number; mcp_server: unknown;
  token?: string; token_shown_once?: boolean; mcp_http?: unknown; setup?: ClientSetup[]; setup_notes?: string[];
}
/** What Reconnect returned: a new token in the agent's token file (never the token itself) and the settings that name that file. */
export interface Reconnected { agent: LocalAgent; reissued: boolean; token_file: string; setup: ClientSetup[]; setup_notes?: string[]; health: AgentHealth }
/** One agent's authority as the authority store holds it (Settings, Authority). `authority` is null when the store holds none. */
export interface AgentAuthority {
  id: string; label: string; client: string; grants: string[]; connected_at: number; last_used_at: number | null; revoked_at: number | null;
  state: "active" | "expired" | "revoked" | "missing";
  authority: null | { issued_at: number; expires_at: number; may_delegate: boolean; max_actions: number; max_parallel: number; spend_usd: number;
    digest: string; capabilities: { capability: string; max_tier: number }[] };
}
export interface AuthorityListing { available: boolean; reason?: string; agents: AgentAuthority[]; default_days?: number; max_days?: number }

export interface AppField { name: string; type: "text" | "long_text" | "number" | "boolean" | "date" | "choice"; required?: boolean; choices?: string[] }
export interface AppBlock { type: "text" | "records" | "form" | "approvals"; text?: string; collection?: string; columns?: string[]; submit?: string }
export interface AppDefinition {
  id: string; name: string; version: number; summary: string;
  state: { collections: { name: string; max_records: number; fields: AppField[] }[] };
  views: { id: string; title: string; blocks: AppBlock[] }[];
}
export interface AppRecord { id: string; values: Record<string, unknown>; revision: number; updated_by: string }
export interface InstalledApp { app_id: string; name: string; version: number; summary: string; installed_by: string }
export interface OpenApp { app_id: string; version: number; installed_by: string; definition: AppDefinition; records: Record<string, AppRecord[]>; changed_capabilities: { capability: string; change: string }[] }
export interface ImportReview { name: string; digest: string; rows: Pair[]; technical: string }

export class DesktopError extends Error {
  /** true when the app itself refused, in a sentence of its own (`{error: "refused", detail}`): nothing was done, and the sentence says why */
  refusal = false;
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

/** Whether this page is the installed app's own: only the app's local gate adds its session script to the page. */
export const runningInInstalledApp = (): boolean => typeof document !== "undefined" && !!document.querySelector('script[src$="local-capability-shim.js"]');

export interface DesktopApi {
  features(): Promise<DesktopFeatures | null>;
  approvals(): Promise<ApprovalListing>;
  approval(source: string, id: string): Promise<ApprovalCard>;
  decide(source: string, id: string, decision: string, digest: string, attested: boolean): Promise<ApprovalCard>;
  agents(): Promise<AgentListing>;
  connect(name: string, grants: string[], days: number, client: string): Promise<Connected>;
  revoke(id: string): Promise<void>;
  /** A new token in the same file for an agent whose token file is gone. Absent in a client made for an app that predates it. */
  reconnect?(id: string): Promise<Reconnected>;
  /** Each agent's authority, read from the authority store. Absent in a client made for an app that predates it. */
  authority?(): Promise<AuthorityListing>;
  /** the sources registered in this session, each with this agent's current permission */
  agentSources(id: string): Promise<AgentSource[]>;
  /** replaces the whole set the agent may read; an empty list withdraws all */
  setAgentSources(id: string, sourceIds: string[]): Promise<void>;
  applications(): Promise<InstalledApp[]>;
  application(id: string): Promise<OpenApp>;
  addRecord(id: string, collection: string, values: Record<string, unknown>): Promise<AppRecord>;
  exportApp(id: string): Promise<{ name: string; text: string }>;
  reviewImport(bundle: unknown): Promise<ImportReview>;
  importApp(bundle: unknown, digest: string): Promise<{ app_id: string }>;
  /** Present on the real client; the screens that need it are offered only when `features().context` is true. */
  context?: ContextApi;
  /** Present on the real client; offered only when `features().fact_confirmation` is true. */
  facts?: FactConfirmationApi;
  /** Settings for the person at the app (offered only when `features().settings` is true). */
  settings?(): Promise<LocalSettings>;
  /** Deletes what one Retention item keeps; `confirm` repeats the item (the second step of the person's confirmation). */
  clearKept?(item: string): Promise<{ cleared: string; removed: number; said: string; retention: Retention }>;
  /** The folders allowed in the app's window (offered only when `features().folders` is true). */
  folders?(): Promise<AllowedFolders>;
}

const enc = encodeURIComponent;
const READ_LIMIT_MS = 15_000;

export function makeDesktopApi(base: string, doFetch: typeof fetch = (...a) => fetch(...a)): DesktopApi {
  const root = base.replace(/\/$/, "");
  async function raw(path: string, body?: unknown, method = "POST"): Promise<Response> {
    let r: Response;
    // a read that never answers must end, or its screen would wait for ever; a change is not cut short (it may be running)
    const ctl = body === undefined ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), READ_LIMIT_MS) : null;
    try {
      r = await doFetch(`${root}${path}`, body === undefined ? { signal: ctl!.signal } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (ctl && typeof r.text === "function" && r.status !== 204) {           // a read is bounded including its body
        const text = await r.text();
        r = new Response(text, { status: r.status, statusText: r.statusText, headers: r.headers });
      }
    } catch { throw ctl?.signal.aborted ? new DesktopError(0, "The app did not answer in time.", "timeout") : new DesktopError(0, "Can't reach the app."); }
    finally { if (timer) clearTimeout(timer); }
    if (!r.ok) {
      let said = `The app answered with error ${r.status}.`;
      let refused = false;
      // the app's own refusal words are kept; a framework's bare "Internal Server Error" or "Not Found" is not shown to a person
      try {
        const d = (await r.json())?.detail ?? {};
        const words = typeof d === "string" ? (r.status >= 500 || /^(not found|internal server error)$/i.test(d) ? "" : d) : d.detail || d.message;
        said = words || said;
        refused = typeof d === "object" && d !== null && d.error === "refused" && typeof d.detail === "string" && d.detail !== "";
      } catch { /* keep it */ }
      const failure = new DesktopError(r.status, said);
      failure.refusal = refused;
      throw failure;
    }
    return r;
  }
  const get = async <T,>(path: string, body?: unknown, method?: string): Promise<T> => {
    const r = await raw(path, body, method);
    try { return (await r.json()) as T; }
    catch { throw new DesktopError(r.status, "The app's answer could not be read.", "unreadable"); }
  };
  return {
    // null means "this is not the installed app": the route does not exist, or something else answers there. A question that could not be
    // asked (no answer, a refusal, a server error, a garbled answer) throws, so that it is asked again instead of being remembered as "no".
    async features() {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), READ_LIMIT_MS);
      try {
        let r: Response;
        try { r = await doFetch(`${root}/api/desktop`, { signal: ctl.signal }); } catch { throw new DesktopError(0, "Can't reach the app."); }
        if (r.status === 404 || r.status === 501) return null;
        if (!r.ok) throw new DesktopError(r.status, "The app could not say what it offers.");
        if ((r.headers.get("content-type") ?? "").includes("text/html")) return null;            // a static site's page, not the app
        let f: Partial<DesktopFeatures> | null;
        try { f = await r.json(); } catch { throw new DesktopError(0, "The app's answer could not be read.", "unreadable"); }
        return typeof f?.approvals === "boolean" ? (f as DesktopFeatures) : null;
      } finally { clearTimeout(timer); }
    },
    approvals: () => get<ApprovalListing>("/api/approvals"),
    approval: (source, id) => get<ApprovalCard>(`/api/approvals/${enc(source)}/${enc(id)}`),
    decide: (source, id, decision, digest, attested) => get<ApprovalCard>(`/api/approvals/${enc(source)}/${enc(id)}/decision`, { decision, digest, attested }),
    agents: () => get<AgentListing>("/api/local-agents"),
    connect: (name, grants, days, client) => get<Connected>("/api/local-agents", { name, grants, days, client }),
    async revoke(id) { await get(`/api/local-agents/${enc(id)}/revoke`, {}); },
    reconnect: (id) => get<Reconnected>(`/api/local-agents/${enc(id)}/reconnect`, {}),
    authority: () => get<AuthorityListing>("/api/local-agents/authority"),
    async agentSources(id) { return (await get<{ sources: AgentSource[] }>(`/api/local-agents/${enc(id)}/sources`)).sources ?? []; },
    async setAgentSources(id, sourceIds) { await get(`/api/local-agents/${enc(id)}/sources`, { source_ids: sourceIds }, "PUT"); },
    applications: async () => (await get<{ applications: InstalledApp[] }>("/api/applications")).applications,
    application: (id) => get<OpenApp>(`/api/applications/${enc(id)}`),
    addRecord: (id, collection, values) => get<AppRecord>(`/api/applications/${enc(id)}/collections/${enc(collection)}/records`, { values }),
    async exportApp(id) {
      const r = await raw(`/api/applications/${enc(id)}/export`);
      const named = /filename="([A-Za-z0-9_.-]+)"/.exec(r.headers.get("content-disposition") ?? "");
      return { name: named?.[1] ?? `${id}.app-bundle.json`, text: await r.text() };
    },
    reviewImport: (bundle) => get<ImportReview>("/api/applications-import/review", { bundle }),
    importApp: (bundle, digest) => get<{ app_id: string }>("/api/applications-import", { bundle, digest }),
    settings: () => get<LocalSettings>("/api/desktop/settings"),
    clearKept: (item) => get<{ cleared: string; removed: number; said: string; retention: Retention }>("/api/desktop/settings/clear", { item, confirm: item }),
    folders: () => get<AllowedFolders>("/api/desktop/folders"),
    context: makeContextApi(base, doFetch),
    facts: makeFactConfirmationApi(base, "main", doFetch),
  };
}

export function defaultDesktopApi(): DesktopApi | null {
  const base = (import.meta as any).env?.VITE_PROJECTS_API as string | undefined;
  return base ? makeDesktopApi(base) : null;           // the sample build has no app behind it
}
