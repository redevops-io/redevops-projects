// Ready-to-run workflow templates (agentic-os `agentic_os/workflows`, routes `/api/workflows/...`): list them with what each needs, see
// the records one can run on, preview exactly what a run would propose, launch it, follow it. Every change a run makes is a governed
// write that waits on the Approvals screen; nothing here approves anything. Everything the server says is untrusted text, rendered as
// text; only http(s) addresses become links.

export interface Need { app: string; why: string; required: boolean; connected?: boolean }
export interface TemplateStep {
  id: string; title: string; kind: "read" | "draft" | "write"; app: string; does: string; context: string[];
  approval?: boolean; stage?: string; action?: string; business_key?: string; read_back?: string; separation_of_duties?: boolean;
}
export interface WorkflowTemplate {
  id: string; title: string; summary: string; subject: string; needs: Need[]; steps: TemplateStep[];
  model: { need: "none" | "optional" | "required"; why: string }; ready: boolean; missing: string[]; sample_hint?: string;
  capability_id?: string; context_keys?: { key: string; description: string }[];
  /** "team_only": needs a second approver, so this app (one person) does not offer it; it runs on a team deployment. */
  availability?: "available" | "team_only"; second_approver?: boolean; unavailable_title?: string; unavailable_why?: string;
  /** A connected app that cannot be used as it is stored (for example Chatwoot without its account id), in words the person can act on. */
  problems?: string[];
}
export interface Candidate { id: string; label: string; detail?: string; sample?: boolean; link?: string }
export interface Fact { step: string; app: string; label: string; value: unknown; link?: string }
export interface ContextUse { key: string; value: unknown; entry: unknown }
export interface PlannedStage { stage: string; title: string; action: string; inputs: Record<string, unknown>; business_key: unknown; steps: string[]; separation_of_duties?: boolean }
export interface Preview {
  template: string; template_title?: string; subject: { id: string; label: string; sample?: boolean }; facts: Fact[]; context: ContextUse[];
  draft: { step?: string; text?: string; model?: string }; stages: PlannedStage[]; blocked: string[]; notes: string[]; digest: string; can_launch: boolean;
}
export interface RunLink { app: string; label: string; url: string }
export interface RunStage {
  stage: string; title: string; state: string; request_id: string; approve_at: string; separation_of_duties: boolean;
  result: { state?: string; note?: string; read_back?: string; decided_by?: string; proposed_by?: string; record?: string };
  links: RunLink[];
}
export interface Run {
  run_id: string; template: string; title: string; state: string; note: string; launched_by: string; sample: boolean;
  subject: { id: string; label: string }; created_at: number; updated_at: number; facts: Fact[]; draft: { text?: string }; notes: string[]; stages: RunStage[];
}

export class WorkflowError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface WorkflowTemplatesApi {
  /** null where the server has no workflow templates (an older app, a sample build) */
  templates(): Promise<WorkflowTemplate[] | null>;
  candidates(templateId: string, sample: boolean): Promise<Candidate[]>;
  preview(templateId: string, subjectId: string): Promise<Preview>;
  launch(templateId: string, subjectId: string, digest: string, sample: boolean): Promise<Run>;
  runs(): Promise<Run[]>;
  /** a run as recorded: reading it changes nothing */
  run(runId: string): Promise<Run>;
  /** follow a run: what became of its requests, and the next stage proposed (a POST: only the person's own screen does this) */
  refresh(runId: string): Promise<Run>;
  cancel(runId: string): Promise<Run>;
}

const enc = encodeURIComponent;
// A screen's read gives up after 15 s, body included, like every other read of the app (client.ts REQUEST_TIMEOUT_MS): the templates and the
// runs. A record's candidates are read from the business apps themselves and may take longer, so that read alone waits 30 s.
const READ_LIMIT_MS = 15_000;
const APPS_READ_LIMIT_MS = 30_000;

