import { useEffect, useState } from "react";
import { DISCLOSABLE, REASON_WORDS, UNCERTAINTY_WORDS, dateWords, personWords, recordWords, type Candidate, type ConfirmationRecord, type FactView } from "../data/contractFacts";
import type { CandidateCard, FactConfirmationApi } from "../data/factConfirmation";

// The contract facts of a document answer: each figure with its status, in words and a glyph (never colour alone). A figure's current
// value has ONE place, "Current value", and only a status whose rule allows it (in force, deleted) fills it; a candidate, a superseded
// figure or a model's proposal is drawn below it, labelled, and never there.

export function StatusBadge({ fact }: { fact: Pick<FactView, "status" | "badge"> }) {
  return (
    <span className={`fact-badge fact-${fact.status}`} data-status={fact.status}>
      <span className="fact-glyph" aria-hidden="true">{fact.badge.glyph}</span>
      <span>{fact.badge.words}</span>
    </span>
  );
}

function Reasons({ fact }: { fact: FactView }) {
  const a = fact.analysis;
  const unc = fact.uncertainty.map((u) => UNCERTAINTY_WORDS[u] ?? u).filter((u) => !fact.meaning.toLowerCase().includes(u.toLowerCase()));   // said once
  if (!a && unc.length === 0) return null;
  return (
    <div className="fact-reasons">
      {unc.length > 0 && <ul aria-label="Why no value is given">{unc.map((u) => <li key={u}>{u}</li>)}</ul>}
      {a && !a.complete && (
        <div data-testid="fact-analysis">
          <p className="s">{a.disclosable ? "Read with a stated limit:" : "The reading of this contract is not complete:"}</p>
          <ul aria-label="What was not read completely">
            {a.reasons.map((r) => <li key={`f-${r}`}>{REASON_WORDS[r] ?? r}</li>)}
            {a.documents.filter((d) => d.reasons.length || d.unresolved || d.pending).map((d) => (
              <li key={`d-${d.file}`}>
                <b>{d.file}</b>: {d.reasons.map((r) => REASON_WORDS[r] ?? r).join("; ")}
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
  async function load(keep = false) {
    if (!keep) setProblem(null);
    try { setCard(await api.card(fact.slotRef, cand.ref)); } catch (e) { setProblem((e as Error).message); }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function decide(d: "confirm" | "reject") {
    if (!card) return;
    setBusy(true); setProblem(null);
    try { onDone(await api.decide(fact.slotRef, cand.ref, d, card.digest)); }
    catch (e) {
      const err = e as { status?: number; code?: string; message: string };
      if (err.status === 409 && err.code === "stale") { setProblem("This changed since you looked at it. The latest is shown; look again before deciding."); await load(true); }
      else setProblem(err.message);
    } finally { setBusy(false); }
  }
  if (!card) return <div className="fact-review" role="status">{problem ? <p role="alert" className="ctx-err">{problem}</p> : "Loading the evidence…"}</div>;
  const checks = card.checks;
  return (
    <div className="fact-review" role="group" aria-label={`Evidence for the model's proposal for ${card.slot}`}>
      <p className="s">Look at the evidence before deciding. Confirming makes this proposal count as a change of {card.slot}; the date, condition and conflict checks still apply.</p>
      <dl>
        <div><dt>Sentence</dt><dd><blockquote data-testid="review-sentence">{card.sentence}</blockquote></dd></div>
        <div><dt>Document</dt><dd>{card.file}{card.source ? ` (in ${card.source})` : ""}</dd></div>
        <div><dt>Figure</dt><dd>{card.slot}</dd></div>
        <div><dt>Proposed value</dt><dd>{card.value ?? "none"}{card.effective_from ? `, from ${card.effective_from}` : ""}</dd></div>
        <div><dt>Model</dt><dd>{[card.model.id, card.model.version].filter(Boolean).join(" ") || "not stated"} (proposed; not verified by a person)</dd></div>
        <div><dt>Verifier</dt><dd>{card.verifier.name || "not stated"}{card.verifier.version ? ` ${card.verifier.version}` : " (version not reported)"}</dd></div>
        <div><dt>Checks</dt><dd>
          Status now: {checks.status}{checks.uncertainty.length ? `; ${checks.uncertainty.map((u) => UNCERTAINTY_WORDS[u] ?? u).join("; ")}` : ""}
          {checks.completeness?.complete === false ? "; the reading of this contract is not complete" : ""}
          {checks.gaps.length ? `; ${checks.gaps.join("; ")}` : ""}
        </dd></div>
      </dl>
      {problem && <p role="alert" className="ctx-err">{problem}</p>}
      {card.can_decide && (
        <div className="acts">
          <button className="btn sm pri" disabled={busy} onClick={() => void decide("confirm")}>Confirm this proposal</button>
          <button className="btn sm" disabled={busy} onClick={() => void decide("reject")}>Reject this proposal</button>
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
        {cand.appliesFrom && ` from ${cand.appliesFrom}`}
        {cand.file && <> in <span className="fact-file">{cand.file}</span></>}
        {cand.model && cand.modelName && ` (proposed by ${cand.modelName})`}
      </div>
      {cand.sentence && <blockquote className="fact-sentence">{cand.sentence}</blockquote>}
      {cand.model && api && !open && <button className="btn sm" onClick={() => setOpen(true)}>Review to confirm or reject</button>}
      {cand.model && api && open && <Review fact={fact} cand={cand} api={api} onDone={(r) => { setOpen(false); onDecided(r); }} />}
    </li>
  );
}

export function FactCard({ fact, api, records, onDecided }: { fact: FactView; api: FactConfirmationApi | null; records: ConfirmationRecord[]; onDecided: (r: ConfirmationRecord) => void }) {
  const mine = records.filter((r) => r.slot_ref === fact.slotRef);
  const invalidated = mine.filter((r) => r.state === "invalidated");
  const showCandidates = fact.candidates.length > 0 && fact.status !== "incomplete";
  const disclosed = fact.current && fact.analysis && !fact.analysis.complete && fact.analysis.reasons.concat(fact.analysis.documents.flatMap((d) => d.reasons)).every((r) => DISCLOSABLE.has(r));
  return (
    <section className={`fact fact-${fact.status}`} aria-label={`${fact.label}: ${fact.badge.words}`} data-testid="fact">
      <div className="fact-hd"><b>{fact.label}</b> <StatusBadge fact={fact} /></div>
      <dl className="fact-now">
        <div>
          <dt>Current value</dt>
          <dd data-testid="current-value">{fact.current ? <><b>{fact.current.value}</b>{fact.current.from ? ` (from ${fact.current.from})` : ""}</> : <span className="mut">No current value is given</span>}</dd>
        </div>
      </dl>
      {fact.current && (fact.gaps.length > 0 || disclosed) && <p className="fact-limit" role="note">{fact.gaps.join(" ")}</p>}
      <p className="fact-meaning">{fact.meaning.charAt(0).toUpperCase() + fact.meaning.slice(1)}.</p>
      {fact.confirmedBy.map((c, i) => <p key={i} className="fact-confirmed" role="note">Confirmed by {personWords(c.person)} on {dateWords(c.at)} from a model proposal.</p>)}
      {fact.current && fact.confirmedBy.length === 0 && mine.filter((r) => r.state === "active" && r.decision === "confirm").map((r, i) => (
        <p key={i} className="fact-confirmed" role="note">{recordWords(r)}</p>))}
      {invalidated.map((r, i) => <p key={`x${i}`} className="fact-invalidated" role="alert">{recordWords(r)}</p>)}
      {!fact.current && mine.filter((r) => r.state === "active").map((r, i) => <p key={`r${i}`} className="s" role="note">{recordWords(r)}{r.decision === "confirm" ? " Ask again to see the figure checked with this confirmation." : ""}</p>)}
      {fact.chain.length > 0 && fact.current && (
        <ol className="fact-chain" aria-label="Changes applied, in order">
          {fact.chain.map((s, i) => <li key={i}>{s.value || s.op}{s.from ? ` from ${s.from}` : ""}{s.file ? ` (${s.file})` : ""}</li>)}
        </ol>
      )}
      {fact.superseded.length > 0 && (
        <ul className="fact-superseded" aria-label="Replaced statements, not the current value">
          {fact.superseded.map((s, i) => <li key={i}><span className="fact-cand-kind">Superseded</span> {s.value} in {s.file}{s.by ? `, replaced by ${s.by}` : ""}{s.from ? ` from ${s.from}` : ""}</li>)}
        </ul>
      )}
      {showCandidates && (
        <div className="fact-cands">
          <div className="sk-label">{fact.awaitingConfirmation ? "Candidates (none of these is the current value; a model's proposal counts only after a person confirms it)" : "Candidates (none of these is the current value)"}</div>
          <ul>{fact.candidates.map((c) => <CandidateRow key={c.ref || c.value} fact={fact} cand={c} api={fact.awaitingConfirmation ? api : null} onDecided={onDecided} />)}</ul>
        </div>
      )}
      <Reasons fact={fact} />
    </section>
  );
}

/** Every fact of one answer, with the recorded decisions about them read from the app when it offers confirmation. */
export function ContractFacts({ facts, api }: { facts: FactView[]; api?: FactConfirmationApi | null }) {
  const [records, setRecords] = useState<ConfirmationRecord[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const key = facts.map((f) => f.slotRef).join("\u0000");
  async function refresh() {
    if (!api) return;
    try { setRecords(await api.records(facts.map((f) => f.slotRef))); setProblem(null); }
    catch (e) { setProblem(`What was confirmed earlier could not be read: ${(e as Error).message}`); }
  }
  useEffect(() => { void refresh(); }, [key, api]); // eslint-disable-line react-hooks/exhaustive-deps
  if (facts.length === 0) return null;
  return (
    <div className="sk-facts" aria-label="Contract figures in this answer" role="group">
      <div className="sk-label">Contract figures, checked against your later documents</div>
      {problem && <p role="alert" className="ctx-err">{problem}</p>}
      {facts.map((f) => <FactCard key={f.slotRef} fact={f} api={api ?? null} records={records} onDecided={(r) => setRecords((x) => [r, ...x])} />)}
    </div>
  );
}
