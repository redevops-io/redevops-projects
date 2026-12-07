// The installed app's routes for a person to confirm or reject a model-proposed contract figure. They need the person's own session (the
// local gate's shim adds it to same-origin /api/ requests); the server authorizes, issues the confirmation and re-verifies it, and refuses
// everyone else, whatever this screen shows. Offered only when /api/desktop answers `fact_confirmation: true`.
//
// TODO(P3a): the confirm/reject endpoint belongs to agentic-os's approvals (P3a); its shape is not published yet. The paths and bodies
// below are this module's placeholder and the ONLY place to change when it is: the screens use FactConfirmationApi alone.
import type { ConfirmationRecord } from "./contractFacts";

/** What the person is shown before deciding: exactly what the server will bind the decision to (`digest`). */
export interface CandidateCard {
  slot: string; slot_ref: string; as_of: string; candidate_ref: string; value: string | null; file: string; source: string;
  sentence: string; effective_from: string; model: { kind?: string; id?: string; version?: string }; verification: string;
  verifier: { name?: string; version?: string };
  checks: { status: string; uncertainty: string[]; candidates: unknown[]; gaps: string[]; completeness?: { complete?: boolean; reasons?: string[] } };
  documents: string[]; digest: string; can_decide: boolean;
}

export class FactConfirmationError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface FactConfirmationApi {
  card(slotRef: string, candidateRef: string): Promise<CandidateCard>;
  decide(slotRef: string, candidateRef: string, decision: "confirm" | "reject", digest: string): Promise<ConfirmationRecord>;
  records(slotRefs: string[]): Promise<ConfirmationRecord[]>;
}

const READ_LIMIT_MS = 15_000;

export function makeFactConfirmationApi(base: string, project = "main", doFetch: typeof fetch = (...a) => fetch(...a)): FactConfirmationApi {
  const root = base.replace(/\/$/, "");
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let r: Response;
    const ctl = body === undefined ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), READ_LIMIT_MS) : null;
    try {
      r = await doFetch(`${root}${path}`, body === undefined ? { signal: ctl!.signal } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch { throw ctl?.signal.aborted ? new FactConfirmationError(0, "timeout", "The app did not answer in time.") : new FactConfirmationError(0, "unreachable", "Can't reach the app."); }
    finally { if (timer) clearTimeout(timer); }
    if (!r.ok) {
      let code = "", said = `The app answered with error ${r.status}.`;
      try {
        const d = (await r.json())?.detail;
        if (d && typeof d === "object") { code = String(d.code ?? d.error ?? ""); if (typeof d.detail === "string" && d.detail) said = d.detail; }
      } catch { /* keep the generic words */ }
      if (r.status === 401 || r.status === 403) said = `You cannot confirm figures here. ${said}`;
      throw new FactConfirmationError(r.status, code, said);
    }
    try { return (await r.json()) as T; } catch { throw new FactConfirmationError(r.status, "unreadable", "The app's answer could not be read."); }
  }
  const q = (o: Record<string, string>) => new URLSearchParams({ project, ...o }).toString();
  return {
    card: (slotRef, candidateRef) => call<CandidateCard>(`/api/knowledge/fact-candidate?${q({ slot: slotRef, candidate: candidateRef })}`),
    async decide(slotRef, candidateRef, decision, digest) {
      return (await call<{ record: ConfirmationRecord }>("/api/knowledge/fact-candidate/decision", { project, slot: slotRef, candidate: candidateRef, decision, digest })).record;
    },
    async records(slotRefs) {
      if (slotRefs.length === 0) return [];
      const p = new URLSearchParams({ project });
      slotRefs.forEach((s) => p.append("slot", s));
      const d = await call<{ records?: ConfirmationRecord[] }>(`/api/knowledge/fact-confirmations?${p}`);
      return Array.isArray(d.records) ? d.records : [];
    },
  };
}