export function makeWorkflowTemplatesApi(base: string, doFetch: typeof fetch = (...a) => fetch(...a)): WorkflowTemplatesApi {
  const root = base.replace(/\/$/, "");
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown, limitMs = READ_LIMIT_MS): Promise<T> {
    let r: Response;
    const ctl = method === "GET" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), limitMs) : null;
    try {
      r = await doFetch(`${root}${path}`, method === "GET" ? { signal: ctl!.signal, headers: { Accept: "application/json" } }
        : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      if (ctl && typeof r.text === "function" && r.status !== 204) r = new Response(await r.text(), { status: r.status, statusText: r.statusText, headers: r.headers });
    } catch { throw ctl?.signal.aborted ? new WorkflowError(0, "timeout", "The app did not answer in time.") : new WorkflowError(0, "unreachable", "Can't reach the app."); }
    finally { if (timer) clearTimeout(timer); }
    if (!r.ok) {
      let code = "", said = `The app answered with error ${r.status}.`;
      try {
        const d = (await r.json())?.detail;
        if (typeof d === "string") { if (r.status < 500 && !/^(not found|internal server error)$/i.test(d)) said = d; }
        else if (d && typeof d === "object" && !Array.isArray(d)) {
          code = typeof d.error === "string" ? d.error : "";
          said = (typeof d.detail === "string" && d.detail) || said;
        }
      } catch { /* keep the generic words */ }
      throw new WorkflowError(r.status, code, said);
    }
    try { return (await r.json()) as T; }
    catch { throw new WorkflowError(r.status, "unreadable", "The app's answer could not be read."); }
  }
  return {
    async templates() {
      try {
        const d = await call<{ templates?: WorkflowTemplate[] }>("GET", "/api/workflows/templates");
        return Array.isArray(d.templates) ? d.templates : null;
      } catch (e) {
        if (e instanceof WorkflowError && (e.status === 404 || e.status === 405 || e.code === "unreadable")) return null;
        throw e;
      }
    },
    async candidates(templateId, sample) {
      const d = await call<{ candidates?: Candidate[] }>("GET", `/api/workflows/templates/${enc(templateId)}/candidates${sample ? "?sample=true" : ""}`, undefined, APPS_READ_LIMIT_MS);
      return Array.isArray(d.candidates) ? d.candidates : [];
    },
    preview: (templateId, subjectId) => call<Preview>("POST", `/api/workflows/templates/${enc(templateId)}/preview`, { subject_id: subjectId }),
    launch: (templateId, subjectId, digest, sample) => call<Run>("POST", "/api/workflows/runs", { template_id: templateId, subject_id: subjectId, digest, sample }),
    async runs() {
      const d = await call<{ runs?: Run[] }>("GET", "/api/workflows/runs");
      return Array.isArray(d.runs) ? d.runs : [];
    },
    run: (runId) => call<Run>("GET", `/api/workflows/runs/${enc(runId)}`),
    refresh: (runId) => call<Run>("POST", `/api/workflows/runs/${enc(runId)}/refresh`, {}),
    cancel: (runId) => call<Run>("POST", `/api/workflows/runs/${enc(runId)}/cancel`, {}),
  };
}

export function defaultWorkflowTemplatesApi(): WorkflowTemplatesApi | null {
  const base = (import.meta as any).env?.VITE_PROJECTS_API as string | undefined;
  return base ? makeWorkflowTemplatesApi(base) : null;          // the sample build has no app behind it
}

/** Only an http(s) address is ever made a link. */
export function safeUrl(url: unknown): string {
  return typeof url === "string" && /^https?:\/\/[^\s"'<>]+$/.test(url) ? url : "";
}

export const RUN_WORDS: Record<string, string> = {
  running: "Starting", waiting_approval: "Waiting for approval", completed: "Done, read back in the apps",
  completed_with_problems: "Done, with something to check", stopped: "Stopped: nothing more was changed", needs_attention: "Needs your attention",
  duplicate: "Already done for this record", cancelled: "Cancelled",
};
export const STAGE_WORDS: Record<string, string> = {
  not_started: "Not proposed yet", waiting_approval: "Waiting for approval", done: "Done and read back", done_unverified: "Done, but not confirmed by reading it back",
  refused: "Refused: nothing was changed", expired: "Expired: nothing was changed", failed: "Not done: nothing was changed", previewed: "Previewed only",
  outcome_unknown: "Unknown: check the application; it is not repeated by itself", duplicate: "Already done for this record",
  cancelled: "Cancelled: withdrawn from Approvals, nothing was changed", withdrawn: "Withdrawn from Approvals: nothing was changed",
};
