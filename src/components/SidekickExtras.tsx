import { useState } from "react";
import type { ReplyAppState, ReplyProvenance } from "../data/types";
import type { PendingSnapshot } from "../data/pending";
import { lineStatus, type FactView } from "../data/contractFacts";
import type { AppliedItem, Citation, ContextApi, FollowupContext, FollowupPage, FollowupProposal, FollowupStep } from "../data/context";

// What a Sidekick reply may carry beyond its words, in the installed app: the passages it quoted from the person's own
// documents, and follow-up proposals. All of it is text from the app and is drawn as text.
const humanize = (n: string) => n.replace(/[_.]/g, " ");
const show = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

// What kind of result a reply is. The three kinds differ in words, in shape of the badge (solid, dashed, double outline) and
// in a small label of their own, never by colour alone. A model's reading is never drawn like the other two.
const KIND_MARK: Record<string, string> = { evidence: "Evidence", model_interpretation: "Model's reading", deterministic: "Worked out", app_help: "Built-in help" };

export function ProvenanceBadge({ provenance }: { provenance: ReplyProvenance }) {
  const label = typeof provenance.label === "string" ? provenance.label : "";
  if (!label) return null;
  const known = provenance.class === "evidence" || provenance.class === "model_interpretation" || provenance.class === "deterministic" || provenance.class === "app_help";
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
  const checked = list(provenance.checked), not = list(provenance.not_checked);
  const parts = [checked.length ? `Checked: ${checked.join(", ")}` : "", not.length ? `not checked: ${not.join(", ")}` : ""].filter(Boolean);
  const line = parts.length ? parts.join("; ").replace(/^not checked/, "Not checked") + "." : "";
  return (
    <div className={`sk-prov sk-prov-${known ? provenance.class : "other"}`} role="note" aria-label={`Kind of result: ${label}`}>
      <div className="sk-prov-head">
        {known && <span className="sk-prov-kind">{KIND_MARK[provenance.class]}</span>}
        <span className="sk-prov-label">{label}</span>
      </div>
      {line && <p className="sk-prov-line">{line}</p>}
    </div>
  );
}

/** The rows of a citation's line statuses, read defensively (the server's shape is not trusted). */
function lineRows(c: Citation) {
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) as Record<string, unknown>[] : []);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return arr(c.line_status).flatMap((l) => arr(l.statuses).map((s) => ({ line: str(l.line), slot: str(s.slot), status: str(s.status), note: str(s.note),
    ref: str(s.ref), fact_ref: str(s.fact_ref), resolution_version: str(s.resolution_version) })));
}

/** Each quoted line's status as the screen draws it: from the decision its fact ref and version point to (data/contractFacts.ts). */
function shownRows(c: Citation, facts: FactView[]) {
  return lineRows(c).map((r) => {
    const d = lineStatus(r, facts);
    const label = r.slot || "A figure";
    const note = !d.overridden ? r.note
      : d.status === "unbound" ? `${label}: not bound to a checked figure of this answer; not the current value`
      : d.status === "unreadable" ? `${label}: could not be read; no value is given`
      : d.status === "incomplete" ? `${label}: withheld; no value is given`
      : d.status === "history" ? `${label}: an earlier statement; not currently applicable`
      : RENDERING_VALUE.has(d.status) ? `${label}: ${(LINE_BADGE[d.status] ?? d.status).toLowerCase()}, as the checked decision says`
      : `${label}: ${(LINE_BADGE[d.status] ?? d.status).toLowerCase()}; not the current value`;
    return { line: r.line, status: d.status, note };
  });
}

/** The quotations of a reply. What is quoted from the person's files is drawn here and nowhere else (the reply's own text holds none of it), open, as a
 *  quotation, so that a file that says "nothing is waiting" cannot be taken for the app saying it. A quotation of a figure that is withheld here is
 *  never opened by itself, and its lines are marked withheld. */
