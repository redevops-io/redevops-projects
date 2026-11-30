import { useCallback, useEffect, useRef, useState } from "react";
import { codeWords, newKey, vocab, whenWords, type Descriptors, type IntegrationsApi, type Listing, type Receipt, type ReceiptDetail, type TimelineSubject, type TimelineView } from "../../data/integrations";
import { money } from "../../data/uiSchema";
import { Chip, Frame, Unavailable, said, shortLabel, type Go } from "./Frame";

// "What was sent and done": a record of everything Sidekick sent or changed, whoever allowed it, and what happened to each. A message that went out but was
// never confirmed is shown plainly: it can be checked with the provider, and, only when the provider has no trace of it, let go for another try with a reason
// that is kept. Nothing on this screen sends anything, and nothing is ever tried again by itself.
const POLL_MS = 5000;
type Tab = "records" | "timeline";

export function Receipts({ api, item, go, open }: { api: IntegrationsApi; item: string | null; go: Go; open: (i: string | null) => void }) {
  return (
    <Frame api={api} eyebrow="A record of what actually happened" title="What was sent and done">
      {(d, killRev) => {
        if (!d.features.receipts && !d.features.timelines) return <Unavailable what="The record of what was sent and done" />;
        return <Body api={api} d={d} item={item} go={go} open={open} killRev={killRev} />;
      }}
    </Frame>
  );
}

