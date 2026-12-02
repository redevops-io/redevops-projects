import { useCallback, useEffect, useRef, useState } from "react";
import type { ApprovalCard, DesktopApi } from "../data/desktop";
import { cannotTell } from "../data/pending";
import { describeFailure } from "../data/failures";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { PendingNotice } from "../components/PendingNotice";
import { CouldNotLoad } from "../components/CouldNotLoad";
import { Pill } from "../components/Pill";

// What agents on this computer have asked to change, and the person's decision. The card, its words, what may be done and
// every refusal come from the app's one approval service; this screen shows them and sends the person's choice together
// with the digest of exactly what was shown. What waits comes from the one store every screen reads (data/pending.ts): the list has
// no copy, count or timer of its own, and an open detail is read again when what waits changes.
const POLL_MS = 3000;
const when = (s: number | null) => (s ? new Date(s * 1000).toLocaleString() : "");
const who = (c: ApprovalCard) => c.requester_label || c.requested_by;

/** How a decision that did not come back as a card is reported. `refused`: the app's own sentence, as written. `not_done`: the request itself
 *  was turned away. `unconfirmed`: nobody can say whether it was made (an internal error, no answer, an unreadable one). */
type Outcome = { kind: "refused" | "not_done"; words: string } | { kind: "unconfirmed"; words: string };
function outcomeOf(e: unknown): Outcome {
  const err = e as { status?: number; refusal?: boolean; message?: string };
  if (err.refusal) return { kind: "refused", words: err.message ?? "" };
  if (typeof err.status === "number" && err.status >= 400 && err.status < 500) return { kind: "not_done", words: err.message ?? "" };
  return { kind: "unconfirmed", words: describeFailure(e).cause };
}

