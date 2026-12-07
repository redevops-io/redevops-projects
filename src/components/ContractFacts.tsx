import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { BADGE, REASON_WORDS, UNCERTAINTY_WORDS, UNREADABLE_BADGE, fileOf, reasonWords, dateWords, personWords, recordWords, recordsFor, withRecords,
  type Candidate, type ConfirmationRecord, type FactView } from "../data/contractFacts";
import type { CandidateCard, FactConfirmationApi } from "../data/factConfirmation";

// The contract facts of a document answer: each figure with its status, in words and a glyph (never colour alone). A figure's current
// value has ONE place, "Current value", and only a figure the adapter let through every fail-closed check fills it; a candidate, a
// superseded figure or a model's proposal is drawn below it, labelled, and never there. A figure that cannot be read, or whose drawing
// fails, becomes a "could not be read" card; it never takes the answer (or the app) down with it.

export function StatusBadge({ fact }: { fact: Pick<FactView, "status" | "badge"> & { unreadable?: boolean } }) {
  return (
    <span className={`fact-badge fact-${fact.unreadable ? "unreadable" : fact.status}`} data-status={fact.unreadable ? "unreadable" : fact.status}>
      <span className="fact-glyph" aria-hidden="true">{fact.badge.glyph}</span>
      <span>{fact.badge.words}</span>
    </span>
  );
}

function UnreadableCard({ label, why }: { label: string; why: string }) {
  return (
    <section className="fact fact-incomplete" aria-label={`${label || "A contract figure"}: ${UNREADABLE_BADGE.words}`} data-testid="fact">
      <div className="fact-hd"><b>{label || "A contract figure"}</b> <StatusBadge fact={{ status: "incomplete", badge: UNREADABLE_BADGE, unreadable: true }} /></div>
      <dl className="fact-now"><div><dt>Current value</dt><dd data-testid="current-value"><span className="mut">No current value is given</span></dd></div></dl>
      <p className="fact-meaning">This figure could not be read, so no value is given{why ? `: ${why}` : ""}.</p>
    </section>
  );
}

/** One figure's drawing failed: that figure says so, the rest of the answer stays. */
class FactBoundary extends Component<{ label: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("contract figure could not be drawn:", error instanceof Error ? error.message : String(error)); }
  render() { return this.state.failed ? <UnreadableCard label={this.props.label} why="its record could not be drawn" /> : this.props.children; }
}

const STATUS_WORDS: Record<string, string> = Object.fromEntries(Object.entries(BADGE).map(([k, v]) => [k, v.words.toLowerCase()]));

function Reasons({ fact }: { fact: FactView }) {
  const a = fact.analysis;
  const said = fact.meaning.toLowerCase();
  const why = [...new Set([...fact.withheldBecause, ...fact.reasons.map(reasonWords)])].filter((w) => !said.includes(w.toLowerCase()));   // said once
  if (!a && why.length === 0) return null;
  return (
    <div className="fact-reasons">
      {why.length > 0 && <ul aria-label="Why no value is given">{why.map((w) => <li key={w}>{w}</li>)}</ul>}
      {a && !a.complete && (
        <div data-testid="fact-analysis">
          <p className="s">The reading of this contract is not complete, so no value is given:</p>
          <ul aria-label="What was not read completely">
            {a.reasons.map((r) => <li key={`f-${r}`}>{REASON_WORDS[r] ?? r}</li>)}
            {a.documents.filter((d) => !d.complete).map((d, i) => (
              <li key={`d-${i}`}>
                <b>{d.file || "a document"}</b>: {d.reasons.map((r) => REASON_WORDS[r] ?? r).join("; ") || "not reported complete"}
                {d.unresolved > 0 && ` (${d.unresolved} sentence${d.unresolved === 1 ? "" : "s"} not resolved)`}
                {d.pending > 0 && ` (${d.pending} waiting for a person to confirm)`}
                {d.detail && ` ${d.detail}`}
              </li>
            ))}
          </ul>
          {a.pending > 0 && <p className="s" data-testid="confirmation-queue">{a.pending} model proposal{a.pending === 1 ? "" : "s"} wait{a.pending === 1 ? "s" : ""} for a person to confirm.</p>}
        </div>
      )}
    </div>
  );
}

