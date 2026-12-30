// What Sidekick knows about how a person works, the documents it may quote, the places it remembers and the model
// addresses it may use. These routes exist only in the installed app, behind its local gate (see data/desktop.ts):
// they need the person's session, and a connected agent has none of them. Everything the server says is untrusted text
// and is rendered as text. No path or entry text is ever put into a URL, and no key is ever sent: only the NAME of an
// environment variable that holds one.
export type Kind = "preference" | "rule" | "convention" | "objective" | "term" | "note";
export type Level = "global" | "app" | "workflow";

export interface ContextEntry {
  id: string; kind: Kind; level: Level; ref: string; key: string; value: unknown; text: string;
  enabled: boolean; source: "user" | "imported" | "agent" | string; created: number; updated: number; version: number;
}
export interface Conflict { kind: Kind; level: Level; ref: string; key: string; entry_ids: string[] }
export type StoreState = "empty" | "ok" | "corrupt" | "newer_version" | "unreadable";
// `GET /api/context/state` is the header (counts only); the list and the clashes come from `GET /api/context/entries`.
// `state()` below puts them together, so the screens hold one object.
export interface ContextState {
  state: StoreState; detail: string; revision: number; entries: ContextEntry[]; by_kind: Record<string, number>;
  limit: number; location: string; storage_note: string; conflicts: Conflict[];
  /** what the app can read in the documents Sidekick may quote; absent on an app that does not say */
  knowledge?: { engine?: string; pdf?: boolean; pypdf?: boolean; docx?: boolean; isolated?: boolean };
}

export type KeyRole = "fact" | "preference" | "constraint" | "convention" | "objective";
export type KeyType = "string" | "integer" | "number" | "boolean" | "string_list" | "object";
export interface KeyDecl {
  key: string; role: KeyRole; type: KeyType; description: string; scopes: string[]; default?: unknown;
  choices?: unknown[] | null; minimum?: number | null; maximum?: number | null; restrictive?: boolean; effect?: string;
}
export interface CapabilityDecl { capability_id: string; title: string; summary: string; terms?: unknown; keys: KeyDecl[] }
export interface FieldDecl { name: string; type: string; required?: boolean; choices?: string[] | null }
export interface CollectionDecl { name: string; fields: FieldDecl[] }
export interface ApplicationDecl { id: string; name: string; collections: CollectionDecl[] }
interface StateHeader {
  state: StoreState; detail: string; revision: number; entries: number; by_kind: Record<string, number>;
  limit: number; location: string; storage_note: string; conflicts: number; knowledge?: ContextState["knowledge"];
}
interface EntryList { state: { state: StoreState; detail: string }; entries: ContextEntry[]; conflicts: Conflict[] }
/** something the person might expect to set that the installed workflows do not support, with the words to tell them so */
export interface Unsupported { what: string; words: string }
export interface Declarations { capabilities: CapabilityDecl[]; applications: ApplicationDecl[]; kinds: string[]; scopes: string[]; unsupported?: Unsupported[] }

export interface NewEntry { kind: Kind; level?: Level; ref?: string; key?: string; value?: unknown; text?: string; enabled?: boolean }
export interface Created { entry: ContextEntry; declared_by: string[]; conflicts: Conflict[]; warning?: string }

/** `label` is the plain words of the key (the workflow's title for a rule, `your word “x”` for a term) */
export interface AppliedItem { entry_id: string; key: string; label?: string; value?: unknown; level?: Level; ref?: string; effect?: string; used_for?: string }
export interface SkippedItem { entry_id: string; reason: string; detail?: string }
export interface Discrepancy { key: string; entry_id: string; you_said: unknown; evidence_says: unknown }
export interface AppliedObjective { entry_id: string; key: string; value: unknown; level: Level; ref: string }
export interface AppliedView {
  capability_id?: string; values: Record<string, unknown>; sources: unknown; applied: AppliedItem[]; skipped: SkippedItem[]; conflicts: Conflict[];
  discrepancies: Discrepancy[]; terms: Record<string, string>; objectives: AppliedObjective[];
}

export interface Pack { schema: string; count: number; digest: string; entries: unknown[] }
export interface ReviewRow { index: number; status: "new" | "conflicts" | "already_here" | "refused"; code?: string; message?: string; kind: string; scope: string; key: string; value: unknown; text: string }
export interface ImportReview { count: number; new: number; conflicts: number; already_here: number; refused: number; entries: ReviewRow[] }
export interface Imported { added: number; ids: string[]; enabled: false; message: string }

