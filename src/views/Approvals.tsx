import { useCallback, useEffect, useState } from "react";
import type { ApprovalCard, DesktopApi } from "../data/desktop";
import { cannotTell } from "../data/pending";
import { usePending } from "../hooks/usePending";
import { ApprovalActions, Facts } from "../components/ApprovalActions";
import { PendingNotice } from "../components/PendingNotice";
import { Pill } from "../components/Pill";

// What agents on this computer have asked to change, and the person's decision. The card, its words, what may be done and
// every refusal come from the app's one approval service; this screen shows them and sends the person's choice together
// with the digest of exactly what was shown. What waits comes from the one store every screen reads (data/pending.ts): this
// screen has no list, no count and no timer of its own.
const POLL_MS = 3000;
const when = (s: number | null) => (s ? new Date(s * 1000).toLocaleString() : "");
const who = (c: ApprovalCard) => c.requester_label || c.requested_by;

function parseItem(item: string | null): { source: string; id: string } | null {
  const m = /^([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)$/.exec(item ?? "");
  return m ? { source: m[1], id: m[2] } : null;
}

export function Approvals({ desktop, item, open }: { desktop: DesktopApi; item: string | null; open: (item: string | null) => void }) {
  const { pending, store } = usePending();
  const picked = parseItem(item);
  useEffect(() => { void store?.refresh(); }, [store]);          // arriving here reads at once: the Recent list is only read on screen

  if (picked) return <Review desktop={desktop} source={picked.source} id={picked.id} back={() => { open(null); void store?.refresh(); }} />;

  const stale = pending.state === "stale";
  const answered = pending.state === "ok";
  const toDecide = pending.cards.filter((c) => !c.requires_dismissal), toDismiss = pending.cards.filter((c) => c.requires_dismissal);
  const row = (c: ApprovalCard) => (
    <div className="row wrap" key={c.ref}>
      <div className="grow">
        <div className="t">{c.title}</div>
        <div className="s">
          {c.application} · asked by {who(c)} · {c.requires_dismissal ? c.dismissal_reason || "it can only be dismissed" : c.waiting ? `waits until ${when(c.expires_at)}` : c.state_words}
        </div>
      </div>
      {c.requires_dismissal && c.waiting && <Pill tone="bad">Needs dismissal</Pill>}
      {stale && c.waiting && <Pill tone="mut">Last known</Pill>}
      <button className="btn sm" onClick={() => open(`${c.source}:${c.id}`)} aria-label={`${c.waiting ? "Review" : "Open"}: ${c.title}`}>{c.waiting ? "Review" : "Open"}</button>
    </div>
  );
  const nothing = answered && pending.count === 0;
  return (
    <section className="content">
      <div><div className="eyebrow">Nothing changes until you decide it here</div><h1 className="h">Approvals</h1></div>
      {!pending.loaded && <div className="placeholder" role="status">Loading…</div>}
      {pending.loaded && (
        <>
          <PendingNotice pending={pending} />
          {answered && !nothing && (
            <p className="s" role="status" data-testid="approvals-count">
              <strong>{pending.toDecide} to decide</strong>{pending.toDismiss ? <> · <strong>{pending.toDismiss} need{pending.toDismiss === 1 ? "s" : ""} dismissal</strong></> : null}
            </p>
          )}
          {answered && pending.problems.map((p) => <p key={p} role="alert">{p}</p>)}      {/* an answer that leaves something out says what; a state that is not an answer has said why above */}
          <div className="card"><div className="hd"><h2 className="eyebrow">{stale ? "Waiting for you (last known)" : "Waiting for you"}</h2></div><div className="bd">
            {toDecide.length > 0 ? toDecide.map(row)
              : nothing ? <div className="placeholder">Nothing is waiting. Connected agents' proposals appear here.</div>
              : answered ? <div className="placeholder">Nothing is waiting for a decision.</div>
              : stale ? <div className="placeholder">Nothing was waiting for a decision when I last could read it.</div>
              : <div className="placeholder">{cannotTell(pending)?.headline ?? "I cannot tell what is waiting"}. Nothing is shown as waiting, and nothing is shown as clear.</div>}
          </div></div>
          {toDismiss.length > 0 && (
            <div className="card"><div className="hd"><h2 className="eyebrow">{stale ? "Needs dismissal (last known)" : "Needs dismissal"}</h2></div><div className="bd">
              <p className="s">Their agent was disconnected, so none of these can be approved. Dismissing clears them.</p>
              {toDismiss.map(row)}
            </div></div>
          )}
          {answered && (
            <div className="card"><div className="hd"><h2 className="eyebrow">Recent</h2></div><div className="bd">
              {pending.recent.length === 0 ? <div className="placeholder">No decisions yet.</div> : pending.recent.map(row)}
            </div></div>
          )}
        </>
      )}
    </section>
  );
}

function Review({ desktop, source, id, back }: { desktop: DesktopApi; source: string; id: string; back: () => void }) {
  const [card, setCard] = useState<ApprovalCard | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setCard(await desktop.approval(source, id)); } catch (e) { setMessage((e as Error).message); }
  }, [desktop, source, id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {                                       // an approved long action runs as a job: follow it to its end
    if (!card?.running) return;
    const t = setTimeout(() => void load(), POLL_MS);
    return () => clearTimeout(t);
  }, [card, load]);

  return (
    <section className="content">
      <p><button className="btn sm" onClick={back}>All approvals</button></p>
      {message && <div className="card" role="alert"><div className="bd"><p>{message}</p></div></div>}
      {!card ? <div className="placeholder" role="status">Loading…</div> : (
        <>
          <div><div className="eyebrow">{card.application} · asked by {who(card)}</div><h1 className="h">{card.title}</h1></div>
          <p role="status"><strong>{card.requires_dismissal && card.waiting ? "Needs dismissal" : card.state_words}</strong></p>
          <div className="card"><div className="bd">
            <Facts rows={card.changes} label="What is proposed" />
            {card.tables.map((t) => (
              <table className="facts" key={t.title} aria-label={t.title}>
                <thead><tr>{t.columns.map((c) => <th scope="col" key={c}>{c}</th>)}</tr></thead>
                <tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
              </table>
            ))}
            {card.technical && <details><summary>Full technical definition (exactly what is approved)</summary><pre className="technical" tabIndex={0}>{card.technical}</pre></details>}
          </div></div>
          {card.outcome.length > 0 && <div className="card"><div className="hd"><h2 className="eyebrow">What happened</h2></div><div className="bd"><Facts rows={card.outcome} label="What happened" /></div></div>}
          <ApprovalActions desktop={desktop} card={card} onCard={setCard} />
        </>
      )}
    </section>
  );
}
