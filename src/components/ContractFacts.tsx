import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BADGE, COVERAGE_CLASSES, REASON_WORDS, UNCERTAINTY_WORDS, UNREADABLE_BADGE, applyRecords, coverageOf, dateWords, decidedAtWords, factsOf, nextStep, fileOf, partLabel, partPhrase,
  personWords, reasonWords, recordWords, serverWithheldOf, unreadFilesOf, type Candidate, type ConfirmationRecord, type FactView } from "../data/contractFacts";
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

/** What a person can do about a figure with no current value: words only, never a value. */
function NextStep({ step }: { step: ReturnType<typeof nextStep> }) {
  if (!step) return null;
  return <p className={`fact-next fact-next-${step.kind}`} data-testid="fact-next" data-kind={step.kind}>{step.text}</p>;
}

function UnreadableCard({ label, why, slotRef, step, nth = "" }: { label: string; why: string; slotRef?: string; step?: ReturnType<typeof nextStep>; nth?: string }) {
  return (
    <section className="fact fact-incomplete" aria-label={`${label || "A contract figure"}: ${UNREADABLE_BADGE.words}${nth}`} data-testid="fact" data-fact-ref={slotRef ?? ""}>
      <div className="fact-hd"><b>{label || "A contract figure"}</b> <StatusBadge fact={{ status: "incomplete", badge: UNREADABLE_BADGE, unreadable: true }} /></div>
      <dl className="fact-now"><div><dt>Current value</dt><dd data-testid="current-value"><span className="mut">No current value is given</span></dd></div></dl>
      <p className="fact-meaning">This figure could not be read, so no value is given{why ? `: ${why}` : ""}.</p>
      <NextStep step={step ?? null} />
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

/** Why a card cannot be decided on, or "" when it is the card of exactly this figure, this candidate and this reading of the documents. */
function cardProblem(c: CandidateCard | null | undefined, fact: FactView, cand: Candidate): "other_figure" | "other_reading" | "" {
  if (!c || typeof c !== "object" || c.slot_ref !== fact.slotRef || c.candidate_ref !== cand.ref) return "other_figure";
  // a decision is bound to the figure's own fact ref and resolution version: a card of another (or no stated) reading is never adopted
  if (c.fact_ref !== fact.slotRef || c.resolution_version !== fact.resolutionVersion) return "other_reading";
  return "";
}
const OTHER_FIGURE = "The app sent the evidence of another figure; nothing can be decided on it.";
const OTHER_READING = "This evidence is for a different reading of the documents than this answer, so nothing can be decided on it here. Ask again to see the figure as it stands.";

function Review({ fact, cand, api, onDone, onDecidedElsewhere }: { fact: FactView; cand: Candidate; api: FactConfirmationApi; onDone: (r: ConfirmationRecord) => void;
  onDecidedElsewhere: () => void }) {
  const [card, setCard] = useState<CandidateCard | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(true);              // nothing may be decided until a card for exactly this figure and reading is on screen
  const inFlight = useRef(false);                            // one decision at a time, whatever arrives before the next render
  async function load(afterStale = false) {
    if (!afterStale) setProblem(null);
    try {
      const c = await api.card(fact.slotRef, cand.ref, fact.resolutionVersion, fact.asOf);
      const why = cardProblem(c, fact, cand);
      if (why === "other_figure") { setCard(null); setBlocked(true); setProblem(OTHER_FIGURE); return; }
      setCard(c);
      if (why === "other_reading") { setBlocked(true); setProblem(OTHER_READING); return; }
      setBlocked(false);
    } catch (e) {
      // the card on screen is no longer what the server would bind a decision to: it goes, with the reason
      if (afterStale) setCard(null);
      setBlocked(true); setProblem(`${afterStale ? "This changed since you looked at it, and the latest could not be loaded. " : ""}${(e as Error).message}`);
    }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function decide(d: "confirm" | "reject") {
    if (inFlight.current || !card || blocked || card.can_decide !== true || cardProblem(card, fact, cand)) return;
    inFlight.current = true;
    setBusy(true); setProblem(null);
    try { onDone(await api.decide(fact.slotRef, cand.ref, d, card.digest, fact.resolutionVersion, fact.asOf)); }
    catch (e) {
      const err = e as { status?: number; code?: string; message: string };
      if (err.status === 409 && err.code === "stale") {
        setBlocked(true); setProblem("This changed since you looked at it. The latest is shown; look again before deciding."); await load(true);
      } else if (err.status === 409 && err.code === "already_decided") {
        setBlocked(true); setProblem("Someone already decided on this proposal. What was decided is read again."); onDecidedElsewhere();
      } else setProblem(err.message);
    } finally { inFlight.current = false; setBusy(false); }
  }
  const alert = problem ? <p role="alert" className="ctx-err">{problem}</p> : null;
  if (!card) return <div className="fact-review">{alert ?? <p role="status">Loading the evidence…</p>}</div>;
  // the evidence of another reading is not drawn (its figure, value and sentence belong to another answer); its buttons stay disabled
  if (cardProblem(card, fact, cand)) return (
    <div className="fact-review" role="group" aria-label={`Evidence for the model's proposal for ${fact.label}`}>
      {alert}
      {card.can_decide === true && (
        <div className="acts">
          <button className="btn sm pri" disabled>Confirm this proposal</button>
          <button className="btn sm" disabled>Reject this proposal</button>
        </div>
      )}
    </div>
  );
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
          <button className="btn sm pri" disabled={busy || blocked || !!cardProblem(card, fact, cand)} onClick={() => void decide("confirm")}>Confirm this proposal</button>
          <button className="btn sm" disabled={busy || blocked || !!cardProblem(card, fact, cand)} onClick={() => void decide("reject")}>Reject this proposal</button>
        </div>
      )}
    </div>
  );
}