function Review({ fact, cand, api, onDone }: { fact: FactView; cand: Candidate; api: FactConfirmationApi; onDone: (r: ConfirmationRecord) => void }) {
  const [card, setCard] = useState<CandidateCard | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);            // the card on screen is not the current one: nothing may be decided on it
  async function load(keep = false) {
    if (!keep) setProblem(null);
    try { setCard(await api.card(fact.slotRef, cand.ref, fact.resolutionVersion)); setBlocked(false); }
    catch (e) { setBlocked(true); setProblem(`${keep ? "This changed since you looked at it, and the latest could not be loaded. " : ""}${(e as Error).message}`); }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function decide(d: "confirm" | "reject") {
    if (!card || blocked) return;
    setBusy(true); setProblem(null);
    try { onDone(await api.decide(fact.slotRef, cand.ref, d, card.digest, fact.resolutionVersion)); }
    catch (e) {
      const err = e as { status?: number; code?: string; message: string };
      if (err.status === 409 && err.code === "stale") { setBlocked(true); setProblem("This changed since you looked at it. The latest is shown; look again before deciding."); await load(true); }
      else setProblem(err.message);
    } finally { setBusy(false); }
  }
  if (!card) return <div className="fact-review" role="status">{problem ? <p role="alert" className="ctx-err">{problem}</p> : "Loading the evidence…"}</div>;
  const checks = card.checks ?? { status: "", uncertainty: [], candidates: [], gaps: [] };
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return (
    <div className="fact-review" role="group" aria-label={`Evidence for the model's proposal for ${String(card.slot ?? "")}`}>
      <p className="s">Look at the evidence before deciding. Confirming makes this proposal count as a change of {String(card.slot ?? "")}; the date, condition and conflict checks still apply.</p>
      <dl>
        <div><dt>Sentence</dt><dd><blockquote data-testid="review-sentence">{String(card.sentence ?? "")}</blockquote></dd></div>
        <div><dt>Document</dt><dd>{String(card.file ?? "")}{card.source ? ` (in ${String(card.source)})` : ""}</dd></div>
        <div><dt>Figure</dt><dd>{String(card.slot ?? "")}</dd></div>
        <div><dt>Proposed value</dt><dd>{card.value ?? "none"}{card.effective_from ? `, from ${card.effective_from}` : ""}</dd></div>
        <div><dt>Model</dt><dd>{[card.model?.id, card.model?.version].filter(Boolean).join(" ") || "not stated"} (proposed; not verified by a person)</dd></div>
        <div><dt>Verifier</dt><dd>{card.verifier?.name || "not stated"}{card.verifier?.version ? ` ${card.verifier.version}` : " (version not reported)"}</dd></div>
        <div><dt>Checks</dt><dd>
          Status now: {String(checks.status ?? "")}{list(checks.uncertainty).length ? `; ${list(checks.uncertainty).map((u) => UNCERTAINTY_WORDS[u] ?? u).join("; ")}` : ""}
          {checks.completeness?.complete === false ? "; the reading of this contract is not complete" : ""}
          {list(checks.gaps).length ? `; ${list(checks.gaps).join("; ")}` : ""}
        </dd></div>
      </dl>
      {problem && <p role="alert" className="ctx-err">{problem}</p>}
      {card.can_decide === true && (
        <div className="acts">
          <button className="btn sm pri" disabled={busy || blocked} onClick={() => void decide("confirm")}>Confirm this proposal</button>
          <button className="btn sm" disabled={busy || blocked} onClick={() => void decide("reject")}>Reject this proposal</button>
        </div>
      )}
    </div>
  );
}

function CandidateRow({ fact, cand, api, onDecided }: { fact: FactView; cand: Candidate; api: FactConfirmationApi | null; onDecided: (r: ConfirmationRecord) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="fact-cand" data-testid="fact-candidate">
      <div>
        <span className="fact-cand-kind">{cand.model ? "Model's proposal, not confirmed" : "Candidate"}</span>{" "}
        <b>{cand.value || "a change"}</b>
        {cand.file && <> in <span className="fact-file">{cand.file}</span></>}
        {cand.model && cand.modelName && ` (proposed by ${cand.modelName})`}
      </div>
      {cand.sentence && <blockquote className="fact-sentence">{cand.sentence}</blockquote>}
      {cand.model && api && !open && <button className="btn sm" onClick={() => setOpen(true)}>Review to confirm or reject</button>}
      {cand.model && api && open && <Review fact={fact} cand={cand} api={api} onDone={(r) => { setOpen(false); onDecided(r); }} />}
    </li>
  );
}

/** Only `unconfirmed` (a model's proposal waiting for a person) keeps a withheld figure's model candidates on screen, so a person can
 *  confirm them; they are still never its current value. */
function queuedOnly(fact: FactView): boolean {
  const a = fact.analysis;
  if (!a || a.complete) return false;
  const rs = [...a.reasons, ...a.documents.flatMap((d) => d.reasons)];
  return rs.length > 0 && rs.every((r) => r === "unconfirmed");
}

