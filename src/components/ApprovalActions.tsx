import { useState } from "react";
import type { ApprovalCard, DesktopApi } from "../data/desktop";
import { usePending } from "../hooks/usePending";

// The decision on one approval card: what the app offers, the confirmation it asks for, and the person's choice sent together with
// the digest of exactly what was shown. Approvals and Today use this one component, so a decision means the same thing in both.
// A card nobody can approve any more (its agent was disconnected) is offered as a dismissal, and as nothing else.

export const decisionsOf = (card: ApprovalCard): string[] => (card.requires_dismissal ? card.decisions.filter((d) => d === "reject") : card.decisions);

export function Facts({ rows, label }: { rows: { label: string; value: string }[]; label: string }) {
  return (
    <table className="facts" aria-label={label}><tbody>
      {rows.map((r, i) => <tr key={`${r.label}-${i}`}><th scope="row">{r.label}</th><td>{r.value}</td></tr>)}
    </tbody></table>
  );
}

/** "Needs dismissal" and why, in the app's own words; nothing for a card that can be decided. */
export function DismissalNote({ card }: { card: Pick<ApprovalCard, "requires_dismissal" | "dismissal_reason"> }) {
  if (!card.requires_dismissal) return null;
  return <p role="note" className="dismissal"><strong>Needs dismissal.</strong> {card.dismissal_reason || "It cannot be approved; you can only dismiss it."}</p>;
}

export function ApprovalActions({ desktop, card, onCard }: { desktop: DesktopApi; card: ApprovalCard; onCard: (c: ApprovalCard) => void }) {
  const { store } = usePending();
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const dismissOnly = !!card.requires_dismissal;
  const label = (d: string) => (d === "reject" && dismissOnly ? "Dismiss" : ({ approve: "Approve", reject: "Reject", execute: "Execute" } as Record<string, string>)[d] ?? d);
  const decisions = decisionsOf(card);

  async function decide(decision: string) {
    setBusy(true); setMessage(null);
    try {
      const done = await desktop.decide(card.source, card.id, decision, card.digest, attested);
      onCard(done);
      await store?.decided(card.ref, done);                 // the badge, the lists, Today and Attention follow at once, not at the next poll
    } catch (e) {
      setMessage(`Not done: ${(e as Error).message}`);
      try { onCard(await desktop.approval(card.source, card.id)); } catch { /* the message says what happened */ }
      void store?.refresh();
    } finally { setBusy(false); }
  }

  return (
    <>
      <DismissalNote card={card} />
      {card.blocked && !dismissOnly && <p role="note">{card.blocked}</p>}
      {message && <div className="card" role="alert"><div className="bd"><p>{message}</p></div></div>}
      {card.waiting && card.attestation && decisions.some((d) => d !== "reject") && (
        <label><input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} /> {card.attestation}</label>
      )}
      {decisions.length > 0 && (
        <div className="actions">
          {decisions.map((d) => (
            <button key={d} className={`btn${d === "reject" ? "" : " pri"}`} disabled={busy || (d !== "reject" && !!card.attestation && !attested)} onClick={() => void decide(d)}>{label(d)}</button>
          ))}
          {busy && <span role="status">Working…</span>}
        </div>
      )}
    </>
  );
}
