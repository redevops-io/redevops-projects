import { useCallback, useEffect, useRef, useState } from "react";
import { Pill } from "../components/Pill";
import type { Section } from "../components/Rail";
import { appIdentity } from "../data/appIdentity";
import {
  RUN_WORDS, STAGE_WORDS, safeUrl, WorkflowError,
  type Candidate, type Preview, type Run, type WorkflowTemplate, type WorkflowTemplatesApi,
} from "../data/workflowTemplates";

// Ready-to-run workflows across the connected applications. A run proposes; every change waits on the Approvals screen as one
// request per stage, is done once and read back from the application. Nothing on this screen approves anything.

const APP_NAMES: Record<string, string> = { twenty: "Twenty (CRM)", chatwoot: "Chatwoot (support)", erpnext: "ERPNext", lago: "Lago (billing)", listmonk: "Listmonk (lists)" };
const appName = (a: string) => APP_NAMES[a] ?? a;
const MODEL_WORDS = { none: "No model is used: the text is written from your context", optional: "A model is optional", required: "Needs a model" };
const listed = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
const FINAL = new Set(["completed", "completed_with_problems", "stopped", "needs_attention", "duplicate", "cancelled"]);

function words(e: unknown): string {
  return e instanceof WorkflowError || e instanceof Error ? e.message : "That did not work.";
}

function text(v: unknown): string {
  if (v === null || v === undefined) return "";
  return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
}

// next to the disabled buttons: what to connect, and that a sample run then uses only the sample records in those apps (it never runs without them)
function notReadyWords(t: WorkflowTemplate): string {
  const apps = t.missing.length ? t.missing : t.needs.filter((n) => n.required && !n.connected).map((n) => n.app);
  const hint = typeof t.sample_hint === "string" && t.sample_hint.trim() ? t.sample_hint.trim() : "records whose address is under an example domain";
  const where = apps.length > 1 ? "those apps" : "that app";
  return apps.length
    ? `Connect ${listed(apps.map(appName))} to run this. "Run with sample data" then runs only on the sample records in ${where}: ${hint}.`
    : `Connect the apps this needs. "Run with sample data" then runs only on the sample records in them: ${hint}.`;
}

function Link({ url, children }: { url?: string; children: React.ReactNode }) {
  const safe = safeUrl(url);
  return safe ? <a href={safe} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>;
}

function RunView({ run, go, onCancel }: { run: Run; go: (s: Section) => void; onCancel?: () => void }) {
  const waiting = run.state === "waiting_approval";
  return (
    <div className="card" data-run-id={run.run_id} aria-label={`Run of ${run.title}`}>
      <div className="hd">
        <span className="eyebrow">{run.title} · {text(run.subject?.label)}{run.sample ? " · sample data" : ""}</span>
        <span style={{ marginLeft: "auto" }}><Pill tone={run.state === "completed" ? "ok" : waiting ? "warn" : FINAL.has(run.state) && run.state !== "cancelled" ? "bad" : "mut"}>
          {RUN_WORDS[run.state] ?? run.state}</Pill></span>
      </div>
      <div className="bd">
        {run.note ? <div className="s">{run.note}</div> : null}
        {run.stages.map((st) => (
          <div className="row" key={st.stage}>
            <div className="grow">
              <div className="t">{st.title}{st.separation_of_duties ? " · approved by another person" : ""}</div>
              <div className="s">{STAGE_WORDS[st.state] ?? st.state}{st.result?.note ? `: ${text(st.result.note)}` : ""}</div>
              {st.result?.read_back ? <div className="s">Read back: {text(st.result.read_back)}</div> : null}
              {st.result?.decided_by ? <div className="s">Decided by {text(st.result.decided_by)}</div> : null}
              {st.links.length ? (
                <div className="s">See it in the app:{" "}
                  {st.links.map((l, i) => <span key={i}>{i ? " · " : ""}<Link url={l.url}>{appName(l.app)}: {l.label}</Link></span>)}
                </div>
              ) : null}
            </div>
            {st.state === "waiting_approval" ? <button className="btn sm pri" onClick={() => go("approvals")}>Open Approvals</button> : null}
          </div>
        ))}
        {waiting && onCancel ? <button className="btn sm" onClick={onCancel}>Cancel this run</button> : null}
      </div>
    </div>
  );
}

