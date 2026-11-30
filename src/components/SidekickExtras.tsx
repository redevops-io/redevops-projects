import { useState } from "react";
import type { Citation, ContextApi, FollowupContext, FollowupProposal, FollowupStep } from "../data/context";

// What a Sidekick reply may carry beyond its words, in the installed app: the passages it quoted from the person's own
// documents, and follow-up proposals. All of it is text from the app and is drawn as text.
const humanize = (n: string) => n.replace(/[_.]/g, " ");
const show = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function Citations({ citations, grounded, extractive }: { citations: Citation[]; grounded?: boolean; extractive?: boolean }) {
  if (citations.length === 0) return null;
  return (
    <div className="sk-cites">
      {extractive && <div className="sk-label">Quoted from your documents</div>}
      {grounded && <div className="sk-label">Worded by the model you authorized, from your documents</div>}
      <ol aria-label="Where this comes from">
        {citations.map((c) => (
          <li key={c.n}>
            <span>[{c.n}] {c.locator}</span>
            <details><summary>Show the passage</summary><blockquote>{c.passage}</blockquote></details>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ShapedBy({ context, openEntry }: { context: FollowupContext; openEntry?: (id: string) => void }) {
  const applied = context.applied ?? [];
  if (applied.length === 0 && !context.reason) return null;
  return (
    <div className="sk-shaped">
      {applied.length > 0 && (
        <ul aria-label="What shaped this">
          {applied.map((a) => (
            <li key={a.entry_id}>
              <a className="chiplink" href={`#/context/${encodeURIComponent(a.entry_id)}`}
                onClick={(e) => { if (openEntry) { e.preventDefault(); openEntry(a.entry_id); } }}>Shaped by: {a.effect || humanize(a.key)}</a>
            </li>
          ))}
        </ul>
      )}
      {context.reason && <p className="s">{context.reason}</p>}
    </div>
  );
}

type Outcome = "done" | "needs_ack" | "not_applied";

function Step({ n, step, api, busy, outcome, problem, onApply }: {
  n: number; step: FollowupStep; api: ContextApi | null; busy: boolean; outcome?: Outcome; problem?: string; onApply: (acknowledged: boolean) => void;
}) {
  const [ticked, setTicked] = useState(false);
  const done = step.status === "already_applied" || outcome === "done";
  return (
    <li className="sk-step">
      <div><strong>Step {n}.</strong> In {humanize(step.app)}, add to {humanize(step.collection)}:</div>
      <dl>{Object.entries(step.values).map(([k, v]) => <div key={k}><dt>{humanize(k)}</dt><dd>{show(v)}</dd></div>)}</dl>
      {done ? <span className="pill ok"><span className="dot" />Done</span>
        : step.status === "blocked" ? (
          <div className="sk-blocked"><span className="pill bad"><span className="dot" />Cannot be done</span>
            <ul>{step.problems.map((p, i) => <li key={i}>{p}</li>)}</ul></div>
        ) : (
          <>
            {step.needs_acknowledgement && (
              <div className="sk-ack"><p>{step.why}</p>
                <label className="grant"><input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} /> I have looked at this and want it</label></div>
            )}
            {api && <button className="btn sm pri" disabled={busy || (step.needs_acknowledgement && !ticked)} onClick={() => onApply(step.needs_acknowledgement && ticked)}>Apply this step</button>}
            {outcome === "needs_ack" && <p role="alert" className="ctx-err">This step needs you to tick that you have looked at it.</p>}
            {outcome === "not_applied" && <p role="alert" className="ctx-err">{problem || "This step was not applied."}</p>}
          </>
        )}
    </li>
  );
}

function Card({ first, api }: { first: FollowupProposal; api: ContextApi | null }) {
  const [p, setP] = useState<FollowupProposal | null>(first);
  const [outcomes, setOutcomes] = useState<Record<string, { o: Outcome; why?: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!p) return <div className="sk-card"><p role="status">{note ?? "There is nothing left to propose for this record."}</p></div>;

  async function apply(step: FollowupStep, acknowledged: boolean) {
    if (!api || !p) return;
    setBusy(step.step_id); setNote(null);
    try {
      // exactly this step: no other step is approved or acknowledged with it
      const r = await api.followupApply(p.proposal_id, p.digest, [step.step_id], acknowledged ? [step.step_id] : []);
      const got = r.results.find((x) => x.step_id === step.step_id)?.result;
      const o: { o: Outcome; why?: string } = got === "applied" || got === "already_applied" ? { o: "done" } : got === "needs_acknowledgement" ? { o: "needs_ack" } : { o: "not_applied" };
      setOutcomes((m) => ({ ...m, [step.step_id]: o }));
    } catch (e) {
      const err = e as { status?: number; code?: string; message?: string };
      if (err.status === 409 && (err.code === "stale" || !err.code)) {
        setNote("This changed since you looked. Showing the latest.");
        try {
          const fresh = await api.followupPropose(p.source.record_id);
          const next = fresh.proposals.find((x) => x.rule_id === p.rule_id && x.source.record_id === p.source.record_id) ?? fresh.proposals.find((x) => x.source.record_id === p.source.record_id) ?? null;
          setP(next); setOutcomes({});
        } catch (x) { setNote(`This changed since you looked, and the latest could not be loaded. ${(x as Error).message}`); }
      } else setOutcomes((m) => ({ ...m, [step.step_id]: { o: "not_applied", why: err.message } }));
    } finally { setBusy(null); }
  }

  return (
    <div className="sk-card">
      <div className="t">{p.rule_title}</div>
      <div className="s">From: {p.source.summary}</div>
      <div aria-live="polite">{note && <p className="ctx-note">{note}</p>}</div>
      {p.skipped ? <p>{p.skipped.why}</p> : (
        <ol>{p.steps.map((s, i) => (
          <Step key={s.step_id} n={i + 1} step={s} api={api} busy={busy !== null} outcome={outcomes[s.step_id]?.o} problem={outcomes[s.step_id]?.why} onApply={(a) => void apply(s, a)} />
        ))}</ol>
      )}
    </div>
  );
}

export function Followups({ proposals, api }: { proposals: FollowupProposal[]; api: ContextApi | null }) {
  if (proposals.length === 0) return null;
  return <div className="sk-cards">{proposals.map((p) => <Card key={p.proposal_id} first={p} api={api} />)}</div>;
}
