import { useCallback, useEffect, useRef, useState } from "react";
import type { DataClient } from "../data/client";
import { KIND_GROUPS, scopeWords, type Conflict, type ContextApi, type ContextEntry, type ContextState, type Declarations } from "../data/context";
import { ContextApplied } from "./ContextApplied";
import { ContextForm } from "./ContextForm";
import { ContextPack } from "./ContextPack";
import { StructuredContext } from "./ContextStructured";
import type { ContextKeySchema, IntegrationsApi } from "../data/integrations";
import { ContextDanger, ContextEndpoints, ContextPlaces } from "./ContextPlaces";
import { ContextRules } from "./ContextRules";
import { SOURCE_WORDS, entryWords, keyDecl, type Env } from "./ContextShared";

// "Your context": what Sidekick knows about how a person works, written for the person. Only in the installed app.
const TABS = [
  { id: "know", label: "What Sidekick knows" },
  { id: "form", label: "Add or edit" },
  { id: "flows", label: "Workflows you define" },
  { id: "used", label: "What Sidekick will use" },
  { id: "pack", label: "Import and export" },
  { id: "places", label: "Your folders" },
  { id: "egress", label: "Where your words may go" },
  { id: "danger", label: "Remove everything" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const PROBLEM_WORDS: Record<string, string> = {
  corrupt: "Your saved context is damaged, so Sidekick is not using any of it.",
  newer_version: "Your saved context was written by a newer version of this app, so this version cannot use it. Update the app to read it again.",
  unreadable: "Your saved context cannot be read, so Sidekick is not using any of it.",
};

export function Context({ api, client, item, open, integrations }: { api: ContextApi; client: DataClient; item: string | null; open: (item: string | null) => void; integrations?: IntegrationsApi }) {
  const [state, setState] = useState<ContextState | null>(null);
  const [decl, setDecl] = useState<Declarations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(item ? "form" : "know");
  const [editId, setEditId] = useState<string | null>(item);
  const [schemas, setSchemas] = useState<ContextKeySchema[]>([]);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const reload = useCallback(async () => {
    try { setState(await api.state()); setError(null); } catch (e) { setError((e as Error).message); }
  }, [api]);
  useEffect(() => {
    void reload();
    api.declarations().then(setDecl).catch((e: Error) => setError(e.message));
  }, [api, reload]);
  useEffect(() => { if (item) { setEditId(item); setTab("form"); } }, [item]);
  useEffect(() => { if (integrations) integrations.contextSchemas().then(setSchemas).catch(() => setSchemas([])); }, [integrations]);      // forms for settings with several parts; none offered when the app sends none

  if (!state || !decl) return <section className="content">{error ? <p role="alert">{error}</p> : <div className="placeholder" role="status">Loading…</div>}</section>;

  const locked = state.state === "corrupt" || state.state === "newer_version" || state.state === "unreadable";
  const env: Env = {
    api, decl, state, locked, reload,
    edit: (id, to) => { setEditId(id); setTab((to as Tab) ?? "form"); if (id) open(id); else open(null); },
    schemas: Object.fromEntries(schemas.map((s) => [s.key, s])),
  };
  const editing = editId ? state.entries.find((e) => e.id === editId) ?? null : null;
  // a workflow of the person's own is edited where workflows are built
  const here: Tab = tab === "form" && editing?.key === "followup.rules" ? "flows" : tab;

  const move = (i: number, e: React.KeyboardEvent) => {
    const to = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault(); setTab(TABS[to].id); refs.current[TABS[to].id]?.focus();
  };

  return (
    <section className="content">
      <div><div className="eyebrow">Kept on this computer, never sent anywhere</div><h1 className="h">Your context</h1></div>
      <p className="s ctx-where">{state.storage_note} {state.location && <>Saved in: <span className="ctx-path">{state.location}</span></>}</p>
      {error && <p role="alert" className="ctx-err">{error}</p>}
      {locked && <Unusable env={env} />}
      <div className="tabsrow" role="tablist" aria-label="Your context">
        {TABS.map((t, i) => (
          <button key={t.id} role="tab" id={`ctx-tab-${t.id}`} aria-controls={`ctx-panel-${t.id}`} aria-selected={here === t.id} tabIndex={here === t.id ? 0 : -1}
            ref={(el) => { refs.current[t.id] = el; }} onClick={() => setTab(t.id)} onKeyDown={(e) => move(i, e)}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`ctx-panel-${here}`} aria-labelledby={`ctx-tab-${here}`} className="ctx-panel">
        {here === "know" && <Knows env={env} />}
        {here === "form" && (
          <>
            {editId && !editing && <p role="alert" className="ctx-err">That entry is not here any more.</p>}
            {integrations && editing && schemas.some((x) => x.key === editing.key && x.editable && x.value.type === "object")
              ? <StructuredContext key={editing.id} env={env} integrations={integrations} schemas={schemas} editing={editing} onDone={() => env.edit(null, "know")} />
              : <ContextForm key={editing?.id ?? "new"} env={env} editing={editing} onDone={() => env.edit(null, "know")} />}
            {integrations && !editing && schemas.some((x) => x.editable && x.value.type === "object") && <StructuredContext env={env} integrations={integrations} schemas={schemas} editing={null} onDone={() => env.edit(null, "know")} />}
          </>
        )}
        {here === "flows" && <ContextRules key={editing?.key === "followup.rules" ? editing.id : "new"} env={env} editing={editing} onDone={() => env.edit(null, "flows")} />}
        {here === "used" && <ContextApplied env={env} />}
        {here === "pack" && <ContextPack env={env} toList={() => setTab("know")} />}
        {here === "places" && <ContextPlaces api={api} client={client} knowledge={state.knowledge} />}
        {here === "egress" && <ContextEndpoints api={api} />}
        {here === "danger" && <ContextDanger env={env} />}
      </div>
    </section>
  );
}

function Unusable({ env }: { env: Env }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function again() {
    setError(null);
    try { await env.api.recover(); setAsking(false); await env.reload(); } catch (e) { setError((e as Error).message); }
  }
  return (
    <div className="card ctx-problem" role="alert"><div className="bd">
      <p><strong>{PROBLEM_WORDS[env.state.state] ?? "Your saved context cannot be used."}</strong></p>
      {env.state.detail && <p className="s">{env.state.detail}</p>}
      <p>Until this is settled you can look, but not change anything here.</p>
      {asking ? (
        <p role="group" aria-label="Start again?">Starting again sets the saved file aside and begins with nothing. Your entries in it are no longer used.{" "}
          <button className="btn sm pri" onClick={() => void again()}>Yes, start again</button>{" "}
          <button className="btn sm" onClick={() => setAsking(false)}>Keep it as it is</button></p>
      ) : <button className="btn" onClick={() => setAsking(true)}>Start again</button>}
      {error && <p className="ctx-err">{error}</p>}
    </div></div>
  );
}

function Knows({ env }: { env: Env }) {
  const { state, decl, api, locked } = env;
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const byId = new Map(state.entries.map((e) => [e.id, e]));

  async function run(f: () => Promise<unknown>) {
    setError(null);
    try { await f(); await env.reload(); } catch (e) { setError((e as Error).message); }
  }
  const toggle = (e: ContextEntry) => run(() => api.setEnabled(e.id, !e.enabled));
  const remove = (e: ContextEntry) => { setDeleting(null); return run(() => api.remove(e.id)); };
  const keepOnly = (c: Conflict, keep: string) => run(async () => { for (const id of c.entry_ids) if (id !== keep) await api.setEnabled(id, false); });

  const card = (e: ContextEntry) => { const w = entryWords(e, decl, env.schemas); return (
    <>
      <div className="t">{w.title}</div>
      {w.line && <div className="s">{w.line}</div>}
      {w.effect && <div className="s">What it does: {w.effect}</div>}
      <div className="s">{scopeWords(e.level, e.ref, decl)}{SOURCE_WORDS[e.source] ? ` · ${SOURCE_WORDS[e.source]}` : ""}</div>
    </>); };

  return (
    <div className="ctx-stack">
      <p className="s">{state.entries.length} of {state.limit} entries.</p>
      <div aria-live="polite">{error && <p role="alert" className="ctx-err">{error}</p>}</div>
      {state.conflicts.length > 0 && (
        <div className="card ctx-problem" role="region" aria-label="Entries that disagree"><div className="hd"><h2 className="eyebrow">Some of your entries disagree</h2></div><div className="bd">
          <p>Sidekick cannot follow both. Choose the one to keep; the others are switched off.</p>
          {state.conflicts.map((c, i) => (
            <div key={i} className="ctx-clash">
              <p className="t">About “{keyDecl(decl, c.key)?.description ?? c.key.replace(/[_.]/g, " ")}” {scopeWords(c.level, c.ref, decl).toLowerCase()}</p>
              <div className="ctx-side">{c.entry_ids.map((id) => { const e = byId.get(id); return e ? (
                <div className="ctx-opt" key={id}>{card(e)}
                  <button className="btn sm pri" disabled={locked} aria-label={`Keep this one: ${entryWords(e, decl, env.schemas).title} ${entryWords(e, decl, env.schemas).line}`} onClick={() => void keepOnly(c, id)}>Keep this one</button></div>) : null; })}</div>
            </div>
          ))}
        </div></div>
      )}
      {KIND_GROUPS.map((g) => {
        const list = state.entries.filter((e) => e.kind === g.kind);
        return (
          <div className="card" key={g.kind}><div className="hd"><h2 className="eyebrow">{g.title}</h2></div><div className="bd">
            {list.length === 0 && <div className="placeholder">{g.empty}</div>}
            {list.map((e) => {
              const title = entryWords(e, decl, env.schemas).title;
              return (
                <div className="row ctx-entry" key={e.id}>
                  <div className="grow">{card(e)}</div>
                  <label className="ctx-switch">
                    <input type="checkbox" role="switch" checked={e.enabled} disabled={locked} aria-label={`Use: ${title}`} onChange={() => void toggle(e)} />
                    <span>{e.enabled ? "On" : "Off"}</span>
                  </label>
                  <button className="btn sm" disabled={locked} aria-label={`Edit: ${title}`} onClick={() => env.edit(e.id)}>Edit</button>
                  {deleting === e.id ? (
                    <span role="group" aria-label={`Delete ${title}?`}>
                      <span className="s">This cannot be undone.</span>{" "}
                      <button className="btn sm pri" onClick={() => void remove(e)}>Delete now</button>{" "}
                      <button className="btn sm" onClick={() => setDeleting(null)}>Keep</button>
                    </span>
                  ) : <button className="btn sm" disabled={locked} aria-label={`Delete: ${title}`} onClick={() => setDeleting(e.id)}>Delete</button>}
                </div>
              );
            })}
          </div></div>
        );
      })}
    </div>
  );
}
