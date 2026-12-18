import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bars, DataTable, Funnel, Matrix, SeriesTable, Stacked, StatTile, TimeSeries, exact, safeHref } from "../components/charts";
import { Pill } from "../components/Pill";
import type { Section } from "../components/Rail";
import { classifyConnectionError, type DataClient } from "../data/client";
import type { DashAction, DashCatalog, NotOffered, DashDrill, DashFilters, DashLayout, DashPanel, DashRow, DashSource, DashView, Dashboard, MatrixRow } from "../data/dashboards";
import type { Health } from "../data/types";
import { approvalItemOf, askedBy, cardNamed, cannotTell, namesApproval } from "../data/pending";
import { usePending } from "../hooks/usePending";
import { PendingNotice } from "../components/PendingNotice";

// Dashboards — analytical projections the runtime computed over what is connected. This view decides nothing: every
// number, status, freshness and "not known" is rendered as the runtime sent it; a click on a number lists the records
// behind it, and an action hands the finding to Sidekick, Today or the owning product's own governed route.

const SRC_TONE: Record<string, Health> = { ok: "ok", stale: "warn", unavailable: "bad", not_connected: "mut", unauthorized: "mut", gated: "mut" };
const SRC_WORD: Record<string, string> = { ok: "", stale: "stale", unavailable: "not answering", not_connected: "not connected", unauthorized: "no access", gated: "not enabled" };
const RANGES = [7, 30, 90];
const LS_LAYOUT = "redevops.dash.layout.";
const LS_LAST = "redevops.dash.last";

