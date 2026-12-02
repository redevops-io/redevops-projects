import { cannotTell, type PendingSnapshot } from "../data/pending";

/** What a person is told when what waits for them is not known, with a way to ask again (the app also keeps asking by itself). Nothing for
 *  an answer (`ok`) and for a deployment that says nothing at all. */
export function PendingNotice({ pending, compact = false, onRetry }: { pending: Pick<PendingSnapshot, "state" | "reason" | "asOf"> & { said?: string }; compact?: boolean; onRetry?: () => void }) {
  const w = cannotTell(pending);
  if (!w) return null;
  return (
    <div className={`banner warn pending-notice ${pending.state}`} role="status" data-pending-state={pending.state}>
      <strong>{w.headline}.</strong>{compact ? null : <> {w.detail}</>}
      {/* the app's own sentence, as written: it says why, and names the file where a record is at fault */}
      {!compact && pending.said ? <p className="said" data-testid="pending-said">{pending.said}</p> : null}
      {onRetry && <> <button className="btn sm" onClick={onRetry}>Try again</button></>}
    </div>
  );
}
