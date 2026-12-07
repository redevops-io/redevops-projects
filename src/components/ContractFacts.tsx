import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BADGE, REASON_WORDS, UNCERTAINTY_WORDS, UNREADABLE_BADGE, applyRecords, dateWords, factsOf, fileOf, personWords, reasonWords, recordWords,
  type Candidate, type ConfirmationRecord, type FactView } from "../data/contractFacts";
import type { CandidateCard, FactConfirmationApi } from "../data/factConfirmation";
import type { Citation } from "../data/context";
import { Citations } from "./SidekickExtras";

// The contract figures of a document answer. Everything here renders from ONE view per figure (data/contractFacts.ts): the card, its
// evidence, its records, and the quoted lines (Citations, which receives the same views). Records are read once per answer and applied
// to the views before anything is drawn, so a confirmation that no longer applies withholds the figure in the card AND in its lines.

const LIST_WORDS: Record<string, string> = Object.fromEntries(Object.entries(BADGE).map(([k, v]) => [k, v.words.toLowerCase()]));
const HISTORICAL = "historical, not the current value";
const shownWords = (s: string) => (s === "historical" ? HISTORICAL : Object.prototype.hasOwnProperty.call(LIST_WORDS, s) ? LIST_WORDS[s] : "context");

export function StatusBadge({ fact }: { fact: Pick<FactView, "status" | "badge"> & { unreadable?: boolean } }) {
  return (
    <span className={`fact-badge fact-${fact.unreadable ? "unreadable" : fact.status}`} data-status={fact.unreadable ? "unreadable" : fact.status}>
      <span className="fact-glyph" aria-hidden="true">{fact.badge.glyph}</span>
      <span>{fact.badge.words}</span>
    </span>
  );
}

function UnreadableCard({ label, why, slotRef }: { label: string; why: string; slotRef?: string }) {
  return (
    <section className="fact fact-incomplete" aria-label={`${label || "A contract figure"}: ${UNREADABLE_BADGE.words}`} data-testid="fact" data-fact-ref={slotRef ?? ""}>
      <div className="fact-hd"><b>{label || "A contract figure"}</b> <StatusBadge fact={{ status: "incomplete", badge: UNREADABLE_BADGE, unreadable: true }} /></div>
      <dl className="fact-now"><div><dt>Current value</dt><dd data-testid="current-value"><span className="mut">No current value is given</span></dd></div></dl>
      <p className="fact-meaning">This figure could not be read, so no value is given{why ? `: ${why}` : ""}.</p>
    </section>
  );
}

/** One figure's drawing failed: that figure says so, the rest of the answer stays. */
class FactBoundary extends Component<{ label: string; slotRef: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("contract figure could not be drawn:", error instanceof Error ? error.message : "unknown"); }
  render() { return this.state.failed ? <UnreadableCard label={this.props.label} slotRef={this.props.slotRef} why="its record could not be drawn" /> : this.props.children; }
}

