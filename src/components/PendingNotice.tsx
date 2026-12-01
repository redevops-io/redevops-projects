import { cannotTell, type PendingSnapshot } from "../data/pending";

/** What a person is told when what waits for them is not known. Nothing for an answer (`ok`) and for a deployment that says nothing at all. */
export function PendingNotice({ pending, compact = false }: { pending: Pick<PendingSnapshot, "state" | "reason" | "asOf">; compact?: boolean }) {
  const w = cannotTell(pending);
  if (!w) return null;
  return (
    <div className={`banner warn pending-notice ${pending.state}`} role="status" data-pending-state={pending.state}>
      <strong>{w.headline}.</strong>{compact ? null : <> {w.detail}</>}
    </div>
  );
}