function PreviewView({ p }: { p: Preview }) {
  return (
    <div data-testid="workflow-preview">
      <div className="eyebrow" style={{ marginTop: 8 }}>What it read</div>
      <div className="kv">
        {p.facts.map((f, i) => [
          <span className="k" key={`k${i}`}>{appName(f.app)} · {f.label}</span>,
          <span key={`v${i}`}><Link url={f.link}>{text(f.value)}</Link></span>,
        ])}
      </div>
      {p.context.length ? (
        <>
          <div className="eyebrow" style={{ marginTop: 8 }}>Your context it used</div>
          <div className="kv">
            {p.context.map((c, i) => [
              <span className="k" key={`ck${i}`}>{c.key}</span>,
              <span key={`cv${i}`}>{c.value === null || c.value === undefined ? "not set" : text(c.value)}{c.entry === "default" ? " (default)" : ""}</span>,
            ])}
          </div>
        </>
      ) : null}
      {p.draft?.text ? (
        <>
          <div className="eyebrow" style={{ marginTop: 8 }}>Draft</div>
          <pre className="s" style={{ whiteSpace: "pre-wrap" }}>{p.draft.text}</pre>
        </>
      ) : null}
      {p.stages.map((st) => (
        <div className="s" key={st.stage}>
          Approval: <strong>{st.title}</strong>{st.separation_of_duties ? " (another person must approve it)" : ""}
        </div>
      ))}
      {p.notes.map((n, i) => <div className="s" key={`n${i}`}>Note: {n}</div>)}
      {p.blocked.map((b, i) => <div className="s" role="alert" key={`b${i}`}>Not possible: {b}</div>)}
    </div>
  );
}