export interface Place { path: string; label: string; remembered?: boolean }

export interface Endpoint {
  id: string; url: string; model: string; boundary: "inside" | "outside"; categories: string[]; key_env: string; note: string; authorized_at: number | null;
  /** this address is selected AND usable (an older app: only selected); see `selected` and `usable` */
  serves_questions?: boolean; in_use?: boolean;
  /** a key for this address is kept in the app's credential store (the key itself is never sent back) */
  key_stored?: boolean;
  /** the person's choice as routing resolves it: selected says nothing about whether it can answer now */
  selected?: boolean;
  /** whether the key it needs can be read now; undefined from an older app (then it is not known) */
  key?: KeyState;
  /** selected or not, whether it could answer now: its key is readable or none is needed, and nothing waits for a confirmation */
  usable?: boolean;
  problem?: ModelProblem | null;
  /** the app's words for that problem */
  problem_words?: string;
  /** who uses this address when the person named it: "sidekick", "apps" (their apps and suite services), "planner" (mission planning) */
  roles?: string[];
  /** authorized as inside the network, but the app's boundary rule now counts the address as outside: it is not used until the person
   *  confirms it again */
  needs_consent?: boolean;
}
/** Whether the key an address needs can be read now. `inaccessible`: a key is saved but the app's credential store is not open (locked,
 *  cancelled or denied: one state); `missing`: the store is open but the saved key is absent, or the variable named is not set. */
export type KeyState = "none_needed" | "readable" | "inaccessible" | "missing";
export type ModelProblem = "key_inaccessible" | "key_missing" | "needs_consent";
/** Where the app keeps a key typed here: whether it can, which store holds the store's own key, and the app's words for it. */
export interface Credentials {
  available: boolean;
  /** "macos-keychain" | "windows-credential-manager" | "secret-service" | "key-file" | "" (not said) */
  store?: string;
  words?: string;
  /** While the store is not open: what the person can do to open it (a desktop build), in words. */
  remedy?: string;
  /** While the store is not open: whether a key named by an environment variable can reach this app at all (false in an installed
   *  macOS build, which receives no shell variables); undefined from an app that does not say, which keeps the variable field. */
  env_keys?: boolean;
  /** Where such a variable must be set for this app, in words. */
  env_words?: string;
  /** "key_mismatch": the store opened with another key than the one the saved keys were kept with */
  problem?: string;
}
export interface EnvEndpoint {
  name: string; url: string; state: string;
  /** the model its variables name, and the NAME of the variable that holds its key (never the key); from an app that says them */
  model?: string; key_env?: string;
  /** what becomes of that variable, in words: Authorize moves a copy of its key into the store; once kept, it may be removed */
  key_env_words?: string;
}
export interface Egress {
  /** the id of the authorized address selected to answer questions (the same as `selected`); null when none is */
  serving?: string | null;
  /** the selected address, and the one that can answer: the selected one when it is usable, else null. Absent from an older app. */
  selected?: string | null; answering?: string | null;
  selected_problem?: ModelProblem | null;
  /** the app's one sentence about the selected model, and what to do when it cannot answer */
  selected_words?: string; selected_remedy?: string | null;
  state: string; endpoints: Endpoint[]; environment: EnvEndpoint[]; categories: Record<string, string>; note: string; local_only: boolean;
  /** present when the app can keep a key itself (then a key is typed here, not named by an environment variable) */
  credentials?: Credentials;
}
/** The models a server lists at <address>/v1/models, asked once with the key typed (not kept) or the key kept for an authorized address. */
export interface ModelList { ok: boolean; models: string[]; words: string }
/** Model servers found on this computer (loopback only): what a person may pick. */
export interface LocalModels {
  found: { server: string; url: string; models: string[]; authorized?: string[] }[];
  checked: { server: string; url: string; answered: boolean }[];
}
/** One real, minimal request to an authorized address, and what came of it in plain words. */
export interface EndpointTest { ok: boolean; words: string; status?: number | null; ms?: number }
/** What the app answers to an authorization: the address as it was stored (it may differ from what was typed). */
export interface Authorized {
  authorization?: { id?: string; url?: string; key_stored?: boolean };
  /** the test Save ran first (the address's model list, and a short chat request when a model is named), in plain words */
  check?: { ok?: boolean; words?: string };
  /** the key was moved from that variable into the store; the words say the variable may now be removed */
  moved_from_env?: { name?: string; words?: string };
}
export interface Authorize {
  url: string; categories: string[]; model?: string; allow_external?: boolean; key_env?: string; note?: string;
  /** the key itself, kept by the app in its credential store; only sent when the app said it can keep one */
  key?: string; keep_key?: boolean;
  /** remove the key saved for this address and model (an app that keeps a saved key by default; see `keepsKeysByDefault`) */
  forget_key?: boolean;
  /** the NAME of the variable holding the key of an address configured through the environment: the app moves that key into its store */
  key_from_env?: string;
  /** who may use the address; sent only when the person ticked one */
  roles?: string[];
  /** keep it although the test Save runs first failed (the app refuses it with `test_failed` otherwise); only after the person chose so */
  save_anyway?: boolean;
}