function CandidateRow({ fact, cand, api, onDecided, onDecidedElsewhere }: { fact: FactView; cand: Candidate; api: FactConfirmationApi | null; onDecided: (r: ConfirmationRecord) => void;
  onDecidedElsewhere: () => void }) {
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
      {cand.model && api && open && <Review fact={fact} cand={cand} api={api} onDone={(r) => { setOpen(false); onDecided(r); }} onDecidedElsewhere={onDecidedElsewhere} />}
    </li>
  );
}

export function FactCard({ fact, api, onDecided, onDecidedElsewhere, nth = "" }: { fact: FactView; api: FactConfirmationApi | null; onDecided: (r: ConfirmationRecord) => void;
  onDecidedElsewhere?: () => void; /** told apart from a card of the same name and status (figures of two contracts): " (2 of 2)" */ nth?: string }) {
  const result = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => { if (said) result.current?.focus(); }, [said]);
  if (fact.unreadable) return <UnreadableCard label={fact.label} slotRef={fact.slotRef} why={fact.withheldBecause[0] ?? ""} step={nextStep(fact, { canReview: false })} nth={nth} />;
  const recs = fact.records;
  // a candidate someone already decided on (a record that still holds) is not offered for review again
  const decided = new Set(recs.filter((r) => r.state === "active" || r.state === "rejected").map((r) => r.candidate_ref));
  return (
    <section className={`fact fact-${fact.status}`} aria-label={`${fact.label}: ${fact.badge.words}${nth}`} data-testid="fact" data-fact-ref={fact.slotRef}>
      <div className="fact-hd"><b>{fact.label}</b> <StatusBadge fact={fact} /></div>
      <dl className="fact-now">
        <div>
          <dt>Current value</dt>
          <dd data-testid="current-value">{fact.current ? <><b>{fact.current.value}</b>{fact.current.from ? ` (from ${fact.current.from})` : ""}</> : <span className="mut">No current value is given</span>}</dd>
        </div>
      </dl>
      <p className="fact-meaning">{fact.meaning.charAt(0).toUpperCase() + fact.meaning.slice(1)}.</p>
      {fact.confirmedBy.map((c, i) => <p key={`c${i}`} className="fact-confirmed" role="note">Confirmed by {personWords(c.person)} on {dateWords(c.at)} from a model proposal.</p>)}
      {recs.filter((r) => r.state !== "invalidated" && decidedAtWords(r)).map((r, i) => <p key={`h${i}`} className="s fact-history" role="note" data-testid="decided-at">{decidedAtWords(r)}</p>)}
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
          <ul>{fact.candidates.map((c, i) => <CandidateRow key={`${i}:${c.ref}`} fact={fact} cand={c} api={fact.awaitingConfirmation && !decided.has(c.ref) ? api : null}
            onDecidedElsewhere={onDecidedElsewhere ?? (() => {})}
            onDecided={(r) => { setSaid(r.decision === "reject" ? "Your rejection is recorded." : "Your confirmation is recorded."); onDecided(r); }} />)}</ul>
        </div>
      )}
      {fact.unbound.length > 0 && (
        <ul className="fact-unbound" aria-label="Entries not bound to this figure">
          {fact.unbound.map((u, i) => <li key={i}><span className="fact-cand-kind">Unbound</span> {u.kind} {u.ref ? fileOf(u.ref) : ""}: not part of this figure's checked decision; not the current value</li>)}
        </ul>
      )}
      <Reasons fact={fact} />
      <NextStep step={nextStep(fact, { canReview: !!api && fact.candidates.some((c) => c.model && !decided.has(c.ref)) })} />
    </section>
  );
}