export function FactCard({ fact: given, api, records, onDecided }: { fact: FactView; api: FactConfirmationApi | null; records: ConfirmationRecord[]; onDecided: (r: ConfirmationRecord) => void }) {
  const fact = withRecords(given, records);
  const result = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => { if (said) result.current?.focus(); }, [said]);
  if (fact.unreadable) return <UnreadableCard label={fact.label} why={fact.meaning.replace(/^could not be read, so no value is given: /, "")} />;
  const mine = recordsFor(given, records);
  const invalidated = mine.filter((r) => r.state === "invalidated");
  const cands = fact.status !== "incomplete" ? fact.candidates : queuedOnly(fact) ? fact.candidates.filter((c) => c.model) : [];
  return (
    <section className={`fact fact-${fact.status}`} aria-label={`${fact.label}: ${fact.badge.words}`} data-testid="fact" data-fact-ref={fact.slotRef}>
      <div className="fact-hd"><b>{fact.label}</b> <StatusBadge fact={fact} /></div>
      <dl className="fact-now">
        <div>
          <dt>Current value</dt>
          <dd data-testid="current-value">{fact.current ? <><b>{fact.current.value}</b>{fact.current.from ? ` (from ${fact.current.from})` : ""}</> : <span className="mut">No current value is given</span>}</dd>
        </div>
      </dl>
      <p className="fact-meaning">{fact.meaning.charAt(0).toUpperCase() + fact.meaning.slice(1)}.</p>
      {fact.confirmedBy.map((c, i) => <p key={`c${i}`} className="fact-confirmed" role="note">Confirmed by {personWords(c.person)} on {dateWords(c.at)} from a model proposal.</p>)}
      {fact.current && fact.confirmedBy.length === 0 && mine.filter((r) => r.state === "active" && r.decision === "confirm" && fact.basisRefs.includes(r.candidate_ref)).map((r, i) => (
        <p key={`a${i}`} className="fact-confirmed" role="note">{recordWords(r)}</p>))}
      {invalidated.map((r, i) => <p key={`x${i}`} className="fact-invalidated" role="status">{recordWords(r)}</p>)}
      {!fact.current && mine.filter((r) => r.state === "active").map((r, i) => <p key={`r${i}`} className="s" role="note">{recordWords(r)}{r.decision === "confirm" ? " Ask again to see the figure checked with this confirmation." : ""}</p>)}
      <p ref={result} tabIndex={-1} role="status" className="s fact-result" data-testid="decision-result">{said}</p>
      {fact.cited.length > 0 && fact.status !== "incomplete" && (
        <ul className="fact-chain" aria-label="Where this comes from">
          {fact.cited.map((c, i) => <li key={i}>{c.file || c.ref}{c.label ? ` (${(STATUS_WORDS[c.label] ?? c.label)})` : ""}</li>)}
        </ul>
      )}
      {fact.superseded.length > 0 && fact.status !== "incomplete" && (                 /* incomplete shows no line of the figure (RENDERING) */
        <ul className="fact-superseded" aria-label="Earlier statements, not currently applicable">
          {fact.superseded.map((s, i) => <li key={i}><span className="fact-cand-kind">Not currently applicable</span> {s.value || "an earlier statement"}{s.file ? ` in ${s.file}` : ""}</li>)}
        </ul>
      )}
      {cands.length > 0 && (
        <div className="fact-cands">
          <div className="sk-label">{fact.awaitingConfirmation ? "Candidates (none of these is the current value; a model's proposal counts only after a person confirms it)" : "Candidates (none of these is the current value)"}</div>
          <ul>{cands.map((c, i) => <CandidateRow key={`${i}:${c.ref}`} fact={fact} cand={c} api={fact.awaitingConfirmation ? api : null}
            onDecided={(r) => { setSaid(r.decision === "reject" ? "Your rejection is recorded." : "Your confirmation is recorded."); onDecided(r); }} />)}</ul>
        </div>
      )}
      {fact.unbound.length > 0 && (
        <ul className="fact-unbound" aria-label="Entries not bound to this figure">
          {fact.unbound.map((u, i) => <li key={i}><span className="fact-cand-kind">Unbound</span> {u.kind} {u.ref ? fileOf(u.ref) : ""}: not part of this figure's checked decision; not the current value</li>)}
        </ul>
      )}
      <Reasons fact={fact} />
    </section>
  );
}

/** Every fact of one answer, with the recorded decisions about them read from the app when it offers confirmation. */
export function ContractFacts({ facts, api }: { facts: FactView[]; api?: FactConfirmationApi | null }) {
  const [records, setRecords] = useState<ConfirmationRecord[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const list = Array.isArray(facts) ? facts : [];
  const key = list.map((f) => f.slotRef).join("\u0000");
  async function refresh() {
    if (!api) return;
    try { const r = await api.records([...new Set(list.map((f) => f.slotRef).filter(Boolean))]); setRecords(Array.isArray(r) ? r : []); setProblem(null); }
    catch (e) { setProblem(`What was confirmed earlier could not be read: ${(e as Error).message}`); }
  }
  useEffect(() => { void refresh(); }, [key, api]); // eslint-disable-line react-hooks/exhaustive-deps
  if (list.length === 0) return null;
  return (
    <div className="sk-facts" aria-label="Contract figures in this answer" role="group">
      <div className="sk-label">Contract figures, checked against your later documents</div>
      {problem && <p role="alert" className="ctx-err">{problem}</p>}
      {list.map((f, i) => (
        <FactBoundary key={f.key ?? `f${i}`} label={f.label}>
          <FactCard fact={f} api={api ?? null} records={records} onDecided={(r) => setRecords((x) => [r, ...x])} />
        </FactBoundary>
      ))}
    </div>
  );
}
