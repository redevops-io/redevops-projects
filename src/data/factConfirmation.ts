// The installed app's routes for a person to confirm or reject a model-proposed contract figure. They need the person's own session (the
// local gate's shim adds it to same-origin /api/ requests); the server authorizes, issues the confirmation and re-verifies it, and refuses
// everyone else, whatever this screen shows. Offered only when /api/desktop answers `fact_confirmation: true`.
//
// The shapes are agentic-os's (#1070, merged at aef6d509, agentic_os/projects/facts_api.py; golden copies in src/test/reply_shapes/): this module is
// the only place that knows them; the screens use FactConfirmationApi alone.
//   GET  /api/knowledge/fact-candidate?project=&slot=&candidate=&fact_ref=&resolution_version=&as_of=
//        the card of the answer named by fact_ref + resolution_version (the figure's, from the verdict), resolved at the answer's as-of
//        date (without it the server resolves for today, and a dated answer's version never matches), with can_decide;
//        409 "stale" when that answer is no longer the current one, 422 when no answer is named
//   POST /api/knowledge/fact-candidate/decision                        {project, slot, candidate, decision, digest, fact_ref, resolution_version, as_of}
//        409 "stale" (another version, ref or digest), 409 "already_decided"
//   GET  /api/knowledge/fact-confirmations?project=&slot=...&as_of=    records: state active | rejected | invalidated (with a reason), each
//        with the fact_ref + resolution_version current at as_of and the version it was decided at (decided_at_resolution_version)
//   POST /api/knowledge/answer-export                                  {project, question}: NOT called by this app yet. Its reply carries
//        server-built figure sentences (`facts`); an Export control must draw the answer from `resolution` and `verdict` through the same view
//        model as Sidekick's answer (buildViews), never from those sentences. Until it does, the client has no call for it.
import type { ConfirmationRecord } from "./contractFacts";

/** What the person is shown before deciding: exactly what the server will bind the decision to (`digest`). */
export interface CandidateCard {
  slot: string; slot_ref: string; as_of: string; candidate_ref: string; value: string | null; file: string; source: string;
  sentence: string; effective_from: string; model: { kind?: string; id?: string; version?: string }; verification: string;
  verifier: { name?: string; version?: string };
  checks: { status: string; uncertainty: string[]; candidates: unknown[]; gaps: string[]; completeness?: { complete?: boolean; reasons?: string[] } };
  documents: string[]; digest: string; can_decide: boolean;
  /** the decision this card belongs to: a decision on it is bound to its fact ref and resolution version */
  fact_ref?: string; resolution_version?: string; snapshot_id?: string; schema?: string;
  /** what the server bound the decision to (binding v3 inputs); shown nowhere, carried for audit */
  binding?: string; relation?: unknown; item?: unknown; slot_wire?: unknown;
}

/** An answer kept as a record (`agentic-os.answer-export/v1`, POST /api/knowledge/answer-export): the same envelope and verdict as Sidekick's
 *  answer. `facts` are the server's own sentences and `contract_facts` its legacy projection: neither is ever drawn; a figure of an export is
 *  drawn only from `resolution` + `verdict` through buildViews. Not requested by this app yet (no Export control). */
export interface AnswerExport {
  schema: string; question: string; citations: unknown[];
  /** server-built sentences about the figures: never drawn */ facts: unknown[];
  /** the legacy projection: never drawn */ contract_facts?: unknown;
  /** `aos.resolution-response/v1` */ resolution?: unknown;
  /** the server's present() verdict for `resolution` */ verdict?: unknown;
}

export class FactConfirmationError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface FactConfirmationApi {
  /** the card for one candidate of a figure, of the answer named by the figure's fact ref and resolution version */
  card(factRef: string, candidateRef: string, resolutionVersion: string, asOf: string): Promise<CandidateCard>;
  /** a decision about that card, bound to its digest, fact ref, resolution version and as-of date; stale or already decided: 409 */
  decide(factRef: string, candidateRef: string, decision: "confirm" | "reject", digest: string, resolutionVersion: string, asOf: string): Promise<ConfirmationRecord>;
  /** the records of these figures, each stamped with the decision current at the answer's as-of date */
  records(slotRefs: string[], asOf: string): Promise<ConfirmationRecord[]>;
}

const READ_LIMIT_MS = 15_000;
/** a decision that never answers must end too; the server's record (read back) says whether it was taken */
const DECIDE_LIMIT_MS = 30_000;

export function makeFactConfirmationApi(base: string, project = "main", doFetch: typeof fetch = (...a) => fetch(...a)): FactConfirmationApi {
  const root = base.replace(/\/$/, "");
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let r: Response;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), body === undefined ? READ_LIMIT_MS : DECIDE_LIMIT_MS);
    try {
      r = await doFetch(`${root}${path}`, body === undefined ? { signal: ctl.signal } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    } catch {
      throw ctl.signal.aborted ? new FactConfirmationError(0, "timeout", body === undefined ? "The app did not answer in time."
        : "The app did not answer in time. Whether your decision was recorded is shown when the figure is read again.") : new FactConfirmationError(0, "unreachable", "Can't reach the app.");
    }
    finally { clearTimeout(timer); }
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
    // the card is read by slot (the fact ref) and candidate, for the answer the figure belongs to; the screen still checks the card's own
    // fact ref and resolution version against the figure's
    card: (factRef, candidateRef, resolutionVersion, asOf) => call<CandidateCard>(`/api/knowledge/fact-candidate?${q({ slot: factRef, candidate: candidateRef,
      fact_ref: factRef, resolution_version: resolutionVersion, ...(asOf ? { as_of: asOf } : {}) })}`),
    async decide(factRef, candidateRef, decision, digest, resolutionVersion, asOf) {
      return (await call<{ record: ConfirmationRecord }>("/api/knowledge/fact-candidate/decision",
        { project, slot: factRef, candidate: candidateRef, decision, digest, fact_ref: factRef, resolution_version: resolutionVersion, as_of: asOf })).record;
    },
    async records(slotRefs, asOf) {
      if (slotRefs.length === 0) return [];
      const p = new URLSearchParams({ project });
      slotRefs.forEach((s) => p.append("slot", s));
      if (asOf) p.append("as_of", asOf);
      const d = await call<{ records?: ConfirmationRecord[] }>(`/api/knowledge/fact-confirmations?${p}`);
      return Array.isArray(d.records) ? d.records : [];
    },
  };
}