function ago(now: number, at: number): string {
  if (!at) return "";
  const s = Math.max(0, Math.round(now - at));
  return s < 90 ? "just now" : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
}
function when(at: number): string {
  return at ? new Date(at * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—";
}
function readLayout(id: string): DashLayout {
  try { return JSON.parse(localStorage.getItem(LS_LAYOUT + id) || "{}") as DashLayout; } catch { return {}; }
}
function writeLayout(id: string, l: DashLayout) {
  try { localStorage.setItem(LS_LAYOUT + id, JSON.stringify(l)); } catch { /* a convenience only */ }
}
function arrange(panels: DashPanel[], l: DashLayout): DashPanel[] {
  const order = l.order ?? [];
  const rank = (p: DashPanel) => { const i = order.indexOf(p.id); return i < 0 ? order.length + panels.indexOf(p) : i; };
  return [...panels].sort((a, b) => rank(a) - rank(b));
}

export interface DashboardsProps {
  client: DataClient;
  go: (s: Section, item?: string) => void;
  ask: (text: string, send: boolean, objectRef?: string) => void;
  initial?: string | null;
  onContext?: (objectRef: string | undefined, project: string) => void;
}

export function Dashboards({ client, go, ask, initial, onContext }: DashboardsProps) {
  const [catalog, setCatalog] = useState<DashCatalog | null>(null);
  const [problem, setProblem] = useState<string>("");
  const [unavailOpen, setUnavailOpen] = useState(0);   // the "more dashboards" link opens the explanation at the bottom (a new key each time)
  // A deep link (or the dashboard used last) is asked for AT ONCE, next to the catalogue, not after it: the first number on the
  // page used to wait for two requests in a row. If the catalogue then says it is not offered here, the selection moves on.
  const [id, setId] = useState<string>(() => {
    if (initial) return initial;
    try { return localStorage.getItem(LS_LAST) || ""; } catch { return ""; }
  });
  const [filters, setFilters] = useState<DashFilters>({ days: 30 });
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [views, setViews] = useState<DashView[]>([]);
  const [viewId, setViewId] = useState("");
  const [layout, setLayout] = useState<DashLayout>({});
  const [customize, setCustomize] = useState(false);
  const [tables, setTables] = useState<Record<string, boolean>>({});
  const [drill, setDrill] = useState<{ key: string; label: string } | null>(null);
  const [notice, setNotice] = useState("");
  const seq = useRef(0);
  // "Waiting for a person" comes from the same pending state as the menu badge: what is on screen is read again when that changes.
  const { pending, store } = usePending();
  const [catalogTry, setCatalogTry] = useState(0);

  useEffect(() => {
    let live = true;
    client.getDashboardCatalog().then((c) => {
      if (!live) return;
      setCatalog(c);
      let last = "";
      try { last = localStorage.getItem(LS_LAST) || ""; } catch { /* ignore */ }
      const want = [initial, last].find((x) => x && c.dashboards.some((d) => d.id === x));
      setId(want || c.dashboards[0]?.id || "");
    }).catch((e) => { if (live) setProblem(classifyConnectionError(e).kind === "incompatible" ? "This deployment does not provide dashboards yet. Update the runtime, then reconnect." : classifyConnectionError(e).title); });
    return () => { live = false; };
  }, [client, catalogTry]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (initial && catalog?.dashboards.some((d) => d.id === initial)) setId(initial); }, [initial, catalog]);

  // switching dashboard: its remembered layout, its saved views, and the default view if there is one
  useEffect(() => {
    if (!id) return;
    let live = true;
    setLayout(readLayout(id)); setViewId(""); setDrill(null); setCustomize(false);
    try { localStorage.setItem(LS_LAST, id); } catch { /* ignore */ }
    client.listDashboardViews(id).then((v) => {
      if (!live) return;
      setViews(v);
      const def = v.find((x) => x.is_default);
      if (def) { setViewId(def.id); setFilters({ days: 30, ...def.filters }); setLayout(def.layout ?? {}); }
    }).catch(() => { if (live) setViews([]); });
    return () => { live = false; };
  }, [client, id]);

  const load = useCallback((fresh = false) => {
    if (!id) return;
    const mine = ++seq.current;
    setLoading(true);
    client.getDashboard(id, filters, fresh).then((d) => { if (mine === seq.current) { setDash(d); setProblem(""); } })
      .catch((e) => { if (mine === seq.current) { const p = classifyConnectionError(e); setDash(null); setProblem(p.kind === "unauthenticated" ? "You do not have access to this dashboard or project." : p.title); } })
      .finally(() => { if (mine === seq.current) setLoading(false); });
  }, [client, id, filters]);
  useEffect(() => { load(); }, [load]);
  const seenRev = useRef(pending.rev);
  useEffect(() => { if (pending.rev !== seenRev.current) { seenRev.current = pending.rev; load(); } }, [pending.rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  // a dashboard (or the catalogue) that could not be read is asked for again at the app's next reading, until it answers
  const seenRead = useRef(pending.readAt);
  useEffect(() => {
    if (pending.readAt === seenRead.current) return;
    seenRead.current = pending.readAt;
    if (!problem || loading) return;
    if (!catalog) setCatalogTry((n) => n + 1); else load();
  }, [pending.readAt]);                                       // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { onContext?.(id ? `dashboard:${id}${drill ? `#${drill.key}` : ""}` : undefined, filters.project ?? ""); }, [id, drill, filters.project]); // eslint-disable-line react-hooks/exhaustive-deps

  const setF = (patch: DashFilters) => { setFilters((f) => ({ ...f, ...patch })); setViewId(""); };
  const pick = (next: string) => { setId(next); go("dashboards", next); };
  const changeLayout = (l: DashLayout) => { setLayout(l); if (id) writeLayout(id, l); setViewId(""); };
  const openDrill = (key: string, label: string) => setDrill({ key, label });

  const panels = useMemo(() => (dash ? arrange(dash.panels, layout) : []), [dash, layout]);
  const hidden = new Set(layout.hidden ?? []);
  const move = (pid: string, by: number) => {
    const ids = panels.map((p) => p.id), i = ids.indexOf(pid), j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    changeLayout({ ...layout, order: ids });
  };
  const toggleHidden = (pid: string) => changeLayout({ ...layout, hidden: hidden.has(pid) ? [...hidden].filter((x) => x !== pid) : [...hidden, pid] });

  async function saveView() {
    const current = views.find((v) => v.id === viewId);
    const name = window.prompt("Name this view", current?.name ?? "");
    if (!name || !name.trim()) return;
    try {
      const v = await client.saveDashboardView({ id: current && current.name === name.trim() ? current.id : undefined, name, dashboard: id, filters, layout, is_default: current?.is_default ?? false });
      setViews((all) => [...all.filter((x) => x.id !== v.id), v].sort((a, b) => a.name.localeCompare(b.name)));
      setViewId(v.id); setNotice(`Saved “${v.name}”.`);
    } catch (e) { setNotice((e as Error).message || "The view could not be saved."); }
  }
  async function makeDefault() {
    const v = views.find((x) => x.id === viewId);
    if (!v) return;
    try {
      const out = await client.saveDashboardView({ id: v.id, name: v.name, dashboard: v.dashboard, filters: v.filters, layout: v.layout, is_default: !v.is_default });
      setViews((all) => all.map((x) => (x.id === out.id ? out : out.is_default ? { ...x, is_default: false } : x)));
      setNotice(out.is_default ? `“${out.name}” opens by default.` : `“${out.name}” is no longer the default.`);
    } catch (e) { setNotice((e as Error).message || "The view could not be changed."); }
  }
  async function removeView() {
    const v = views.find((x) => x.id === viewId);
    if (!v || !window.confirm(`Delete the view “${v.name}”?`)) return;
    try {
      await client.deleteDashboardView(v.id);
      setViews((all) => all.filter((x) => x.id !== v.id)); setViewId(""); setNotice(`Deleted “${v.name}”.`);
    } catch (e) { setNotice((e as Error).message || "The view could not be deleted."); }
  }
  function applyView(vid: string) {
    setViewId(vid);
    const v = views.find((x) => x.id === vid);
    if (v) { setFilters({ days: 30, ...v.filters }); setLayout(v.layout ?? {}); }
  }

  if (problem && !catalog) return <section className="content"><h1 className="h">Dashboards</h1><div className="card"><div className="bd dash-empty"><span role="alert">{problem}</span><div className="s">So the dashboards cannot tell what is waiting.</div><div className="actions"><button className="btn sm" onClick={() => { setProblem(""); setCatalogTry((n) => n + 1); void store?.refresh(); }}>Try again</button></div></div></div></section>;
  if (!catalog) return <section className="content"><div className="placeholder" role="status">Loading dashboards…</div></section>;
  if (catalog.dashboards.length === 0) {
    return (
      <section className="content">
        <div><div className="eyebrow">Dashboards</div><h1 className="h">Nothing to chart yet</h1></div>
        <div className="card"><div className="bd dash-empty">
          {catalog.access.scoped ? "You have not been given access to any dashboard on this deployment." : "A dashboard appears as soon as the application it reads is connected."}
          <div><button className="btn pri" onClick={() => go("apps")}>Open Connections</button></div>
        </div></div>
        <Unavailable list={catalog.not_connected} open go={go} />
      </section>
    );
  }

  const entry = catalog.dashboards.find((d) => d.id === id);
  const projectName = filters.project ? catalog.projects.find((p) => p.id === filters.project)?.name ?? filters.project : "";
  const sample = dash?.sources.some((s) => s.basis === "sample");

  return (
    <section className="content dash">
      <div className="dash-head">
        <div>
          <div className="eyebrow">{projectName ? `Project · ${projectName}` : `Portfolio · ${catalog.projects.length} project${catalog.projects.length === 1 ? "" : "s"}`}</div>
          <h1 className="h">{entry?.title ?? "Dashboards"}</h1>
          {dash?.summary ? <p className="dash-sum">{dash.summary}</p> : entry ? <p className="dash-sum">{entry.about}</p> : null}
          <MoreDashboards list={catalog.not_connected} onOpen={() => { setUnavailOpen((n) => n + 1); requestAnimationFrame(() => document.getElementById("dash-unavailable")?.scrollIntoView?.({ block: "start" })); }} />
        </div>
        <div className="dash-tools">
          <button className="btn sm" onClick={() => ask(`Explain the ${entry?.title ?? "current"} dashboard: what stands out and what should I do first?`, true, `dashboard:${id}`)}>Ask Sidekick</button>
          <button className="btn sm" onClick={() => load(true)} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
        </div>
      </div>

      <PendingNotice pending={pending} onRetry={() => { load(); void store?.refresh(); }} />

      <div className="dash-tabs" role="tablist" aria-label="Dashboards">
        {catalog.dashboards.map((d) => (
          <button key={d.id} role="tab" aria-selected={d.id === id} onClick={() => pick(d.id)} title={d.about}>{d.title}</button>
        ))}
      </div>

      <form className="dash-filters" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
        <label>Project
          <select aria-label="Project" value={filters.project ?? ""} onChange={(e) => setF({ project: e.target.value })}>
            <option value="">All projects</option>
            {catalog.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Range
          <select aria-label="Range" value={String(filters.days ?? 30)} onChange={(e) => setF({ days: Number(e.target.value), since: undefined, until: undefined })}>
            {RANGES.map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </label>
        {(["product", "environment", "platform"] as const).map((k) => (dash?.facets[k]?.length || filters[k]) ? (
          <label key={k}>{k[0].toUpperCase() + k.slice(1)}
            <select aria-label={k[0].toUpperCase() + k.slice(1)} value={filters[k] ?? ""} onChange={(e) => setF({ [k]: e.target.value })}>
              <option value="">All</option>
              {[...new Set([...(dash?.facets[k] ?? []), ...(filters[k] ? [filters[k] as string] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        ) : null)}
        <span className="grow" />
        <label>View
          <select value={viewId} onChange={(e) => applyView(e.target.value)} aria-label="Saved view">
            <option value="">{views.length ? "Unsaved view" : "No saved views"}</option>
            {views.map((v) => <option key={v.id} value={v.id}>{v.name}{v.is_default ? " (default)" : ""}</option>)}
          </select>
        </label>
        <button type="button" className="btn sm" onClick={() => void saveView()}>Save view</button>
        {viewId && <button type="button" className="btn sm" onClick={() => void makeDefault()}>{views.find((v) => v.id === viewId)?.is_default ? "Unset default" : "Make default"}</button>}
        {viewId && <button type="button" className="btn sm" onClick={() => void removeView()}>Delete</button>}
        <button type="button" className="btn sm" aria-pressed={customize} onClick={() => setCustomize((c) => !c)}>{customize ? "Done" : "Customize"}</button>
      </form>
      <div className="sr" role="status" aria-live="polite">{notice}</div>
      {notice && <div className="dash-notice" aria-hidden="true">{notice}</div>}

      {!dash && !problem && <div className="dash-skeleton" role="status">Loading {entry?.title ?? "dashboard"}…</div>}
      {dash && (
        <div className="dash-sources" role="group" aria-label="Data sources">
          {dash.sources.map((s) => <SourceChip key={s.id} s={s} now={dash.generated_at} />)}
          {sample && <span className="pill mut"><span className="dot" />Example data</span>}
          {dash.advanced.filter((a) => safeHref(a.url)).map((a) => <a key={a.url} className="chiplink" href={a.url} target="_blank" rel="noreferrer noopener">{a.label} ↗</a>)}
        </div>
      )}
      {dash?.withheld.partial && <div className="dash-banner">{dash.withheld.detail}</div>}
      {problem && <div className="dash-banner bad"><span role="alert">{problem}</span> <button className="btn sm" onClick={() => { load(); void store?.refresh(); }}>Try again</button></div>}
      {dash?.empty && <div className="card"><div className="bd dash-empty">{dash.empty}{dash.sources.filter((s) => s.remedy).map((s) => <div key={s.id} className="s">{s.label}: {s.remedy}</div>)}</div></div>}

      {dash && cannotTell(pending) && <div className="dash-banner" role="status">Any number below about what waits for a person was read earlier or cannot be confirmed: it may be out of date.</div>}
      {dash && (
        <div className="dash-grid" aria-busy={loading}>
          {panels.filter((p) => customize || !hidden.has(p.id)).map((p, i) => (
            <PanelCard key={p.id} p={p} dash={dash} onDrill={openDrill} asTable={!!tables[p.id]} onTable={() => setTables((t) => ({ ...t, [p.id]: !t[p.id] }))}
              customize={customize} hidden={hidden.has(p.id)} onHide={() => toggleHidden(p.id)} onUp={i > 0 ? () => move(p.id, -1) : undefined}
              onDown={i < panels.length - 1 ? () => move(p.id, 1) : undefined} />
          ))}
        </div>
      )}
      {!customize && hidden.size > 0 && dash && <div className="demoflag">{hidden.size} panel{hidden.size === 1 ? "" : "s"} hidden in this view · <button className="linkish" onClick={() => setCustomize(true)}>Customize</button></div>}
      <Unavailable key={unavailOpen} list={catalog.not_connected} open={unavailOpen > 0} go={go} />
      {!catalog.history.durable && <div className="demoflag">History is kept in memory on this deployment and starts again after a restart.</div>}

      {drill && dash && <DrillDrawer client={client} dashboard={dash} at={drill} filters={filters} onClose={() => setDrill(null)} go={go} ask={ask} />}
    </section>
  );
}

function SourceChip({ s, now }: { s: DashSource; now: number }) {
  const word = SRC_WORD[s.state];
  const fresh = s.state === "ok" || s.state === "stale" ? ago(now, s.observed_at) : "";
  return (
    <span className="srcchip" title={[s.detail, s.remedy].filter(Boolean).join(" — ") || `${s.records} record(s) read`}>
      <Pill tone={SRC_TONE[s.state] ?? "mut"}>{s.label}{word ? ` · ${word}` : ""}{fresh ? ` · read ${fresh}` : ""}</Pill>
    </span>
  );
}

function PanelCard({ p, dash, onDrill, asTable, onTable, customize, hidden, onHide, onUp, onDown }: {
  p: DashPanel; dash: Dashboard; onDrill: (key: string, label: string) => void; asTable: boolean; onTable: () => void;
  customize: boolean; hidden: boolean; onHide: () => void; onUp?: () => void; onDown?: () => void;
}) {
  const down = p.sources.map((sid) => dash.sources.find((s) => s.id === sid)).filter((s): s is DashSource => !!s && s.state !== "ok");
  const chartable = p.kind === "timeseries" || p.kind === "stacked";
  let body;
  if (p.empty) body = <div className="dash-empty">{p.empty}</div>;
  else if (p.kind === "stats") body = <div className="stats">{p.metrics.map((m) => <StatTile key={m.id} m={m} onDrill={onDrill} />)}</div>;
  else if (asTable && chartable) body = <SeriesTable x={p.x} series={p.series} />;
  else if (p.kind === "timeseries") body = <TimeSeries x={p.x} series={p.series} unit={p.unit} />;
  else if (p.kind === "stacked") body = <Stacked x={p.x} series={p.series} onDrill={onDrill} />;
  else if (p.kind === "bars") body = <Bars items={p.items} unit={p.unit} onDrill={onDrill} />;
  else if (p.kind === "funnel") body = <Funnel items={p.items} onDrill={onDrill} />;
  else if (p.kind === "matrix") body = <Matrix columns={p.columns} rows={p.rows as MatrixRow[]} onDrill={onDrill} />;
  else body = <DataTable columns={p.columns} rows={p.rows as DashRow[]} onDrill={onDrill} />;
  return (
    <div className={`card panel span${p.span} ${hidden ? "is-hidden" : ""}`} data-panel={p.id}>
      <div className="hd">
        <h2 className="ptitle">{p.title}</h2>
        {down.map((s) => <Pill key={s.id} tone={SRC_TONE[s.state] ?? "mut"}>{s.label} {SRC_WORD[s.state]}</Pill>)}
        <span className="grow" />
        {chartable && !p.empty && !customize && <button className="btn sm" aria-pressed={asTable} onClick={onTable}>{asTable ? "Chart" : "Table"}</button>}
        {customize && (
          <span className="ptools">
            <button className="btn sm" onClick={onUp} disabled={!onUp} aria-label={`Move ${p.title} earlier`}>↑</button>
            <button className="btn sm" onClick={onDown} disabled={!onDown} aria-label={`Move ${p.title} later`}>↓</button>
            <button className="btn sm" onClick={onHide}>{hidden ? "Show" : "Hide"}</button>
          </span>
        )}
      </div>
      <div className="bd">{body}{p.note && <p className="pnote">{p.note}</p>}</div>
    </div>
  );
}

function DrillDrawer({ client, dashboard, at, filters, onClose, go, ask }: {
  client: DataClient; dashboard: Dashboard; at: { key: string; label: string }; filters: DashFilters; onClose: () => void;
  go: (s: Section, item?: string) => void; ask: (text: string, send: boolean, objectRef?: string) => void;
}) {
  const [data, setData] = useState<DashDrill | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const { pending, desktop } = usePending();
  const opened = useRef("");

  useEffect(() => {
    let live = true;
    const what = JSON.stringify([dashboard.id, at.key, filters]);
    // another list starts empty; the same list read again (what waits changed) stays on screen until the new one arrives
    if (opened.current !== what) { opened.current = what; setData(null); setMsg(""); }
    setErr("");
    client.getDashboardDrill(dashboard.id, at.key, filters).then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setErr(classifyConnectionError(e).kind === "unavailable" ? "The runtime is not answering." : (e as Error).message || "These records could not be read."); });
    return () => { live = false; };
  }, [client, dashboard.id, at.key, filters, pending.rev]);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(a: DashAction) {
    if (a.kind === "sidekick") { ask(a.prompt ?? "", a.send !== false, a.ref); return; }
    if (a.kind === "navigate") { go((a.section ?? "today") as Section); return; }
    setBusy(a.label); setMsg("");
    try {
      if (a.kind === "track") { await client.trackDashboardFinding(dashboard.id, at.key, filters); setMsg("Added to your intake in Today. Nothing was sent or changed."); }
      else if (a.kind === "product") {
        if (!window.confirm(a.confirm ?? `${a.label}?`)) return;
        await client.runDashboardAction(a);
        setMsg(`${a.label}: requested. It appears in Today and Missions as the product records it.`);
      }
    } catch (e) {
      const p = classifyConnectionError(e);
      setMsg(p.kind === "unauthenticated" ? "This is a person's decision: sign in to Projects with an account the product knows, then try again." : (e as Error).message || p.title);
    } finally { setBusy(""); }
  }

  const cols = data?.columns ?? [];
  return (
    <>
      <div className="backdrop open" onClick={onClose} />
      <aside className="drill" role="dialog" aria-modal="true" aria-label={`Records: ${data?.title ?? at.label}`}>
        <div className="hd">
          <div><div className="eyebrow">{dashboard.title} · records</div><h2 className="ptitle">{data?.title ?? at.label}</h2></div>
          <button ref={closeRef} className="x" onClick={onClose} aria-label="Close records">✕</button>
        </div>
        <div className="body">
          <PendingNotice pending={pending} />
          {err && <div className="dash-banner bad" role="alert">{err}</div>}
          {!data && !err && <div className="placeholder" role="status">Loading records…</div>}
          {data && (
            <>
              <p className="dsum"><b className="tnum">{cannotTell(pending) ? "?" : data.total}</b> record{data.total === 1 && !cannotTell(pending) ? "" : "s"}{data.truncated ? ` (showing the latest ${data.records.length})` : ""}. {data.note}</p>
              <div className="dash-sources" role="group" aria-label="Sources of these records">{data.sources.map((s) => <SourceChip key={s.id} s={s} now={data.generated_at} />)}</div>
              <div className="dactions">
                {data.actions.map((a) => <button key={a.label} className={`btn sm ${a.kind === "product" ? "pri" : ""}`} disabled={!!busy} title={a.detail ?? ""} onClick={() => void run(a)}>{busy === a.label ? "Working…" : a.label}</button>)}
              </div>
              <div role="status" aria-live="polite" className={msg ? "dash-notice" : "sr"}>{msg}</div>
              {data.records.length === 0 ? <div className="dash-empty">{cannotTell(pending) ? "No record can be listed right now, which does not mean there is none." : "No record is behind this number."}</div> : (
                <div className="tablewrap" tabIndex={0} role="region" aria-label="Records, scrolls sideways">
                  <table className="dtable">
                    <thead><tr><th scope="col">Record</th><th scope="col">Status</th>{cols.map((c) => <th key={c} scope="col">{c.replace(/_/g, " ")}</th>)}<th scope="col">When</th><th scope="col">Source</th><th scope="col"><span className="sr">Open</span></th></tr></thead>
                    <tbody>
                      {data.records.map((r) => (
                        <tr key={`${r.source}:${r.id}`}>
                          <td>{r.title || r.id}{cardNamed([r.ref], pending.cards) ? <div className="s">asked by {askedBy(cardNamed([r.ref], pending.cards)!)}</div> : null}</td>
                          <td>{r.status.replace(/_/g, " ").toLowerCase() || "—"}</td>
                          {cols.map((c) => { const v = r.fields[c]; return <td key={c}>{v === null || v === undefined || v === "" ? "—" : typeof v === "number" ? exact(v) : String(v)}</td>; })}
                          <td className="tnum">{when(r.at)}</td>
                          <td className="mono ref">{r.ref}</td>
                          <td className="r">{desktop && namesApproval([r.ref])
                            ? <button className="btn sm" aria-label={`Open in Approvals: ${r.title || r.id}${cardNamed([r.ref], pending.cards) ? `, asked by ${askedBy(cardNamed([r.ref], pending.cards)!)}` : ""}`} onClick={() => go("approvals", approvalItemOf([r.ref], pending.cards) ?? undefined)}>Open in Approvals</button>
                            : safeHref(r.url) ? <a href={safeHref(r.url)} target="_blank" rel="noreferrer noopener" aria-label={`Open ${r.title || r.id} in its application`}>Open ↗</a> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}

/** The dashboards this deployment does not offer: for each, why it is missing, which application(s) it needs, and how each is
 *  enabled, in the server's own words. A line of titles ("3 more dashboards appear when their applications are connected")
 *  told a person that something was missing and nothing about what to do. */
/** Under the header (audit TF-6): how many more dashboards there are, leading to the explanation at the bottom of the page. */
export function MoreDashboards({ list, onOpen }: { list: NotOffered[]; onOpen: () => void }) {
  if (list.length === 0) return null;
  const can = list.filter((d) => !d.needs || d.needs.length === 0 || d.needs.some((n) => n.can_enable !== false)).length;
  const words = can > 0 ? `${can} more dashboard${can === 1 ? "" : "s"} can be enabled` : `${list.length} dashboard${list.length === 1 ? " is" : "s are"} not available here`;
  return <button type="button" className="linklike dash-more" onClick={onOpen}>{words} →</button>;
}

export function Unavailable({ list, open = false, go }: { list: NotOffered[]; open?: boolean; go?: (s: Section) => void }) {
  if (list.length === 0) return null;
  return (
    <details className="card unavail" id="dash-unavailable" open={open}>
      <summary className="unavail-sum">{list.length} dashboard{list.length === 1 ? " is" : "s are"} not available here — why, and how to enable {list.length === 1 ? "it" : "them"}</summary>
      <ul className="unavail-list" aria-label="Dashboards that are not available here">
        {list.map((d) => (
          <li key={d.id}>
            <h3 className="unavail-t">{d.title}</h3>
            {d.about && <p className="s">{d.about}</p>}
            <p><b>Why it is not shown:</b> {d.why || "The application it reads is not connected on this deployment."}</p>
            {d.needs && d.needs.length > 0 ? (
              <>
                <p><b>{d.needs.length === 1 ? "It needs:" : "It needs one of:"}</b></p>
                <ul className="connectlist">
                  {d.needs.map((n) => (
                    <li key={n.id}><b>{n.label}</b>{n.detail ? ` — ${n.detail}` : ""}
                      {n.remedy ? <><br /><span className="unavail-how"><b>{n.can_enable === false ? "In this app:" : "To enable it:"}</b> {n.remedy}</span></> : null}
                      {go && n.connect_app ? <><br /><button className="btn sm" onClick={() => go("apps")}>Open Connections › Apps to connect {n.label}</button></> : null}
                      {go && !n.connect_app && n.connect_screen === "sources" ? <><br /><button className="btn sm" onClick={() => go("sources")}>Open Connections › Data sources</button></> : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : <p><b>It needs:</b> {d.connect.join(" or ")}. Connect it under Connections.</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}