/** Every figure of one answer, drawn from its views. */
export function ContractFacts({ facts, api, onDecided, onDecidedElsewhere }: { facts: FactView[]; api?: FactConfirmationApi | null; onDecided?: (r: ConfirmationRecord) => void;
  onDecidedElsewhere?: () => void }) {
  const list = Array.isArray(facts) ? facts : [];
  if (list.length === 0) return null;
  // two contracts can each have a figure of the same name: their cards are told apart by place, so every card has a name of its own
  const name = (f: FactView) => `${f.label}\u0000${f.unreadable ? UNREADABLE_BADGE.words : f.badge.words}`;
  const total = new Map<string, number>(), seen = new Map<string, number>();
  for (const f of list) total.set(name(f), (total.get(name(f)) ?? 0) + 1);
  const nth = list.map((f) => { const n = (seen.get(name(f)) ?? 0) + 1; seen.set(name(f), n); return (total.get(name(f)) ?? 1) > 1 ? ` (${n} of ${total.get(name(f))})` : ""; });
  return (
    <div className="sk-facts" aria-label="Contract figures in this answer" role="group">
      <div className="sk-label">Contract figures, checked against your later documents</div>
      {list.map((f, i) => (
        <FactBoundary key={`${f.key ?? `f${i}`}:${f.resolutionVersion}`} label={f.label} slotRef={f.slotRef}>
          <FactCard fact={f} api={api ?? null} onDecided={onDecided ?? (() => {})} onDecidedElsewhere={onDecidedElsewhere} nth={nth[i]} />
        </FactBoundary>
      ))}
    </div>
  );
}

