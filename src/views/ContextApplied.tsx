import { useEffect, useState } from "react";
import { scopeWords, type AppliedItem, type AppliedView, type ContextEntry, type Conflict } from "../data/context";
import { entryWords, keyDecl, valueWords, type Env } from "./ContextShared";

// What Sidekick will use for one workflow, and why anything was left out. Read-only: the only action is to open an
// entry for editing.
export const REASON_WORDS: Record<string, string> = {
  overridden: "another of your entries is more specific",
  contradicted_by_evidence: "the application's own record says otherwise, and the record wins",
  fact_not_settable: "this is read from the application",
  unknown_key: "not used by this workflow", wrong_kind: "not used by this workflow", scope_not_supported: "not used by this workflow", invalid_value: "not used by this workflow",
};

const said = (x: unknown): string => {
  if (typeof x === "string") return x;
  if (x && typeof x === "object") { const o = x as Record<string, unknown>; return String(o.message ?? o.detail ?? o.why ?? o.summary ?? o.reason ?? ""); }
  return "";
};
function lines(x: unknown, pair: boolean): string[] {
  if (!x) return [];
  if (Array.isArray(x)) {
    return x.map((i) => {
      if (typeof i === "string") return i;
      if (i && typeof i === "object") {
        const o = i as Record<string, unknown>;
        if (pair && (o.key ?? o.term ?? o.word) !== undefined) return `“${valueWords(o.key ?? o.term ?? o.word)}” means “${valueWords(o.value ?? o.meaning)}”`;
        return valueWords(o.text ?? o.value ?? o.title);
      }
      return valueWords(i);
    }).filter(Boolean);
  }
  if (typeof x === "object") return Object.entries(x as Record<string, unknown>).map(([k, v]) => (pair ? `“${k}” means “${valueWords(v)}”` : valueWords(v))).filter(Boolean);
  return [];
}

export function ContextApplied({ env }: { env: Env }) {
  const { decl, api, state } = env;
  const [capability, setCapability] = useState(decl.capabilities[0]?.capability_id ?? "");
  const [appId, setAppId] = useState("");
  const [view, setView] = useState<AppliedView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(state.entries.map((e) => [e.id, e]));

  useEffect(() => {
    if (!capability) return;
    let live = true;
    setError(null);
    api.applied(capability, appId).then((v) => { if (live) setView(v); }).catch((e: Error) => { if (live) { setView(null); setError(e.message); } });
    return () => { live = false; };
  }, [api, capability, appId, state.revision, state.entries.length]);

  const title = (id: string, fallback: string) => { const e = byId.get(id); return e ? entryWords(e, decl).title : fallback; };
  const edit = (id: string) => byId.has(id) ? <button className="btn sm" onClick={() => env.edit(id)} aria-label={`Edit: ${title(id, "this entry")}`}>Edit</button> : null;
  const conflict = (c: Conflict, i: number) => (
    <li key={i}>Your entries disagree about “{keyDecl(decl, c.key)?.description ?? c.key}” {scopeWords(c.level, c.ref, decl).toLowerCase()}:
      <ul>{c.entry_ids.map((id) => <li key={id}>{title(id, "an entry that is no longer here")} {edit(id)}</li>)}</ul></li>
  );
  const shown = (a: AppliedItem) => { const e: ContextEntry | undefined = byId.get(a.entry_id); const w = e ? entryWords(e, decl) : null; return { title: w?.title ?? keyDecl(decl, a.key)?.description ?? a.key, line: w?.line ?? valueWords(a.value) }; };

  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">What Sidekick will use</h2></div><div className="bd">
      <div className="form">
        <label>For this workflow
          <select value={capability} onChange={(e) => setCapability(e.target.value)}>
            {decl.capabilities.map((c) => <option key={c.capability_id} value={c.capability_id}>{c.title}</option>)}
          </select>
        </label>
        <label>In this application (optional)
          <select value={appId} onChange={(e) => setAppId(e.target.value)}>
            <option value="">Any</option>
            {decl.applications.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <div aria-live="polite">
        {error && <p role="alert" className="ctx-err">{error}</p>}
        {!view && !error && <div className="placeholder" role="status">Loading…</div>}
      </div>
      {view && (<>
        <h3 className="ctx-h">Used</h3>
        {view.applied.length === 0 && <div className="placeholder">Nothing of yours changes how this workflow runs.</div>}
        <ul className="ctx-list">{view.applied.map((a) => { const s = shown(a); return (
          <li key={a.entry_id} className="row">
            <div className="grow"><div className="t">{s.title}{s.line && `: ${s.line}`}</div>
              {a.effect && <div className="s">What it does: {a.effect}</div>}
              <div className="s">{scopeWords(a.level ?? "global", a.ref ?? "", decl)}</div></div>
            {edit(a.entry_id)}
          </li>); })}</ul>
        {view.skipped.length > 0 && (<>
          <h3 className="ctx-h">Left out</h3>
          <ul className="ctx-list">{view.skipped.map((s, i) => (
            <li key={`${s.entry_id}-${i}`} className="row">
              <div className="grow"><div className="t">{title(s.entry_id, "An entry that is no longer here")}</div>
                <div className="s">Not used: {REASON_WORDS[s.reason] ?? "not used by this workflow"}.{s.detail ? ` ${s.detail}` : ""}</div></div>
              {edit(s.entry_id)}
            </li>))}</ul>
        </>)}
        {view.conflicts.length > 0 && (<><h3 className="ctx-h">Entries that disagree</h3><ul>{view.conflicts.map(conflict)}</ul></>)}
        {view.discrepancies.length > 0 && (<><h3 className="ctx-h">Differences from the application's own records</h3>
          <ul>{view.discrepancies.map((d, i) => <li key={i}>{said(d) || "Something you wrote differs from what the application's own record says."}</li>)}</ul></>)}
        {lines(view.terms, true).length > 0 && (<><h3 className="ctx-h">Your words in use</h3><ul>{lines(view.terms, true).map((t, i) => <li key={i}>{t}</li>)}</ul></>)}
        {lines(view.objectives, false).length > 0 && (<><h3 className="ctx-h">Your objectives in use</h3><ul>{lines(view.objectives, false).map((t, i) => <li key={i}>{t}</li>)}</ul></>)}
      </>)}
    </div></div>
  );
}