function Launcher({ api, t, sample, onLaunched, onClose }: {
  api: WorkflowTemplatesApi; t: WorkflowTemplate; sample: boolean; onLaunched: (r: Run) => void; onClose: () => void;
}) {
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setCands(null); setError("");
    api.candidates(t.id, sample).then((c) => { if (!live) return; setCands(c); setChosen(c[0]?.id ?? ""); })
      .catch((e) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [api, t.id, sample]);

  useEffect(() => {
    let live = true;
    setPreview(null);
    if (!chosen) return;
    api.preview(t.id, chosen).then((p) => { if (live) setPreview(p); }).catch((e) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [api, t.id, chosen]);

  const launch = async () => {
    if (!preview) return;
    setBusy(true); setError("");
    try { onLaunched(await api.launch(t.id, chosen, preview.digest, sample)); }
    catch (e) { setError(words(e)); }
    finally { setBusy(false); }
  };

  return (
    <div data-testid="workflow-launcher" style={{ marginTop: 8 }}>
      <div className="eyebrow">{sample ? "Run with sample data" : "Run"} · {t.subject}</div>
      {cands === null && !error ? <div className="placeholder" role="status">Looking for records…</div> : null}
      {cands && cands.length === 0 ? <div className="s">{sample ? `No sample record was found (${t.sample_hint ?? "records under an example domain"}).` : "No record is waiting for this workflow."}</div> : null}
      {cands && cands.length ? (
        <label className="s">Record{" "}
          <select value={chosen} onChange={(e) => setChosen(e.target.value)} aria-label="Record to run on">
            {cands.map((c) => <option key={c.id} value={c.id}>{c.label}{c.detail ? ` — ${c.detail}` : ""}</option>)}
          </select>
        </label>
      ) : null}
      {preview ? <PreviewView p={preview} /> : chosen && !error ? <div className="placeholder" role="status">Reading the applications…</div> : null}
      {error ? <div className="s" role="alert">{error}</div> : null}
      <div className="row">
        <button className="btn sm pri" disabled={!preview || !preview.can_launch || busy} onClick={() => void launch()}>Launch</button>
        <button className="btn sm" onClick={onClose}>Close</button>
        <span className="s">Launching proposes the changes above; each one waits on the Approvals screen.</span>
      </div>
    </div>
  );
}

export function WorkflowTemplates({ api, go }: { api: WorkflowTemplatesApi; go: (s: Section) => void }) {
  const [templates, setTemplates] = useState<WorkflowTemplate[] | null | undefined>(undefined);
  const [runs, setRuns] = useState<Run[]>([]);
  const [open, setOpen] = useState<{ id: string; sample: boolean } | null>(null);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const t = await api.templates();
      setTemplates(t);
      if (t) setRuns(await api.runs());
      setError("");
    } catch (e) { setError(words(e)); setTemplates((x) => x ?? null); }
  }, [api]);

  useEffect(() => { void load(); }, [load]);
  // a run waiting for approval is followed until it ends (reading the runs changes nothing: each open one is refreshed, then read)
  useEffect(() => {
    const open = runs.filter((r) => !FINAL.has(r.state));
    if (!open.length) return;
    timer.current = setTimeout(() => {
      void Promise.all(open.map((r) => api.refresh(r.run_id).catch(() => undefined)))
        .then(() => api.runs()).then(setRuns).catch(() => undefined);
    }, 3000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [api, runs]);

  if (templates === undefined) return <div className="placeholder" role="status">Loading the workflow templates…</div>;
  if (templates === null) return error ? <div className="s" role="alert">The workflow templates could not be loaded: {error}</div> : null;

  return (
    <>
      <div>
        <div className="eyebrow">Ready to run across your applications</div>
        <h2 className="h" style={{ fontSize: 20 }}>Workflow templates</h2>
        <div className="s">Each change a run proposes waits on the Approvals screen, is done once, and is read back from the application.</div>
        {appIdentity.installed ? null : <div className="s" data-tenant-note>On a hosted deployment, workflows serve that deployment's own tenant and its people only.</div>}
      </div>
      {error ? <div className="s" role="alert">{error}</div> : null}
      {/* the installed app is one person: a template that needs a second approver is not offered there at all */}
      {templates.filter((t) => !(appIdentity.installed && t.availability === "team_only")).map((t) => {
        const isOpen = open?.id === t.id;
        const teamOnly = t.availability === "team_only";
        return (
          <div className="card" key={t.id} data-template-id={t.id}>
            <div className="hd"><span className="eyebrow">{t.title}</span>
              <span style={{ marginLeft: "auto" }}><Pill tone={t.ready ? "ok" : "mut"}>{teamOnly ? "Team deployments" : t.ready ? "Ready" : `Connect ${t.missing.map(appName).join(", ")}`}</Pill></span></div>
            <div className="bd">
              <div className="t">{t.title}</div>
              <div className="s">{t.summary}</div>
              <div className="row" style={{ flexWrap: "wrap" }}>
                {t.needs.map((n) => (
                  <Pill key={n.app} tone={n.connected ? "ok" : n.required ? "warn" : "mut"}>
                    {appName(n.app)}{n.required ? "" : " (optional)"}{n.connected ? "" : " · not connected"}
                  </Pill>
                ))}
                <span className="s">{MODEL_WORDS[t.model?.need] ?? ""}</span>
                {t.steps.some((s) => s.separation_of_duties) ? <span className="s">Approved by a different person than the one who runs it.</span> : null}
              </div>
              {t.problems?.length ? t.problems.map((p, i) => <div className="s" role="note" key={i}>{p}</div>) : null}
              {teamOnly ? (
                <div className="s" data-team-only>
                  <strong>{t.unavailable_title || "Needs a second approver \u2014 available on team deployments"}</strong>
                  <div>{t.unavailable_why || "Another person must approve this change, and on this app you are the only person."}</div>
                </div>
              ) : isOpen ? (
                <Launcher api={api} t={t} sample={open!.sample}
                  onLaunched={(r) => { setOpen(null); setRuns((xs) => [r, ...xs.filter((x) => x.run_id !== r.run_id)]); }}
                  onClose={() => setOpen(null)} />
              ) : open ? null : (
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <button className="btn sm" disabled={!t.ready} aria-describedby={t.ready ? undefined : `not-ready-${t.id}`} onClick={() => setOpen({ id: t.id, sample: true })}>Run with sample data</button>
                  <button className="btn sm pri" disabled={!t.ready} aria-describedby={t.ready ? undefined : `not-ready-${t.id}`} onClick={() => setOpen({ id: t.id, sample: false })}>Run</button>
                  {!t.ready ? <button className="btn sm" onClick={() => go("apps")}>Connect apps</button> : null}
                  {!t.ready ? <span className="s" id={`not-ready-${t.id}`} data-not-ready>{notReadyWords(t)}</span> : null}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {runs.length ? (
        <>
          <div className="eyebrow">Recent runs</div>
          {runs.map((r) => (
            <RunView key={r.run_id} run={r} go={go}
              onCancel={() => void api.cancel(r.run_id).then((x) => setRuns((xs) => xs.map((y) => (y.run_id === x.run_id ? x : y)))).catch((e) => setError(words(e)))} />
          ))}
        </>
      ) : null}
    </>
  );
}