/** The records of one answer (read once) and the views with them applied: what both the figures and the quoted lines render from. */
export function useAnswerViews(reply: unknown, api: FactConfirmationApi | null, given?: ConfirmationRecord[], verifierVersion?: string) {
  const base = useMemo(() => { try { return factsOf(reply, { verifierVersion }); } catch { return []; } }, [reply, verifierVersion]);
  // the records this answer's figures depend on: "ready" when given or read, "loading" until then, "failed" when they could not be read
  const needed = !given && !!api && base.some((v) => !recordless(v));
  const [state, setState] = useState<{ reply: unknown; status: "loading" | "ready" | "failed"; records: ConfirmationRecord[] }>(
    { reply, status: needed ? "loading" : "ready", records: given ?? [] });
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);                          // read again when a decision was taken elsewhere
  useEffect(() => {                                               // read again for every new reply, whatever its figures
    if (!needed) { setState({ reply, status: "ready", records: given ?? [] }); return; }
    let live = true;
    setState({ reply, status: "loading", records: [] });
    // read at the answer's as-of date, one read per date (an answer has one), so each record is stamped with the decision of that date
    const byDate = new Map<string, string[]>();
    for (const f of base) if (f.slotRef && !recordless(f)) byDate.set(f.asOf, [...new Set([...(byDate.get(f.asOf) ?? []), f.slotRef])]);
    Promise.all([...byDate].map(([d, slots]) => api!.records(slots, d))).then((rs) => rs.flatMap((x) => (Array.isArray(x) ? x : [])))
      .then((r) => { if (live) { setState({ reply, status: "ready", records: Array.isArray(r) ? r : [] }); setProblem(null); } })
      .catch((e) => { if (live) { setState({ reply, status: "failed", records: [] }); setProblem(`What was confirmed earlier could not be read: ${(e as Error).message}`); } });
    return () => { live = false; };
  }, [reply, api, needed, round]); // eslint-disable-line react-hooks/exhaustive-deps
  // until the records of THIS reply are read, nothing that depends on them is drawn: every figure is withheld; if they cannot be read, too
  const status = state.reply === reply ? state.status : needed ? "loading" : "ready";
  const views = useMemo(() => base.map((v) => {
    if (status !== "ready") return pendingRecords(v, status === "failed");
    try { return applyRecords(v, given ?? state.records); } catch { return pendingRecords(v, true); }
  }), [base, state, status, given]); // eslint-disable-line react-hooks/exhaustive-deps
  return { views, problem, add: (r: ConfirmationRecord) => setState((x) => ({ ...x, records: [...x.records, r] })), reread: () => setRound((n) => n + 1) };
}

/** A figure no record can change: one that could not be read, or one withheld for what the app could not read (its reason stays drawn
 *  while records are read, and its records are not asked for). */
const recordless = (v: FactView) => v.unreadable || (!!v.withheldClass && COVERAGE_CLASSES.has(v.withheldClass));

/** A figure while its records are being read (or could not be): withheld, nothing that depends on them drawn. */
function pendingRecords(v: FactView, failed: boolean): FactView {
  if (recordless(v)) return v;
  const why = failed ? "what was confirmed earlier could not be read" : "the app is still reading what was confirmed earlier";
  return { ...v, status: "incomplete", badge: BADGE.incomplete, current: null, basisRefs: [], basisBindings: [], confirmedBy: [], records: [], candidates: [], superseded: [], cited: [], unbound: [], analysis: null,
    withheldBecause: [why], meaning: `withheld: ${why}`, awaitingConfirmation: false, lines: {}, withheldClass: failed ? "records_failed" : "records_pending" };
}

/** A document answer's figures, from a reply, for screens that show them alone (tests, the screenshot harness). */
export function AnswerFacts({ reply, api, records }: { reply: unknown; api?: FactConfirmationApi | null; records?: ConfirmationRecord[] }) {
  const { views, problem, add, reread } = useAnswerViews(reply, api ?? null, records);
  return <>{problem && <p role="alert" className="ctx-err">{problem}</p>}<ContractFacts facts={views} api={api ?? null} onDecided={add} onDecidedElsewhere={reread} /></>;
}