/** The Mac App Store build's answer instead of writing the suite's model.env: the lines to put there (the key's place is named, the key
 *  itself is never in them) and the app's words. */
export interface SuiteEnvLines { store_build: boolean; lines: string[]; words: string }

export interface FollowupStep {
  step_id: string; app: string; collection: string; values: Record<string, unknown>; record_id: string;
  status: "proposed" | "already_applied" | "blocked"; problems: string[]; needs_acknowledgement: boolean;
  /** the reasons a step needs a look: one sentence, or one per reason */
  why: string | string[];
}
export interface FollowupProposal {
  proposal_id: string; digest: string; rule_id: string; rule_title: string;
  source: { app: string; collection: string; record_id: string; amount?: unknown; summary: string };
  skipped: null | { reason: string; why: string | string[] }; steps: FollowupStep[];
}
/** How much of what was found is shown: a long list is cut, and `notes` says anything else the person should know. */
export interface FollowupPage { total?: number; shown?: number; truncated?: boolean; notes?: string[] }
export interface FollowupContext extends FollowupPage { applied: AppliedItem[]; skipped?: unknown[]; conflicts?: unknown[]; discrepancies?: unknown[]; order?: unknown; reason?: string }
export interface FollowupProposed extends FollowupPage { proposals: FollowupProposal[]; context?: FollowupContext; today?: string }
export interface StepResult { step_id: string; result: "applied" | "already_applied" | "not_requested" | "needs_acknowledgement" | "blocked" | "refused" }
export interface FollowupApplied { status: string; results: StepResult[] }

export interface Citation {
  n: number; source: string; source_id: string; locator: string; passage: string;
  /** true: `passage` is only the lines a model picked from the passage, exactly as the file has them, with [...] where lines are skipped */
  excerpt?: boolean; lines?: string[];
  /** the contract-fact status of each quoted line that states a figure (agentic-os facts_render); "" names the whole added clause */
  line_status?: { line: string; statuses: { slot: string; status: string; note: string; ref?: string; fact_ref?: string; resolution_version?: string }[] }[];
  /** the app added this clause because it decides a figure the quoted lines state (it was not among the closest passages or a model's choice) */
  added_by_app?: boolean; why?: string;
}

export class ContextError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface ContextApi {
  state(): Promise<ContextState>;
  declarations(): Promise<Declarations>;
  create(entry: NewEntry): Promise<Created>;
  update(id: string, patch: Partial<NewEntry> & { version: number }): Promise<{ entry: ContextEntry; conflicts?: Conflict[]; warning?: string }>;
  setEnabled(id: string, enabled: boolean): Promise<unknown>;
  remove(id: string): Promise<void>;
  applied(capability: string, appId: string): Promise<AppliedView>;
  exportPack(): Promise<{ text: string; count: number }>;
  reviewImport(pack: unknown): Promise<ImportReview>;
  applyImport(pack: unknown, indexes: number[]): Promise<Imported>;
  locations(): Promise<Place[]>;
  forgetLocation(path: string): Promise<void>;
  removeAll(confirm: string): Promise<{ removed: number }>;
  recover(): Promise<unknown>;
  egress(): Promise<Egress>;
  authorize(body: Authorize): Promise<Authorized>;
  revokeEndpoint(id: string): Promise<void>;
  localModels(): Promise<LocalModels>;
  testEndpoint(id: string): Promise<EndpointTest>;
  /** the models the server at `url` lists; `key` is used for this one request and not kept; `id` uses the key kept for that address */
  listModels(body: { url: string; key?: string; id?: string; allow_external?: boolean }): Promise<ModelList>;
  /** the Store build only: the lines for the suite's model.env (that build writes nothing outside its own folder) */
  suiteEnvLines?(): Promise<SuiteEnvLines>;
  followupPropose(recordId?: string): Promise<FollowupProposed>;
  followupApply(proposalId: string, digest: string, approve: string[], acknowledge: string[]): Promise<FollowupApplied>;
}