function parseItem(item: string | null): { source: string; id: string } | null {
  const m = /^([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)$/.exec(item ?? "");
  return m ? { source: m[1], id: m[2] } : null;
}

export function Approvals({ desktop, item, open }: { desktop: DesktopApi; item: string | null; open: (item: string | null) => void }) {
  const { pending, store } = usePending();
  const picked = parseItem(item);
  useEffect(() => { void store?.refresh(); }, [store]);          // arriving here reads at once

  if (picked) return <Review key={`${picked.source}:${picked.id}`} desktop={desktop} source={picked.source} id={picked.id} back={() => { open(null); void store?.refresh(); }} />;

  const stale = pending.state === "stale";
  const answered = pending.state === "ok";
  const nothing = answered && pending.count === 0;
  const toDecide = pending.cards.filter((c) => !c.requires_dismissal), toDismiss = pending.cards.filter((c) => c.requires_dismissal);
  const row = (c: ApprovalCard) => (
    <div className="row wrap" key={c.ref}>
      <div className="grow">
        <div className="t"><span className="req">requested as </span><span className="agent-title">{c.title}</span></div>
        <div className="s">
          {c.application} · asked by {who(c)} · {c.waiting && stale ? "as last read; I cannot confirm it still waits" : c.waiting && c.requires_dismissal ? c.dismissal_reason || "it can only be dismissed" : c.waiting ? `waits until ${when(c.expires_at)}` : c.state_words}
        </div>
      </div>
      {c.waiting && answered && c.requires_dismissal && <Pill tone="bad">Needs dismissal</Pill>}
      {c.waiting && stale && <Pill tone="warn">Out of date</Pill>}
      <button className="btn sm" onClick={() => open(`${c.source}:${c.id}`)} aria-label={`${c.waiting ? "Review" : "Open"}: ${c.title}`}>{c.waiting ? "Review" : "Open"}</button>
    </div>
  );
  return (
    <section className="content">
      <div><div className="eyebrow">Nothing changes until you decide it here</div><h1 className="h">Approvals</h1></div>
      {!pending.loaded && <div className="placeholder" role="status">Loading…</div>}
      {pending.loaded && (
        <>
          <PendingNotice pending={pending} onRetry={() => void store?.refresh()} />
          {answered && toDismiss.length > 0 && (
            <p className="s" role="status" data-testid="approvals-count">
              <strong>{pending.toDecide} to decide</strong> · <strong>{pending.toDismiss} need{pending.toDismiss === 1 ? "s" : ""} dismissal</strong>
            </p>
          )}
          {/* an answer that leaves something out says what; a state that is not an answer has already said why above */}
          {answered && pending.problems.map((p) => <p key={p} role="alert">{p}</p>)}
          {stale && <p className="s" role="status" data-testid="approvals-out-of-date"><strong>This list is out of date.</strong> Nothing in it can be approved or rejected until the app can say again what waits.</p>}
          <div className="card"><div className="hd"><h2 className="eyebrow">{stale ? "Waiting for you (out of date, last known)" : "Waiting for you"}</h2></div><div className="bd">
            {toDecide.length > 0 ? toDecide.map(row)
              : nothing ? <div className="placeholder">Nothing is waiting. Connected agents' proposals appear here.</div>
              : answered ? <div className="placeholder">No approval is waiting for a decision.</div>
              : stale ? <div className="placeholder">No approval was waiting for a decision when I last could read it.</div>
              : <div className="placeholder">{cannotTell(pending)?.headline ?? "I cannot tell what is waiting"}. Nothing is shown as waiting, and nothing is shown as clear.</div>}
          </div></div>
          {toDismiss.length > 0 && (
            <div className="card"><div className="hd"><h2 className="eyebrow">{stale ? "Needs dismissal (out of date, last known)" : "Needs dismissal"}</h2></div><div className="bd">
              {answered && <p className="s">None of these can be approved any more. Rejecting one dismisses it.</p>}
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

function Facts({ rows, label }: { rows: { label: string; value: string }[]; label: string }) {
  return (
    <table className="facts stack" aria-label={label}><tbody>
      {rows.map((r, i) => <tr key={`${r.label}-${i}`}><th scope="row">{r.label}</th><td>{r.value}</td></tr>)}
    </tbody></table>
  );
}

function Review({ desktop, source, id, back }: { desktop: DesktopApi; source: string; id: string; back: () => void }) {
  const { pending, store } = usePending();
  const read = useCallback(() => desktop.approval(source, id), [desktop, source, id]);
  const reread = useLiveRead<ApprovalCard>(read, pending);
  const card = reread.data;
  const retry = () => { void reread.reload(); void store?.refresh(); };
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // What may be done is offered only while the app vouches for its list: a card read from a record it cannot trust offers nothing.
  const vouched = pending.loaded && pending.state === "ok";
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  // A decision names the digest of what was shown. If the card read again names a different one, the person is told, and a tick given for
  // the earlier content does not carry over to the new one.
  const shown = useRef<string | null>(null);
  const [changed, setChanged] = useState(false);
  const digest = card?.waiting ? card.digest : null;
  useEffect(() => {
    if (!digest) return;
    if (shown.current !== null && shown.current !== digest) { setChanged(true); setAttested(false); }
    shown.current = digest;
  }, [digest]);

  useEffect(() => {                                       // an approved long action runs as a job: follow it to its end
    if (!card?.running) return;
    const t = setTimeout(() => void reread.reload(), POLL_MS);
    return () => clearTimeout(t);
  }, [card, reread.reload]);

  async function decide(decision: string) {
    if (!card) return;
    setBusy(true); setOutcome(null); setChanged(false);
    try {
      const done = await desktop.decide(source, id, decision, card.digest, attested);
      reread.set(done);
      await store?.decided(card.ref, done);               // the badges, the lists, Today, Attention and Summary follow at once
    } catch (e) {
      setOutcome(outcomeOf(e));
      await reread.reload();
      void store?.refresh();
    } finally { setBusy(false); }
  }
  // a card nobody can approve any more is offered as a rejection and as nothing else, whatever it lists
  const decisions = !card || !vouched ? [] : card.requires_dismissal ? card.decisions.filter((d) => d === "reject") : card.decisions;
  const unsure = !!card && card.waiting && !vouched;

  const label: Record<string, string> = { approve: "Approve", reject: "Reject", execute: "Execute" };
  return (
    <section className="content">
      <p><button className="btn sm" onClick={back}>All approvals</button></p>
      {outcome && <div className="card" role="alert" data-testid="decision-outcome" data-outcome={outcome.kind}><div className="bd">
        {outcome.kind === "unconfirmed"
          ? <><p><strong>The decision was not confirmed.</strong> I cannot tell whether it was made. {outcome.words}</p>
              <p className="s">What is shown here is being read again from the app. Check it before you decide again.</p></>
          : <><p><strong>Not done.</strong></p><p data-testid="decision-words">{outcome.words}</p></>}
      </div></div>}
      <PendingNotice pending={pending} onRetry={retry} />
      {reread.failed && !cannotTell(pending) && card && <div className="banner warn" role="status">I could not read this again just now, so what is below may be out of date. <button className="btn sm" onClick={retry}>Try again</button></div>}
      {changed && <div className="banner warn" role="alert">What is proposed here changed while it was open. Review it again before you decide.</div>}
      {pending.state === "forbidden" ? null : !card ? (reread.failed && (reread.error as { status?: number } | null)?.status === 404 && pending.state === "ok"
        ? <div className="card" role="alert"><div className="bd">
            <div className="t">There is no approval with this address.</div>
            <div className="s">The link may be old, or the record has been removed since it was decided. Nothing was changed by opening it. What waits now is listed under All approvals.</div>
            <div className="actions"><button className="btn sm" onClick={back}>All approvals</button><button className="btn sm" onClick={retry}>Try again</button></div>
          </div></div>
        : reread.failed
        ? <CouldNotLoad what="this approval" meaning="so I cannot tell what it asks or whether it still waits" error={reread.error} onRetry={retry} />
        : <div className="placeholder" role="status">Loading…</div>) : (
        <>
          <div><div className="eyebrow">{card.application} · asked by {who(card)}</div><div className="eyebrow req">requested as (the agent's own words)</div><h1 className="h agent-title">{card.title}</h1></div>
          <p role="status"><strong>{unsure ? (pending.loaded ? "Not confirmed" : "Checking what may be done…") : card.waiting && card.requires_dismissal ? "Needs dismissal" : card.state_words}</strong></p>
          {unsure && pending.loaded && <p role="note" data-testid="detail-unconfirmed">This is what I last read. I cannot confirm that it still waits, so it cannot be approved or rejected now.</p>}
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
          {!unsure && card.waiting && card.requires_dismissal && <p role="note"><strong>Needs dismissal.</strong> {card.dismissal_reason || "It cannot be approved."} Rejecting it dismisses it.</p>}
          {!unsure && card.blocked && !(card.waiting && card.requires_dismissal) && <p role="note">{card.blocked}</p>}
          {card.waiting && card.attestation && decisions.some((d) => d !== "reject") && (
            <label><input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} /> {card.attestation}</label>
          )}
          {decisions.length > 0 && (
            <div className="actions">
              {decisions.map((d) => (
                <button key={d} className={`btn${d === "reject" ? "" : " pri"}`} disabled={busy || (d !== "reject" && !!card.attestation && !attested)} onClick={() => void decide(d)}>{label[d] ?? d}</button>
              ))}
              {busy && <span role="status">Working…</span>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