/** One document answer: its figures and its quotations, both drawn from the same views (records applied once). */
export function DocumentAnswer({ reply, api, citations, grounded, extractive, modelSelected, records, verifierVersion, text }: { reply: unknown; api?: FactConfirmationApi | null;
  citations?: Citation[]; grounded?: boolean; extractive?: boolean; modelSelected?: boolean; records?: ConfirmationRecord[];
  /** the verifier version this app accepts, when it pins one (defence in depth) */ verifierVersion?: string;
  /** the reply's own written answer: it may state figures, so it is drawn only when every figure of the answer is shown here */ text?: string }) {
  const { views, problem, add, reread } = useAnswerViews(reply, api ?? null, records, verifierVersion);
  return (
    <>
      {serverWithheldOf(reply) ? <WithheldReason reply={reply} /> : text ? <AnswerText text={text} reply={reply} views={views} /> : null}
      <UnreadFiles reply={reply} />
      <CoverageNote reply={reply} views={views} />
      {problem && <p role="alert" className="ctx-err">{problem}</p>}
      <ContractFacts facts={views} api={api ?? null} onDecided={add} onDecidedElsewhere={reread} />
      {citations && <Citations citations={citations} grounded={grounded} extractive={extractive} modelSelected={modelSelected} facts={views} />}
    </>
  );
}

/** When the server withheld every figure before checking any: its reason and what to do, in its own words, where the written answer would
 *  be (that answer says the same; for a folder with unread files the list below says which). */
function WithheldReason({ reply }: { reply: unknown }) {
  const w = serverWithheldOf(reply);
  if (!w) return null;
  const quoted = typeof reply === "object" && reply !== null && "contract_facts_partial" in reply && !("contract_facts_withheld" in reply);
  return (
    <div className="s" role="note" data-testid="answer-withheld-reason" data-reason={w.reason}>
      <p>{quoted ? "No contract figure is given" : "Nothing from your documents is quoted"}, because {w.words}.</p>
      {w.recovery && w.reason !== "not_indexed" ? <p>{w.recovery}</p> : null}
    </div>
  );
}

/** When a file of a registered folder was not read: which file, in which folder, why, and what to do (singular or plural, as listed). */
function UnreadFiles({ reply }: { reply: unknown }) {
  const unread = unreadFilesOf(reply);
  if (!unread.length) return null;
  const folders = new Set(unread.map((u) => u.folder)).size, files = new Set(unread.map((u) => `${u.folder}\u0000${u.file}`)).size;
  const head = folders > 1 ? "Nothing from these folders is quoted: files in them were not read."
    : files > 1 ? "Nothing from this folder is quoted: files in it were not read." : "Nothing from this folder is quoted: a file in it was not read.";
  const server = serverWithheldOf(reply);
  const recovery = server && server.reason === "not_indexed" && server.recovery ? server.recovery
    : folders > 1 ? "A file that was not read could change a figure (it could be an amendment). Fix those files or remove them from their folders, then ask again."
    : files > 1 ? "A file that was not read could change a figure (it could be an amendment). Fix those files or remove them from the folder, then ask again."
    : "A file that was not read could change a figure (it could be an amendment). Fix the file or remove it from the folder, then ask again.";
  return (
    <div className="s" role="note" data-testid="answer-unread">
      <p>{head}</p>
      <ul>{unread.map((u, i) => <li key={i}>Not read in {u.folder || "a registered folder"}: {u.file} ({u.words || "it could not be read"}).</li>)}</ul>
      <p>{recovery}</p>
    </div>
  );
}

/** Owner decision D6: what the answer could not read, in the server's words (reply.coverage). The folders searched in full; each folder
 *  not searched and each part not read, with what to do; and each figure the answer lets through although something was not read, with why
 *  that cannot bear on it. Each withheld figure says why in its own card. Files already listed above (UnreadFiles) are not listed again. */
