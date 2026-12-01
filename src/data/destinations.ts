// Where a "needs you" item takes the person. One answer for every screen that lists such items (Attention, Summary), so the same item
// cannot lead to different places. An approval opens Approvals on that item, which is where it is reviewed and decided.
import type { Section } from "../nav";
import type { ApprovalCard } from "./desktop";
import { approvalItemOf } from "./pending";
import type { AttentionItem } from "./types";

export type Go = (s: Section, item?: string) => void;
export interface Destination { section: Section; item?: string }

/** `elsewhere`: where an approval leads on a deployment that has no Approvals screen. */
export function destinationOfItem(it: AttentionItem, cards: readonly ApprovalCard[], approvals: boolean, elsewhere: Section): Destination | null {
  if (it.kind === "reconnect") return { section: "apps" };
  if (it.kind === "discovery_review") return { section: "discovery" };
  if (it.kind === "approval") {
    if (!approvals) return { section: elsewhere };
    return { section: "approvals", item: approvalItemOf([it.id, ...(it.source_refs ?? [])], cards) ?? undefined };
  }
  if (it.kind === "unavailable") return approvals ? { section: "approvals" } : null;
  return null; // clarification / unmatched_identity — no-op for now
}

export const openAt = (go: Go, d: Destination) => (d.item ? go(d.section, d.item) : go(d.section));