export function Citations({ citations, grounded, extractive, modelSelected, facts }: { citations: Citation[]; grounded?: boolean; extractive?: boolean; modelSelected?: boolean;
  /** the figures of the same answer, as the screen decided them */ facts?: FactView[] }) {
  const list = Array.isArray(citations) ? citations.filter((c) => typeof c === "object" && c !== null) : [];
  if (list.length === 0) return null;
  const fs = Array.isArray(facts) ? facts : [];
  return (
    <div className="sk-cites">
      {extractive && <div className="sk-label">Quoted from your documents</div>}
      {extractive && modelSelected && <div className="sk-label">A model you authorized picked these lines (not verified)</div>}
      {grounded && <div className="sk-label">Worded by the model you authorized, from your documents</div>}
      <ol aria-label="Where this comes from">
        {list.map((c, i) => {
          const rows = shownRows(c, fs);
          const withheld = rows.some((r) => r.status === "incomplete" || r.status === "unreadable" || r.status === "unbound");
          return (
            <li key={`${i}:${c.locator}`} data-withheld={withheld || undefined}>
              <span>{typeof c.n === "number" ? `[${c.n}] ` : ""}{String(c.locator ?? "")}</span>
              {c.added_by_app === true && <span className="sk-added" data-testid="added-by-app"> Added by the app: the clause that decides a figure these lines state</span>}
              <details open={!withheld && (extractive === true || c.added_by_app === true)}><summary>{withheld ? "Not a checked current figure: show the passage anyway" : c.excerpt ? "Lines picked from this passage" : "Show the passage"}</summary><blockquote>{String(c.passage ?? "")}</blockquote></details>
              {rows.length > 0 && (
                <ul className="sk-linestatus" aria-label="Status of the quoted lines">
                  {rows.map((r, j) => (
                    <li key={j} data-status={r.status}><span className={`fact-badge fact-${r.status}`}>{LINE_BADGE[r.status] ?? r.status}</span>{" "}
                      {r.line ? `Line ${r.line}: ` : ""}{r.note}</li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const LINE_BADGE: Record<string, string> = { in_force: "In force", deleted: "Deleted", superseded: "Superseded", conditional: "Conditional",
  conflicted: "Conflicting", unresolved: "Unresolved", incomplete: "Withheld", not_stated: "Not checked", unreadable: "Could not be read", unbound: "Unbound", history: "Not currently applicable" };
const RENDERING_VALUE = new Set(["in_force", "deleted"]);

/** When the app read what it says about approvals, and whether the shared store of what waits now disagrees: the reply's own words are never edited. */
export function appStateIsOld(appState: ReplyAppState, pending: Pick<PendingSnapshot, "loaded" | "state" | "count"> & { readAt?: number | null }): boolean {
  if (!(pending.loaded && pending.state !== "unreported")) return false;
  // only a read made AFTER the reply was composed can say the reply is old: an older snapshot disagrees with it only by being behind (the shared poll runs every few seconds)
  if (typeof appState.read_at === "number" && typeof pending.readAt === "number" && pending.readAt / 1000 <= appState.read_at) return false;
  return pending.state !== appState.state || (pending.state === "ok" && pending.count !== appState.count);
}

export function AppStateNote({ appState, pending }: { appState: ReplyAppState; pending: Pick<PendingSnapshot, "loaded" | "state" | "count"> & { readAt?: number | null } }) {
  // the same clock as the app's own sentence ("From this app, at 10:00:00 UTC"): two clocks in one answer would be two statements
  const at = typeof appState.read_at === "number" ? new Date(appState.read_at * 1000).toISOString().slice(11, 19) + " UTC" : "";
  const old = appStateIsOld(appState, pending);
  if (!at && !old) return null;
  return <p className={`sk-asof${old ? " sk-old" : ""}`} role="note" data-testid="app-state-note">{at ? `What the app says about approvals was read at ${at}.` : ""}{old ? " It is out of date: ask again." : ""}</p>;
}

/** a value as a person reads it: numbers with thousands separators, yes and no for booleans, nothing for a whole rule */
function plainValue(v: unknown): string {
  if (typeof v === "number" && Number.isFinite(v)) return v.toLocaleString("en-US", { maximumFractionDigits: 6 });
  if (v === true) return "Yes";
  if (v === false) return "No";
  if (typeof v === "string") return v.trim();
  if (Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null)) return v.map(plainValue).filter(Boolean).join(", ");
  return "";
}

/** The words on one "Shaped by" chip: what it is about, and the value, in plain words. */
export function shapedByWords(a: AppliedItem): string {
  const what = a.label?.trim();
  if (!what) return a.effect || humanize(a.key);        // an app that does not send a label keeps the sentence it sent
  const value = plainValue(a.value);
  return value && !what.includes(value) ? `${what}: ${value}` : what;
}

export function ShapedBy({ context, openEntry }: { context: FollowupContext; openEntry?: (id: string) => void }) {
  const seen = new Set<string>();
  const applied = (context.applied ?? []).map((a) => ({ a, words: shapedByWords(a) })).filter(({ a, words }) => {
    const k = `${a.entry_id}\u0000${words}`;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
  if (applied.length === 0 && !context.reason) return null;
  return (
    <div className="sk-shaped">
      {applied.length > 0 && (
        <ul aria-label="What shaped this">
          {applied.map(({ a, words }) => (
            <li key={`${a.entry_id}|${words}`}>
              <a className="chiplink" href={`#/context/${encodeURIComponent(a.entry_id)}`}
                onClick={(e) => { if (openEntry) { e.preventDefault(); openEntry(a.entry_id); } }}>Shaped by: {words}</a>
            </li>
          ))}
        </ul>
      )}
      {context.reason && <p className="s">{context.reason}</p>}
    </div>
  );
}

/** How many follow-ups are shown when the list was cut, and anything else the app wants the person to know. Shared by the
 *  Sidekick card and any screen that lists follow-ups, so both say the same thing. */
export function FollowupNotice({ page }: { page: FollowupPage }) {
  const notes = (page.notes ?? []).filter((n): n is string => typeof n === "string" && n.trim() !== "");
  const cut = page.truncated === true && typeof page.total === "number" && typeof page.shown === "number";
  if (!cut && notes.length === 0) return null;
  return (
    <div className="sk-notice" role="status">
      {cut && <p className="s">{page.shown} of {page.total} follow-ups shown</p>}
      {notes.map((n, i) => <p key={i} className="s">{n}</p>)}
    </div>
  );
}

/** each reason on its own line, so that sentences are never run together */
function Reasons({ why }: { why: string | string[] | undefined }) {
  const list = (Array.isArray(why) ? why : [why]).filter((x): x is string => typeof x === "string" && x.trim() !== "");
  return <>{list.map((w, i) => <p key={i}>{w}</p>)}</>;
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
              <div className="sk-ack"><Reasons why={step.why} />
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
      {p.skipped ? <Reasons why={p.skipped.why} /> : (
        <ol>{p.steps.map((s, i) => (
          <Step key={s.step_id} n={i + 1} step={s} api={api} busy={busy !== null} outcome={outcomes[s.step_id]?.o} problem={outcomes[s.step_id]?.why} onApply={(a) => void apply(s, a)} />
        ))}</ol>
      )}
    </div>
  );
}

export function Followups({ proposals, api, page }: { proposals: FollowupProposal[]; api: ContextApi | null; page?: FollowupPage }) {
  const notice = page ? <FollowupNotice page={page} /> : null;
  if (proposals.length === 0 && !(page?.notes?.length)) return null;
  return <div className="sk-cards">{notice}{proposals.map((p) => <Card key={p.proposal_id} first={p} api={api} />)}</div>;
}