const enc = encodeURIComponent;
const READ_LIMIT_MS = 15_000;

export function makeContextApi(base: string, doFetch: typeof fetch = (...a) => fetch(...a)): ContextApi {
  const root = base.replace(/\/$/, "");
  async function raw(method: string, path: string, body?: unknown): Promise<Response> {
    let r: Response;
    // a read that never answers, body included, must end; a change is not cut short (it may be running)
    const ctl = method === "GET" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), READ_LIMIT_MS) : null;
    try {
      r = await doFetch(`${root}${path}`, method === "GET" ? { signal: ctl!.signal } : { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (ctl && typeof r.text === "function" && r.status !== 204) r = new Response(await r.text(), { status: r.status, statusText: r.statusText, headers: r.headers });
    } catch { throw ctl?.signal.aborted ? new ContextError(0, "timeout", "The app did not answer in time.") : new ContextError(0, "unreachable", "Can't reach the app."); }
    finally { if (timer) clearTimeout(timer); }
    if (!r.ok) {
      let code = "", said = `The app answered with error ${r.status}.`;
      try {
        const d = (await r.json())?.detail;
        if (typeof d === "string") { if (r.status < 500 && !/^(not found|internal server error)$/i.test(d)) said = d; }
        else if (d && typeof d === "object" && !Array.isArray(d)) {
          const c = d.error ?? d.code;
          code = typeof c === "string" ? c : "";
          said = (typeof d.detail === "string" && d.detail) || (typeof d.message === "string" && d.message) || said;
        }
      } catch { /* keep the generic words */ }
      throw new ContextError(r.status, code, said);
    }
    return r;
  }
  const json = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const r = await raw(method, path, body);
    try { return (await r.json()) as T; }
    catch { throw new ContextError(r.status, "unreadable", "The app's answer could not be read."); }
  };
  return {
    async state() {
      const [head, list] = await Promise.all([json<StateHeader>("GET", "/api/context/state"), json<EntryList>("GET", "/api/context/entries")]);
      return { ...head, state: head.state, detail: head.detail, entries: Array.isArray(list.entries) ? list.entries : [], conflicts: Array.isArray(list.conflicts) ? list.conflicts : [] };
    },
    declarations: () => json<Declarations>("GET", "/api/context/declarations"),
    create: (entry) => json<Created>("POST", "/api/context/entries", entry),
    update: (id, patch) => json("PUT", `/api/context/entries/${enc(id)}`, patch),
    setEnabled: (id, enabled) => json("POST", `/api/context/entries/${enc(id)}/enabled`, { enabled }),
    async remove(id) { await json("DELETE", `/api/context/entries/${enc(id)}`); },
    applied(capability, appId) {
      const q = new URLSearchParams();
      if (capability) q.set("capability", capability);
      if (appId) q.set("app_id", appId);
      return json<AppliedView>("GET", `/api/context/applied${q.size ? `?${q}` : ""}`);
    },
    async exportPack() {
      const text = await (await raw("GET", "/api/context/export")).text();
      let count = 0;
      try { count = Number(JSON.parse(text)?.count) || 0; } catch { /* the file is still saved exactly as sent */ }
      return { text, count };
    },
    reviewImport: (pack) => json<ImportReview>("POST", "/api/context/import/review", { pack }),
    applyImport: (pack, indexes) => json<Imported>("POST", "/api/context/import/apply", { pack, indexes }),
    async locations() {
      const d = await json<{ locations: Place[] }>("GET", "/api/context/locations");
      return (d.locations ?? []).filter((p) => p.path && p.remembered !== false).map((p) => ({ path: String(p.path), label: String(p.label ?? "") }));
    },
    async forgetLocation(path) { await json("POST", "/api/context/locations/forget", { path }); },
    removeAll: (confirm) => json<{ removed: number }>("POST", "/api/context/remove-all", { confirm }),
    recover: () => json("POST", "/api/context/recover", {}),
    egress: () => json<Egress>("GET", "/api/model-egress"),
    authorize: (body) => json<Authorized>("POST", "/api/model-egress", body),
    async revokeEndpoint(id) { await json("DELETE", `/api/model-egress/${enc(id)}`); },
    async localModels() {
      const d = await json<Partial<LocalModels>>("GET", "/api/model-egress/local");
      return { found: Array.isArray(d.found) ? d.found : [], checked: Array.isArray(d.checked) ? d.checked : [] };
    },
    async testEndpoint(id) {
      const d = await json<{ test?: EndpointTest }>("POST", `/api/model-egress/${enc(id)}/test`, {});
      if (!d.test || typeof d.test.words !== "string") throw new ContextError(200, "unreadable", "The app's answer could not be read.");
      return d.test;
    },
    async listModels(body) {
      const d = await json<Partial<ModelList>>("POST", "/api/model-egress/models", body);
      const models = Array.isArray(d.models) ? d.models.filter((m): m is string => typeof m === "string" && m.length > 0) : [];
      return { ok: d.ok === true, models, words: typeof d.words === "string" ? d.words : "" };
    },
    async suiteEnvLines() {
      // in the Store build this route writes nothing: it answers with the lines to copy (installation_config.suite_env_guidance)
      const d = await json<{ written?: Partial<SuiteEnvLines> }>("POST", "/api/installation-config/suite-env", {});
      const w = d.written ?? {};
      const lines = Array.isArray(w.lines) ? w.lines.filter((l): l is string => typeof l === "string" && l.length > 0) : [];
      return { store_build: w.store_build === true, lines, words: typeof w.words === "string" ? w.words : "" };
    },
    followupPropose: (recordId) => json<FollowupProposed>("POST", "/api/workflows/followup/propose", recordId ? { record_id: recordId } : {}),
    followupApply: (proposalId, digest, approve, acknowledge) =>
      json<FollowupApplied>("POST", "/api/workflows/followup/apply", { proposal_id: proposalId, digest, approve, acknowledge }),
  };
}