function CoverageNote({ reply, views }: { reply: unknown; views: FactView[] }) {
  const cov = coverageOf(reply);
  if (cov === undefined) return null;
  if (cov === null) return <p className="s" role="note" data-testid="answer-coverage">Something was not read for this answer, and what it was could not be shown, so no contract figure is given. Ask again.</p>;
  // the server's own record of an answer with no figure shown lists every part not read, with what to do: nothing is said twice then
  const own = (k: string) => { const r = reply && typeof reply === "object" ? (reply as Record<string, unknown>)[k] : undefined;
    return !!r && typeof r === "object" && (r as Record<string, unknown>).reason === "not_indexed"; };
  const listed = (own("contract_facts_withheld") || own("contract_facts_partial")) && unreadFilesOf(reply).length > 0;
  const lines: { key: string; text: string }[] = [];
  if (cov.searched) lines.push({ key: "searched", text: cov.searched });
  for (const [i, p] of cov.notRead.entries()) {
    if (p.kind === "folder" && !listed) lines.push({ key: `n${i}`, text: `Not searched: ${p.folder || "a registered folder"}, because ${p.whyWords || "the app cannot read it now"}.` });
    if (p.kind === "incomplete" && !listed) lines.push({ key: `n${i}`, text: `${p.folder || "A registered folder"} was not read completely; nothing from it is quoted.` });
    if (p.kind === "error") lines.push({ key: `n${i}`, text: "The app could not check what it read against what it could not read, so every figure is withheld. Ask again; if it happens again, the app's log says why." });
  }
  // what to do, once each (the access fix of a folder or of a locked part, in this platform's words)
  if (!(listed && serverWithheldOf(reply)?.recovery)) for (const m of [...new Set(cov.notRead.map((p) => p.message).filter(Boolean))]) lines.push({ key: `m${m}`, text: m });
  for (const [i, s] of cov.shownDespite.entries()) {
    const label = s.slot || "A contract figure";
    const phrases = joinAll([...new Set(s.parts.map((x) => partPhrase(x.part)))]);
    const why = s.parts.map((x) => `${partLabel(x.part)}: ${x.why || "the reason the app gave cannot be shown here"}`).join("; ");
    // "shown" only where this screen shows the figure's value; otherwise it says what is true here
    const shown = views.some((v) => v.slotRef === s.factRef && v.current !== null);
    lines.push({ key: `s${i}`, text: shown ? `${label} is shown although ${phrases}: ${why}.` : `What was not read does not withhold ${label}, although ${phrases}: ${why}.` });
  }
  if (!lines.length) return null;
  return (
    <div className="s answer-coverage" role="note" aria-label="What was read for this answer" data-testid="answer-coverage">
      <ul>{lines.map((l) => <li key={l.key}>{l.text}</li>)}</ul>
    </div>
  );
}
const joinAll = (xs: string[]) => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join("; ")}; and ${xs[xs.length - 1]}`);

/** The reply's written answer states the figures in the server's own words. Drawn only when every figure of the answer is shown with its
 *  current value here (the verdict permits it, the client's checks pass, the records are read and none withdraws it); otherwise a figure the
 *  answer withholds would be stated beside it. Then a plain line says why the written answer is not shown, and the figures below say the rest. */
function AnswerText({ text, reply, views }: { text: string; reply: unknown; views: FactView[] }) {
  const res = reply && typeof reply === "object" ? (reply as Record<string, unknown>).resolution : undefined;
  const decisions = res && typeof res === "object" ? (res as Record<string, unknown>).decisions : undefined;
  const figures = views.length > 0 || (Array.isArray(decisions) && decisions.length > 0) || (reply as Record<string, unknown> | null)?.resolved_context !== undefined;
  const allShown = views.length > 0 ? views.every((v) => v.current !== null) : !figures;
  if (allShown) return <>{text}</>;
  return <p className="s" role="note" data-testid="answer-text-withheld">The written answer is not shown: it states figures that are withheld here. The figures and the quoted passages below are what can be shown.</p>;
}

/** One message of a conversation that fails to draw says so; the rest of the conversation stays. */
export class MessageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("a message could not be drawn:", error instanceof Error ? error.message : "unknown"); }
  render() { return this.state.failed ? <p className="s" role="note">This part of the answer could not be shown. Nothing from it is presented as current.</p> : this.props.children; }
}