function Body({ api, d, item, go, open, killRev }: { api: IntegrationsApi; d: Descriptors; item: string | null; go: Go; open: (i: string | null) => void; killRev: number }) {
  const tabs: { id: Tab; label: string }[] = [...(d.features.receipts ? [{ id: "records" as const, label: "Sent and done" }] : []), ...(d.features.timelines && d.timelines.length ? [{ id: "timeline" as const, label: "What happened to each one" }] : [])];
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? "records");
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (i: number, e: React.KeyboardEvent) => {
    const to = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : -1;
    if (to < 0) return; e.preventDefault(); setTab(tabs[to].id); refs.current[tabs[to].id]?.focus();
  };
  if (item) return <One api={api} d={d} id={item} back={() => open(null)} go={go} killRev={killRev} />;
  return (
    <>
      {tabs.length > 1 && (
        <div className="tabsrow" role="tablist" aria-label="What was sent and done">
          {tabs.map((t, i) => <button key={t.id} role="tab" id={`rc-tab-${t.id}`} aria-controls={`rc-panel-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} ref={(el) => { refs.current[t.id] = el; }}
            onClick={() => setTab(t.id)} onKeyDown={(e) => move(i, e)}>{t.label}</button>)}
        </div>
      )}
      <div role={tabs.length > 1 ? "tabpanel" : undefined} id={`rc-panel-${tab}`} aria-labelledby={tabs.length > 1 ? `rc-tab-${tab}` : undefined} className="ctx-panel">
        {tab === "records" ? <Records api={api} d={d} open={open} killRev={killRev} /> : <Timelines api={api} d={d} go={go} />}
      </div>
    </>
  );
}

const FILTERS = ["unknown_outcome", "failed", "refused", "pending", "sent", "confirmed"];

function Records({ api, d, open, killRev }: { api: IntegrationsApi; d: Descriptors; open: (i: string | null) => void; killRev: number }) {
  const [list, setList] = useState<Listing<Receipt> | null>(null);
  const [state, setState] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const load = useCallback(() => { api.receipts(state ? { state } : undefined).then((l) => { setList(l); setError(null); }).catch((e) => setError(said(e))); }, [api, state]);
  useEffect(load, [load, killRev]);
  const waiting = (list?.counts?.unknown_outcome ?? 0) + (list?.counts?.pending ?? 0) > 0;
  useEffect(() => {                                 // only while something is not yet settled, and not while the tab is hidden
    if (!waiting) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [waiting, load]);

  async function checkAll() {
    setBusy(true); setMsg(null);
    try { const r = await api.reconcileAll(key.current); key.current = newKey(); const n = Object.keys(r.reconciled).length; setMsg(n === 0 ? "Nothing needed checking." : `Checked ${n} with the provider. Nothing was sent again.`); load(); }
    catch (e) { setError(said(e)); } finally { setBusy(false); }
  }
  const counts = list?.counts ?? {};
  const unknown = counts.unknown_outcome ?? 0;
  return (
    <>
      {unknown > 0 && (
        <div className="card ctx-problem" role="region" aria-label="Not confirmed"><div className="bd">
          <p><strong>{unknown} {unknown === 1 ? "item went out but was" : "items went out but were"} never confirmed.</strong> Nothing will send {unknown === 1 ? "it" : "them"} again by itself. You can ask the provider what happened.</p>
          <div className="actions"><button className="btn pri" disabled={busy} onClick={() => void checkAll()}>Check {unknown === 1 ? "it" : "them all"} with the provider</button></div>
        </div></div>
      )}
      <div role="group" aria-label="Show" className="ctx-chips">
        <button className="chiplink" aria-pressed={state === ""} onClick={() => setState("")}>Everything</button>
        {FILTERS.filter((f) => (counts[f] ?? 0) > 0 || state === f).map((f) => <button key={f} className="chiplink" aria-pressed={state === f} onClick={() => setState(f)}>{vocab(d, "receipt_state", f).label} ({counts[f] ?? 0})</button>)}
      </div>
      <div aria-live="polite">{msg && <p className="ctx-note">{msg}</p>}{error && <div className="ctx-err" role="alert"><p>{error}</p><button className="btn sm" onClick={load}>Try again</button></div>}</div>
      {!list && !error && <div className="placeholder" role="status">Loading…</div>}
      {list && (
        <div className="card"><div className="bd">
          {list.items.length === 0 ? <div className="placeholder">{state ? "Nothing in this group." : "Nothing has been sent or changed yet. When Sidekick sends a message or changes a record, it appears here."}</div> : list.items.map((r) => (
            <div className="row perm-row" key={r.effect_id}>
              <div className="grow">
                <div className="t">{r.title}</div>
                <div className="s">{whenWords(r.created_at)} · {r.authority.label} · through {shortLabel(r.binding.provider_label)}</div>
                <div className="s"><Chip d={d} vocabulary="receipt_state" id={r.state} />{r.code && !["outcome_unknown"].includes(r.code) ? ` ${codeWords(d, r.code).label}` : ""}</div>
              </div>
              <button className="btn sm" onClick={() => open(r.effect_id)} aria-label={`Open: ${r.title}, ${vocab(d, "receipt_state", r.state).label}`}>Open</button>
            </div>
          ))}
        </div></div>
      )}
    </>
  );
}

function One({ api, d, id, back, go, killRev }: { api: IntegrationsApi; d: Descriptors; id: string; back: () => void; go: Go; killRev: number }) {
  const [r, setR] = useState<ReceiptDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const key = useRef(newKey());
  const load = useCallback(() => { api.receipt(id).then((x) => { setR(x); setError(null); }).catch((e) => setError(said(e))); }, [api, id]);
  useEffect(load, [load, killRev]);
  const state = r?.receipt.state;
  useEffect(() => {
    if (state !== "unknown_outcome" && state !== "pending") return;
    const t = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [state, load]);

  async function reconcile() {
    setBusy(true); setMsg(null); setError(null);
    try { const out = await api.reconcile(id, key.current); key.current = newKey(); setR(out); setMsg(out.outcome_words); }
    catch (e) { setError(said(e)); load(); } finally { setBusy(false); }
  }
  async function release() {
    if (reason.trim().length < 3) { setReasonError("Give a reason of a few words; it is kept with the record."); return; }
    setBusy(true); setMsg(null); setError(null); setReasonError(null);
    try { const out = await api.release(id, reason.trim(), key.current); key.current = newKey(); setR(out); setMsg(out.next); setReleasing(false); setReason(""); }
    catch (e) { const f = (e as { fields?: { message: string }[] }).fields; if (f?.length) setReasonError(f[0].message); else setError(said(e)); }
    finally { setBusy(false); }
  }
  const rc = r?.receipt;
  return (
    <>
      <p><button className="btn sm" onClick={back}>All records</button></p>
      <div aria-live="polite">{msg && <p className="ctx-note">{msg}</p>}{error && <div className="ctx-err" role="alert"><p>{error}</p></div>}</div>
      {!rc && !error && <div className="placeholder" role="status">Loading…</div>}
      {rc && (
        <>
          <div><div className="eyebrow">{shortLabel(rc.binding.provider_label)}</div><h2 className="h">{rc.title}</h2></div>
          <p role="status"><Chip d={d} vocabulary="receipt_state" id={rc.state} /> {vocab(d, "receipt_state", rc.state).help}{rc.code && rc.code !== "outcome_unknown" ? ` ${codeWords(d, rc.code).help || codeWords(d, rc.code).label}` : ""}</p>
          {rc.state === "unknown_outcome" && (
            <div className="card ctx-problem"><div className="bd">
              <p>It left, and the provider's answer never came back, so nobody knows whether it arrived. <strong>Nothing will send it again.</strong> Ask the provider what happened.</p>
              <div className="actions"><button className="btn pri" disabled={busy} onClick={() => void reconcile()}>Ask the provider what happened</button></div>
            </div></div>
          )}
          {rc.state === "failed" && rc.code === "absent_at_reconcile" && (
            <div className="card ctx-problem"><div className="bd">
              <p>The provider has no trace of this, so it was probably never sent. If you are sure, you can let it be tried again. <strong>That sends nothing now</strong>: it only lets the workflow ask again, and everything is checked again then.</p>
              {!releasing && <div className="actions"><button className="btn" onClick={() => setReleasing(true)}>Let it be tried again…</button></div>}
              {releasing && (
                <div role="group" aria-label="Let this be tried again" tabIndex={-1} ref={(el) => el?.focus()} className="stopbar-confirm">
                  <div className="sf-field"><label htmlFor="rel-reason">Why is it safe to try again? <span className="sf-req">(required)</span></label>
                    <input id="rel-reason" value={reason} maxLength={200} aria-invalid={reasonError ? true : undefined} aria-describedby={reasonError ? "rel-reason-err" : undefined} onChange={(e) => setReason(e.target.value)} />
                    {reasonError && <div id="rel-reason-err" className="sf-err" role="alert"><p>{reasonError}</p></div>}
                  </div>
                  <div className="actions"><button className="btn pri" disabled={busy} onClick={() => void release()}>Let it be tried again</button><button className="btn" disabled={busy} onClick={() => setReleasing(false)}>Cancel</button></div>
                </div>
              )}
            </div></div>
          )}
          <div className="card"><div className="bd">
            <table className="facts" aria-label="Details"><tbody>
              {rc.recipient && <tr><th scope="row">To</th><td>{rc.recipient}</td></tr>}
              {rc.channel && <tr><th scope="row">By</th><td>{d.channels.find((c) => c.id === rc.channel)?.label ?? rc.channel}</td></tr>}
              <tr><th scope="row">Allowed by</th><td>{rc.authority.kind === "approval" ? "Your approval of exactly this" : rc.authority.label}{rc.authority.kind !== "approval" && <> <button className="btn sm" onClick={() => go("permissions", rc.authority.id)}>Open it</button></>}</td></tr>
              <tr><th scope="row">Through</th><td>{shortLabel(rc.binding.provider_label)}, {rc.binding.mode.replace("_", "-")}</td></tr>
              {rc.cost.amount_minor > 0 && <tr><th scope="row">Cost</th><td>{money(rc.cost.amount_minor, rc.cost.currency)}</td></tr>}
              <tr><th scope="row">Tries</th><td>{rc.attempts}</td></tr>
              {rc.provider_ref && <tr><th scope="row">The provider's reference</th><td>{rc.provider_ref}</td></tr>}
              <tr><th scope="row">When</th><td>{whenWords(rc.created_at)}</td></tr>
            </tbody></table>
          </div></div>
          <div className="card"><div className="hd"><h2 className="eyebrow">What happened, step by step</h2></div><div className="bd">
            {r.trail.length === 0 ? <div className="placeholder">No steps are recorded.</div> : (
              <ol className="ctx-list">{r.trail.map((t) => <li className="row" key={t.seq}><div className="grow"><div className="t">{t.phase.replace(/_/g, " ")}</div><div className="s">{whenWords(t.at)}{t.code && t.code !== "ok" ? ` · ${codeWords(d, t.code).label}` : ""}{t.principal ? ` · ${t.principal.replace("person:", "")}` : ""}</div></div></li>)}</ol>
            )}
          </div></div>
          <details className="card"><summary className="eyebrow">Technical details</summary><div className="bd"><pre className="technical" tabIndex={0}>{JSON.stringify({ effect_id: rc.effect_id, operation: rc.operation, state: rc.state, code: rc.code, entry_point: rc.entry_point }, null, 2)}</pre></div></details>
        </>
      )}
    </>
  );
}

// ---- what happened to each one --------------------------------------------------------------------------------------

function Timelines({ api, d, go }: { api: IntegrationsApi; d: Descriptors; go: Go }) {
  const kinds = d.timelines;
  const [kind, setKind] = useState(kinds[0]?.kind ?? "");
  const [subjects, setSubjects] = useState<TimelineSubject[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [view, setView] = useState<TimelineView | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!kind) return; setSubjects(null); api.timelineSubjects(kind, q || undefined).then((l) => { setSubjects(l.items); setError(null); }).catch((e) => setError(said(e))); }, [api, kind, q]);
  useEffect(() => { if (!picked) { setView(null); return; } api.timeline(kind, picked).then((v) => { setView(v); setError(null); }).catch((e) => setError(said(e))); }, [api, kind, picked]);
  const sub = kinds.find((k) => k.kind === kind)?.subject_label ?? "Item";
  if (picked) {
    return (
      <>
        <p><button className="btn sm" onClick={() => setPicked(null)}>All {kinds.find((k) => k.kind === kind)?.label.toLowerCase()}</button></p>
        {error && <div className="ctx-err" role="alert"><p>{error}</p></div>}
        {!view && !error && <div className="placeholder" role="status">Loading…</div>}
        {view && (
          <>
            <div><div className="eyebrow">{sub}</div><h2 className="h">{view.subject.label}</h2></div>
            <p>{view.subject.state_label}</p>
            {view.subject.summary.length > 0 && <div className="card"><div className="bd"><table className="facts" aria-label="Summary"><tbody>{view.subject.summary.map((s) => <tr key={s.label}><th scope="row">{s.label}</th><td>{s.value}</td></tr>)}</tbody></table></div></div>}
            <div className="card"><div className="hd"><h3 className="eyebrow">In order</h3></div><div className="bd">
              <ol className="ctx-list tl">
                {view.events.map((e) => (
                  <li className={`row tl-${e.tone}`} key={e.seq}>
                    <div className="grow">
                      <div className="t">{e.title}</div>
                      <div className="s">{whenWords(e.at)}</div>
                      {e.detail.map((x) => <div className="s" key={x.label}>{x.label}: {x.value}</div>)}
                    </div>
                    {e.ref?.kind === "receipt" && <button className="btn sm" onClick={() => go("receipts", e.ref!.id)} aria-label={`Open the record: ${e.title}`}>Open the record</button>}
                    {e.ref?.kind === "approval" && <button className="btn sm" onClick={() => go("approvals", `outbound:${e.ref!.id}`)} aria-label={`Open the approval: ${e.title}`}>Open the approval</button>}
                  </li>
                ))}
              </ol>
            </div></div>
          </>
        )}
      </>
    );
  }
  return (
    <>
      {kinds.length > 1 && <label className="sf-field">What to look at<select value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select></label>}
      <label className="sf-field">Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="A name" /></label>
      {error && <div className="ctx-err" role="alert"><p>{error}</p></div>}
      {!subjects && !error && <div className="placeholder" role="status">Loading…</div>}
      {subjects && (
        <div className="card"><div className="bd">
          {subjects.length === 0 ? <div className="placeholder">{q ? "Nothing matches." : `No ${kinds.find((k) => k.kind === kind)?.label.toLowerCase() ?? "items"} yet.`}</div> : subjects.map((s) => (
            <div className="row" key={s.id}><div className="grow"><div className="t">{s.label}</div><div className="s">{s.state_label}{s.updated_at ? ` · ${whenWords(s.updated_at)}` : ""}</div></div>
              <button className="btn sm" onClick={() => setPicked(s.id)} aria-label={`Open what happened to ${s.label}`}>Open</button></div>
          ))}
        </div></div>
      )}
    </>
  );
}