// ---- words for a person --------------------------------------------------------------------------------------------

export const KIND_GROUPS: { kind: Kind; title: string; empty: string }[] = [
  { kind: "preference", title: "Preferences", empty: "No preferences yet." },
  { kind: "rule", title: "Rules", empty: "No rules yet." },
  { kind: "convention", title: "Workflows you defined", empty: "No workflows of your own yet." },
  { kind: "objective", title: "Objectives", empty: "No objectives yet." },
  { kind: "term", title: "Your words", empty: "No words of your own yet." },
  { kind: "note", title: "Notes", empty: "No notes yet." },
];

/** The reaches a person's own word may have: a free-text question has no application, so "one application" is not offered. */
export const TERM_SCOPES: Level[] = ["global", "workflow"];

export const SCOPE_WORDS: Record<string, string> = { global: "Everywhere", app: "One application", workflow: "This workflow only" };

export function scopeWords(level: string, ref: string, decl: Declarations | null): string {
  if (level === "app") return `In the ${decl?.applications.find((a) => a.id === ref)?.name ?? ref} application`;
  if (level === "workflow") return `In the workflow “${decl?.capabilities.find((c) => c.capability_id === ref)?.title ?? ref}”`;
  return "Everywhere";
}

/** Plain words for what a server refusal means. The three the product defines are fixed; the rest keep the app's own words. */
export function refusalWords(e: unknown): string {
  const err = e as Partial<ContextError> | undefined;
  switch (err?.code) {
    case "bad_key": return "Sidekick does not know that setting, so it cannot be changed here.";
    case "reserved_key": return "Context shapes what is suggested; it cannot change approvals, permissions, policy, sending of data or passwords.";
    case "secret_detected": return "This looks like a password or key. Keep those in your credential store; write only its name here.";
    case "stale": return "This entry was changed somewhere else since you opened it. Reload to see the latest, then make your change again.";
    case "store_unavailable": return "Your context cannot be saved right now, and nothing was changed.";
    case "bad_scope": return err.message && !/^The app answered \d+\.$/.test(err.message) ? err.message : "That cannot apply there. Choose where else it should apply.";
    case "not_found": return "That entry no longer exists. Reload to see what is there now.";
    default: return err?.message || "That did not work.";
  }
}