function Reasons({ fact }: { fact: FactView }) {
  const a = fact.analysis;
  const said = fact.meaning.toLowerCase();
  const why = [...new Set([...fact.withheldBecause, ...fact.reasons.map(reasonWords)])].filter((w) => !said.includes(w.toLowerCase()));
  if (!a && why.length === 0) return null;
  const word = (r: string) => (Object.prototype.hasOwnProperty.call(REASON_WORDS, r) ? REASON_WORDS[r] : reasonWords(r));
  return (
    <div className="fact-reasons">
      {why.length > 0 && <ul aria-label="Why no value is given">{why.map((w) => <li key={w}>{w}</li>)}</ul>}
      {a && !a.complete && (
        <div data-testid="fact-analysis">
          <p className="s">The reading of this contract is not complete, so no value is given:</p>
          <ul aria-label="What was not read completely">
            {[...new Set(a.reasons)].map((r) => <li key={`f-${r}`}>{word(r)}</li>)}
            {a.documents.filter((d) => !d.complete).map((d, i) => (
              <li key={`d-${i}`}>
                <b>{d.file || "a document"}</b>: {d.reasons.map(word).join("; ") || "not reported complete"}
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

const HEX64 = /^[0-9a-f]{64}$/;

function Review({ fact, cand, api, onDone }: { fact: FactView; cand: Candidate; api: FactConfirmationApi; onDone: (r: ConfirmationRecord) => void }) {
  const [card, setCard] = useState<CandidateCard | null>(null);
  const [rv, setRv] = useState(fact.resolutionVersion);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(true);              // nothing may be decided until a card for exactly this figure is on screen
  async function load(keep = false) {
    if (!keep) setProblem(null);
    try {
      const c = await api.card(fact.slotRef, cand.ref, rv);
      // the card must be about this figure and this candidate; its resolution version is the one a decision is bound to
      if (!c || c.slot_ref !== fact.slotRef || (c.fact_ref !== undefined && c.fact_ref !== fact.slotRef) || c.candidate_ref !== cand.ref) { setCard(null); setBlocked(true); setProblem("The app sent the evidence of another figure; nothing can be decided on it."); return; }
      const next = typeof c.resolution_version === "string" && HEX64.test(c.resolution_version) ? c.resolution_version : rv;
      setRv(next); setCard(c); setBlocked(false);
    } catch (e) { setBlocked(true); setProblem(`${keep ? "This changed since you looked at it, and the latest could not be loaded. " : ""}${(e as Error).message}`); }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function decide(d: "confirm" | "reject") {
    if (!card || blocked) return;
    setBusy(true); setProblem(null);
    try { onDone(await api.decide(fact.slotRef, cand.ref, d, card.digest, rv)); }
    catch (e) {
      const err = e as { status?: number; code?: string; message: string };
      if (err.status === 409 && err.code === "stale") { setBlocked(true); setProblem("This changed since you looked at it. The latest is shown; look again before deciding."); await load(true); }
      else if (err.status === 409 && err.code === "already_decided") { setBlocked(true); setProblem("Someone already decided on this proposal. Ask again to see the figure as it stands."); }
      else setProblem(err.message);
    } finally { setBusy(false); }
  }
  const alert = problem ? <p role="alert" className="ctx-err">{problem}</p> : null;
  if (!card) return <div className="fact-review">{alert ?? <p role="status">Loading the evidence…</p>}</div>;
  const checks = (card.checks ?? {}) as CandidateCard["checks"];
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const t = (v: unknown) => (typeof v === "string" ? v : "");
  const unc = (u: string) => (Object.prototype.hasOwnProperty.call(UNCERTAINTY_WORDS, u) ? UNCERTAINTY_WORDS[u] : reasonWords(u));
  return (
    <div className="fact-review" role="group" aria-label={`Evidence for the model's proposal for ${fact.label}`}>
      <p className="s">Look at the evidence before deciding. Confirming makes this proposal count as a change of {fact.label}; the date, condition and conflict checks still apply.</p>
      <dl>
        <div><dt>Sentence</dt><dd><blockquote data-testid="review-sentence">{t(card.sentence)}</blockquote></dd></div>
        <div><dt>Document</dt><dd>{t(card.file)}{t(card.source) ? ` (in ${t(card.source)})` : ""}</dd></div>
        <div><dt>Figure</dt><dd>{t(card.slot)}</dd></div>
        <div><dt>Proposed value</dt><dd>{t(card.value) || "not stated"}{t(card.effective_from) ? `, from ${t(card.effective_from)}` : ""}</dd></div>
        <div><dt>Model</dt><dd>{[t(card.model?.id), t(card.model?.version)].filter(Boolean).join(" ") || "not stated"} (proposed; not verified by a person)</dd></div>
        <div><dt>Verifier</dt><dd>{t(card.verifier?.name) || "not stated"}{t(card.verifier?.version) ? ` ${t(card.verifier?.version)}` : " (version not reported)"}</dd></div>
        <div><dt>Checks</dt><dd>
          Status now: {t(checks?.status)}{list(checks?.uncertainty).length ? `; ${list(checks?.uncertainty).map(unc).join("; ")}` : ""}
          {checks?.completeness?.complete === false ? "; the reading of this contract is not complete" : ""}
          {list(checks?.gaps).length ? `; ${list(checks?.gaps).join("; ")}` : ""}
        </dd></div>
      </dl>
      {alert}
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
      {cand.model && api && !open && (
        <button className="btn sm" aria-label={`Review to confirm or reject: the proposal ${cand.value ? `of ${cand.value} ` : ""}for ${fact.label}`} onClick={() => setOpen(true)}>Review to confirm or reject</button>)}
      {cand.model && api && open && <Review fact={fact} cand={cand} api={api} onDone={(r) => { setOpen(false); onDecided(r); }} />}
    </li>
  );
}

export function FactCard({ fact, api, onDecided }: { fact: FactView; api: FactConfirmationApi | null; onDecided: (r: ConfirmationRecord) => void }) {
  const result = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => { if (said) result.current?.focus(); }, [said]);
  if (fact.unreadable) return <UnreadableCard label={fact.label} slotRef={fact.slotRef} why={fact.withheldBecause[0] ?? ""} />;
  const recs = fact.records;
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
      {recs.filter((r) => r.state === "invalidated").map((r, i) => <p key={`x${i}`} className="fact-invalidated" role="status">{recordWords(r)}</p>)}
      {!fact.current && recs.filter((r) => r.state === "active" || r.state === "rejected").map((r, i) => <p key={`r${i}`} className="s" role="note">{recordWords(r)}{r.decision === "confirm" ? " Ask again to see the figure checked with this confirmation." : ""}</p>)}
      {said && <p ref={result} tabIndex={-1} role="status" className="s fact-result" data-testid="decision-result">{said}</p>}
      {fact.cited.length > 0 && fact.status !== "incomplete" && (
        <ul className="fact-evidence" aria-label="Evidence of this figure">
          {fact.cited.map((c, i) => <li key={i}>{c.file || "a document"} ({shownWords(c.shown)})</li>)}
        </ul>
      )}
      {fact.superseded.length > 0 && fact.status !== "incomplete" && (
        <ul className="fact-earlier" aria-label="Earlier statements, not currently applicable">
          {fact.superseded.map((s, i) => <li key={i}><span className="fact-cand-kind">Not currently applicable</span> {s.value || "an earlier statement"}{s.file ? ` in ${s.file}` : ""}</li>)}
        </ul>
      )}
      {fact.candidates.length > 0 && (
        <div className="fact-cands">
          <div className="sk-label">{fact.awaitingConfirmation ? "Candidates (none of these is the current value; a model's proposal counts only after a person confirms it)" : "Candidates (none of these is the current value)"}</div>
          <ul>{fact.candidates.map((c, i) => <CandidateRow key={`${i}:${c.ref}`} fact={fact} cand={c} api={fact.awaitingConfirmation ? api : null}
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

/** Every figure of one answer, drawn from its views. */
export function ContractFacts({ facts, api, onDecided }: { facts: FactView[]; api?: FactConfirmationApi | null; onDecided?: (r: ConfirmationRecord) => void }) {
  const list = Array.isArray(facts) ? facts : [];
  if (list.length === 0) return null;
  return (
    <div className="sk-facts" aria-label="Contract figures in this answer" role="group">
      <div className="sk-label">Contract figures, checked against your later documents</div>
      {list.map((f, i) => (
        <FactBoundary key={f.key ?? `f${i}`} label={f.label} slotRef={f.slotRef}>
          <FactCard fact={f} api={api ?? null} onDecided={onDecided ?? (() => {})} />
        </FactBoundary>
      ))}
    </div>
  );
}

/** The records of one answer (read once) and the views with them applied: what both the figures and the quoted lines render from. */
export function useAnswerViews(reply: unknown, api: FactConfirmationApi | null, given?: ConfirmationRecord[], verifierVersion?: string) {
  const base = useMemo(() => { try { return factsOf(reply, { verifierVersion }); } catch { return []; } }, [reply, verifierVersion]);
  // the records this answer's figures depend on: "ready" when given or read, "loading" until then, "failed" when they could not be read
  const needed = !given && !!api && base.length > 0;
  const [state, setState] = useState<{ reply: unknown; status: "loading" | "ready" | "failed"; records: ConfirmationRecord[] }>(
    { reply, status: needed ? "loading" : "ready", records: given ?? [] });
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {                                               // read again for every new reply, whatever its figures
    if (!needed) { setState({ reply, status: "ready", records: given ?? [] }); return; }
    let live = true;
    setState({ reply, status: "loading", records: [] });
    api!.records([...new Set(base.map((f) => f.slotRef).filter(Boolean))])
      .then((r) => { if (live) { setState({ reply, status: "ready", records: Array.isArray(r) ? r : [] }); setProblem(null); } })
      .catch((e) => { if (live) { setState({ reply, status: "failed", records: [] }); setProblem(`What was confirmed earlier could not be read: ${(e as Error).message}`); } });
    return () => { live = false; };
  }, [reply, api, needed]); // eslint-disable-line react-hooks/exhaustive-deps
  // until the records of THIS reply are read, nothing that depends on them is drawn: every figure is withheld; if they cannot be read, too
  const status = state.reply === reply ? state.status : needed ? "loading" : "ready";
  const views = useMemo(() => base.map((v) => {
    if (status !== "ready") return pendingRecords(v, status === "failed");
    try { return applyRecords(v, given ?? state.records); } catch { return pendingRecords(v, true); }
  }), [base, state, status, given]); // eslint-disable-line react-hooks/exhaustive-deps
  return { views, problem, add: (r: ConfirmationRecord) => setState((x) => ({ ...x, records: [r, ...x.records] })) };
}

/** A figure while its records are being read (or could not be): withheld, nothing that depends on them drawn. */
function pendingRecords(v: FactView, failed: boolean): FactView {
  if (v.unreadable) return v;
  const why = failed ? "what was confirmed earlier could not be read" : "the app is still reading what was confirmed earlier";
  return { ...v, status: "incomplete", badge: BADGE.incomplete, current: null, basisRefs: [], confirmedBy: [], records: [], candidates: [], superseded: [], cited: [], unbound: [], analysis: null,
    withheldBecause: [why], meaning: `withheld: ${why}`, awaitingConfirmation: false, lines: {} };
}

/** A document answer's figures, from a reply, for screens that show them alone (tests, the screenshot harness). */
export function AnswerFacts({ reply, api, records }: { reply: unknown; api?: FactConfirmationApi | null; records?: ConfirmationRecord[] }) {
  const { views, problem, add } = useAnswerViews(reply, api ?? null, records);
  return <>{problem && <p role="alert" className="ctx-err">{problem}</p>}<ContractFacts facts={views} api={api ?? null} onDecided={add} /></>;
}

/** One document answer: its figures and its quotations, both drawn from the same views (records applied once). */
export function DocumentAnswer({ reply, api, citations, grounded, extractive, modelSelected, records, verifierVersion }: { reply: unknown; api?: FactConfirmationApi | null;
  citations?: Citation[]; grounded?: boolean; extractive?: boolean; modelSelected?: boolean; records?: ConfirmationRecord[];
  /** the verifier version this app accepts, when it pins one (defence in depth) */ verifierVersion?: string }) {
  const { views, problem, add } = useAnswerViews(reply, api ?? null, records, verifierVersion);
  return (
    <>
      {problem && <p role="alert" className="ctx-err">{problem}</p>}
      <ContractFacts facts={views} api={api ?? null} onDecided={add} />
      {citations && <Citations citations={citations} grounded={grounded} extractive={extractive} modelSelected={modelSelected} facts={views} />}
    </>
  );
}

/** One message of a conversation that fails to draw says so; the rest of the conversation stays. */
export class MessageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("a message could not be drawn:", error instanceof Error ? error.message : "unknown"); }
  render() { return this.state.failed ? <p className="s" role="note">This part of the answer could not be shown. Nothing from it is presented as current.</p> : this.props.children; }
}
