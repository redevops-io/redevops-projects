import { vi } from "vitest";
import type { ApprovalCard, ApprovalListing, DesktopApi } from "../data/desktop";
import type { PendingStatus } from "../data/pending";

// Fixture responses for GET /api/approvals in each state of the pending reader (agentic_os/projects/pending.py), and a fake installed app.
export const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  source: "writes", id: "mission_a1", ref: "writes/mission_a1", item_id: "approval:writes:mission_a1", title: "Install the application Field notes", application: "Applications",
  state: "pending", state_words: "Waiting for a decision", requested_by: "agent-1", requester_label: "Notes agent", waiting: true, blocked: "",
  decisions: ["approve", "reject"], digest: "d".repeat(64), attestation: "", technical: '{"schema": "aos.app-definition/v1"}',
  created_at: 1, expires_at: 2, changes: [{ label: "What approving does", value: "Installs this definition" }], outcome: [], tables: [], affected: [],
  native_note: "", requires_dismissal: false, dismissal_reason: "", ...over,
});
export const revoked = (over: Partial<ApprovalCard> = {}): ApprovalCard => card({
  id: "mission_r1", ref: "writes/mission_r1", item_id: "approval:writes:mission_r1", title: "Install the application Late app", decisions: ["reject"], requires_dismissal: true,
  blocked: "It cannot be approved: this agent's authority was revoked", dismissal_reason: "this agent was disconnected; you can only dismiss this", ...over,
});

export const status = (over: Partial<PendingStatus> = {}): PendingStatus => ({
  state: "ok", count: 0, authoritative: true, reason: "", as_of: null, notes: [], cannot_tell: "", dismissals: 0, ...over,
});
const AS_OF = 1_796_086_000;
export const answers = {
  ok: (waiting: ApprovalCard[] = [card()], recent: ApprovalCard[] = []): ApprovalListing => ({
    waiting, recent, problems: [], status: status({ count: waiting.length, dismissals: waiting.filter((c) => c.requires_dismissal).length }) }),
  unavailable: (): ApprovalListing => ({ waiting: [], recent: [], problems: ["the approvals could not be read"],
    status: status({ state: "unavailable", count: null, authoritative: false, reason: "the approvals could not be read", cannot_tell: "I cannot tell right now (the approvals could not be read)", dismissals: null }) }),
  stale: (kept: ApprovalCard[] = [card()]): ApprovalListing => ({ waiting: kept, recent: [], problems: ["the approvals could not be read"],
    status: status({ state: "stale", count: kept.length, authoritative: false, reason: "the approvals could not be read", as_of: AS_OF, dismissals: 0 }) }),
  forbidden: (): ApprovalListing => ({ waiting: [], recent: [], problems: ["approvals are shown only to the person at the app"],
    status: status({ state: "forbidden", count: null, authoritative: false, reason: "approvals are shown only to the person at the app", dismissals: null }) }),
  unsupported: (): ApprovalListing => ({ waiting: [], recent: [], problems: ["no pending reader for this deployment"],
    status: status({ state: "unsupported", count: null, authoritative: false, reason: "no pending reader for this deployment", dismissals: null }) }),
  /** an installed app that predates `status` */
  legacy: (waiting: ApprovalCard[] = [card()]): ApprovalListing => ({ waiting, recent: [], problems: [] }),
};
export const AS_OF_SECONDS = AS_OF;

export function fakeDesktop(over: Partial<DesktopApi> = {}): DesktopApi {
  const decided = new Map<string, ApprovalCard>();                 // a re-read of a decided card answers with the decided card, as the app does
  const done = (id: string) => (id === "mission_r1" ? revoked({ waiting: false, state: "rejected", state_words: "Rejected", decisions: [] })
    : card({ id, ref: `writes/${id}`, item_id: `approval:writes:${id}`, waiting: false, state: "executed_verified", state_words: "Done and verified", decisions: [] }));
  return {
    features: async () => ({ approvals: true, agents: true, applications: true }),
    approvals: async () => answers.ok(),
    approval: async (_s: string, id: string) => decided.get(id) ?? (id === "mission_r1" ? revoked() : card({ id, ref: `writes/${id}`, item_id: `approval:writes:${id}` })),
    decide: vi.fn(async (_s: string, id: string) => { decided.set(id, done(id)); return done(id); }),
    agents: async () => ({ agents: [], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }),
    connect: vi.fn(), revoke: vi.fn(), agentSources: vi.fn(async () => []), setAgentSources: vi.fn(async () => {}),
    applications: async () => [], application: vi.fn() as never, addRecord: vi.fn() as never, exportApp: vi.fn() as never,
    reviewImport: vi.fn() as never, importApp: vi.fn() as never,
    ...over,
  };
}
