import { useCallback, useEffect, useRef, useState } from "react";
import { Pill } from "../components/Pill";
import type { Section } from "../components/Rail";
import type { Health, ProjectOverview, RuntimeModel, SourceHealthState, WorkflowState } from "../data/types";
import { askedBy, cardNamed, cannotTell, insteadOfNothing } from "../data/pending";
import { lastRead } from "../data/when";
import { destinationOfItem, openAt, type Go } from "../data/destinations";
import { usePending } from "../hooks/usePending";
import { deployment } from "../data/deployment";
import { SetupChecklist, type SetupReads } from "../components/SetupChecklist";
import type { Egress } from "../data/context";
import { runtimeModelPill } from "../data/modelStatus";
import { storeClosed, useModelStatusRefresh } from "../hooks/useModelStatusRefresh";

const WF_TONE: Record<WorkflowState, "run" | "mut"> = { active: "run", scheduled: "run", paused: "mut" };
const SRC_TONE: Record<SourceHealthState, Health> = { healthy: "ok", degraded: "warn", stale: "warn", error: "bad" };

// "Needs you" is the server's list, read again while this screen stays open (App). It is a number only when what waits is known: while the
// app cannot tell, or while the list could not be read again, it is "?" and the card says why, never "0".
function NeedsYou({ data, failed, go, retry }: { data: ProjectOverview; failed: boolean; go: Go; retry?: () => void }) {
  const { pending, desktop, store } = usePending();
  const approvals = desktop !== null;
  const rows = data.attention.filter((a) => a.kind !== "unavailable");
  const state = data.attention.find((a) => a.kind === "unavailable");      // not a thing to decide: the server saying it cannot tell
  const words = cannotTell(pending);
  const unknown = words !== null || failed || state !== undefined;
  const instead = insteadOfNothing(pending, failed);
  const why = words ? `${words.headline}. ${words.detail}` : failed ? "I cannot tell right now what needs you: this could not be read again. I am still trying." : state ? state.title : "";
  return (
    <div className="card" data-testid="needs-you">
      <div className="hd"><Pill tone="warn">Needs you</Pill><span className="eyebrow" style={{ marginLeft: "auto" }}>{unknown ? "?" : rows.length}</span></div>
      <div className="bd">
        {unknown && (
          <div className="banner warn" role="status">{why}{rows.length ? " What is listed below may be out of date." : ""}
            {approvals && <> <button className="btn sm" onClick={() => go("approvals")}>Open Approvals</button></>}
            {" "}<button className="btn sm" onClick={() => { retry?.(); void store?.refresh(); }}>Try again</button></div>
        )}
        {!unknown && rows.length === 0 && <div className="placeholder">{instead ? instead.text : "Nothing needs you right now."}</div>}
        {rows.map((a) => {
          const isApproval = a.kind === "approval";
          const dest = destinationOfItem(a, pending.cards, approvals, "attention") ?? { section: "attention" as Section };
          const card = isApproval ? cardNamed([a.id, ...(a.source_refs ?? [])], pending.cards) : undefined;
          return (
            <div className="row wrap" key={a.id}>
              <div className="grow"><div className="t">{a.title}</div><div className="s">{a.reason}{card ? ` · asked by ${askedBy(card)}` : ""}</div></div>
              {card?.requires_dismissal && <Pill tone="bad">Needs dismissal</Pill>}
              {(failed || (isApproval && pending.state === "stale")) && <Pill tone="mut">Last known</Pill>}
              <button className="btn sm pri" aria-label={isApproval ? `${a.available_actions[0] ?? "Review"}: ${a.title}` : undefined} onClick={() => openAt(go, dest)}>
                {a.available_actions[0] ?? "Review"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// A model row has the same pill as Settings › Models for the same problem (data/modelStatus runtimeModelPill): from the installed app's
// model status where it can be read, else from the row. That status is read again when the page is returned to and, while the app's
// credential store is closed, every few seconds (B8-01 N-L1); when it changes, the Summary is read again so the row's words follow.
const statusKey = (e: Egress) => JSON.stringify([e.selected ?? e.serving ?? null, e.answering ?? null, e.credentials?.available ?? null,
  e.endpoints.map((x) => [x.id, x.selected ?? null, x.usable ?? null, x.problem ?? null])]);

function useStackEgress(read: (() => Promise<Egress>) | undefined, changed?: () => void): Egress | null {
  const [eg, setEg] = useState<Egress | null>(null);
  const seen = useRef<string | null>(null);
  const after = useRef(changed);
  after.current = changed;
  const load = useCallback(async () => {
    if (!read) return;
    let e: Egress;
    try { e = await read(); } catch { setEg(null); return; }      // not read: the rows say what they say
    const k = statusKey(e);
    if (seen.current !== null && seen.current !== k) after.current?.();
    seen.current = k;
    setEg(e);
  }, [read]);
  useEffect(() => { if (read && !deployment.sample) void load(); }, [load, read]);
  useModelStatusRefresh(read && !deployment.sample ? load : null, storeClosed(eg));
  return eg;
}

function StackModels({ models, egress, retry, go }: { models: RuntimeModel[]; egress?: () => Promise<Egress>; retry?: () => void; go: Go }) {
  const eg = useStackEgress(egress, retry);
  return (
    <div>
      <div className="eyebrow">Models</div>
      {models.length === 0 ? <Empty block text="No model is set up yet" link="Set up a model" onClick={() => go("settings", "models")} /> : null}
      {models.map((m) => { const r = runtimeModelPill(m, eg); return (
        <div className="row" key={m.name}><span className="grow"><span className="t">{m.name}</span>{r.why && <span className="s"> {r.why}</span>}</span><Pill tone={r.tone}>{r.label}</Pill></div>); })}
    </div>
  );
}

// An empty line says what to do about it and leads there (audit TF-1).
function Empty({ text, link, onClick, block = false }: { text: string; link: string; onClick: () => void; block?: boolean }) {
  const body = <>{text}. <button type="button" className="linklike" onClick={onClick}>{link}</button></>;
  return block ? <div className="s">{body}</div> : <span className="s">{body}</span>;
}

export function Overview({ data, failed = false, readAt = null, retry, go, setup }: { data: ProjectOverview; failed?: boolean; readAt?: number | null; retry?: () => void; go: Go; setup?: SetupReads }) {
  return (
    <section className="content">
      <div><div className="eyebrow">{data.project.name} · {failed ? `may be out of date, ${lastRead(readAt)}` : "live"}</div>
        <h1 className="h">What's happening across the whole Project</h1></div>
      {setup && <SetupChecklist reads={setup} go={go} where="summary" />}

      <div className="grid2">
        <NeedsYou data={data} failed={failed} retry={retry} go={go} />

        <div className="card">
          <div className="hd"><span className="eyebrow">Active missions</span>
            <span style={{ marginLeft: "auto" }}><Pill tone="run">{data.missions.filter((m) => m.state === "running").length} running</Pill></span></div>
          <div className="bd">
            {data.missions.filter((m) => m.state !== "completed").slice(0, 3).map((m) => (
              <div className="row" key={m.id}>
                <div className="grow"><div className="t">{m.title}</div><div className="s">{m.workflow}</div></div>
                {m.state === "needs" ? <Pill tone="warn">Approval</Pill> : <span className="s tnum">{m.progress}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <div className="hd"><span className="eyebrow">Workflows</span><button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => go("workflows")}>Open</button></div>
          <div className="bd">
            {data.workflows.map((w) => (
              <div className="row" key={w.id}>
                <div className="grow"><div className="t">{w.name}</div><div className="s">{w.runsNote}</div></div>
                <Pill tone={WF_TONE[w.state]}>{w.state[0].toUpperCase() + w.state.slice(1)}</Pill>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="hd"><span className="eyebrow">Discovery</span><button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => go("discovery")}>Open</button></div>
          <div className="bd">
            {data.discovery.slice(0, 2).map((d) => (
              <div className="row" key={d.id}>
                <div className="grow"><div className="t">{d.title}</div><div className="s">{d.detail}</div></div>
                {d.needsReview ? <Pill tone="warn">Review</Pill> : <Pill tone="mut">Noted</Pill>}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="hd"><span className="eyebrow">Connected apps</span><button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => go("apps")}>Manage</button></div>
        <div className="bd">
          <div className="row" style={{ flexWrap: "wrap" }}>
            {data.apps.length === 0 ? <Empty text="No app is connected yet" link="Connect an app" onClick={() => go("apps")} /> : null}
            {data.apps.map((a) => (
              <Pill key={a.provider} tone={a.health}>{a.display_name}{a.health === "mut" ? " · not connected" : ""}</Pill>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="hd"><span className="eyebrow">Context sources</span><button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => go("sources")}>Manage</button></div>
        <div className="bd">
          {data.sources.length === 0 ? <Empty block text="Nothing is connected for context yet" link="Add a data source" onClick={() => go("sources")} /> : null}
          {data.sources.map((s) => (
            <div className="row" key={s.source_id}>
              <div className="grow"><div className="t">{s.name}</div><div className="s">{s.location}</div></div>
              <Pill tone={SRC_TONE[s.health.state]}>{s.health.detail}</Pill>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="hd"><span className="eyebrow">Your stack</span></div>
        <div className="bd">
          <div className="stackgrid">
            <div>
              <div className="eyebrow">Apps</div>
              {data.runtime.apps.length === 0 ? <Empty block text="None connected yet" link="Connect an app" onClick={() => go("apps")} /> : null}
              {data.runtime.apps.map((a) => <div className="row" key={a.name}><span className="grow t">{a.name}</span><Pill tone={a.state}>{a.state === "ok" ? "Connected" : a.state === "warn" ? "Attention" : "—"}</Pill></div>)}
            </div>
            <div>
              <div className="eyebrow">Context</div>
              {data.runtime.sources.length === 0 ? <Empty block text="None connected yet" link="Add a data source" onClick={() => go("sources")} /> : null}
              {data.runtime.sources.map((s) => <div className="row" key={s.name}><span className="grow t">{s.name}</span><Pill tone={s.state}>{s.state === "ok" ? "Ready" : "Stale"}</Pill></div>)}
            </div>
            <StackModels models={data.runtime.models} egress={setup?.egress} retry={retry} go={go} />
            <div>
              <div className="eyebrow">Services</div>
              {data.runtime.runtimes.length === 0 ? <div className="s">None reported</div> : null}
              {data.runtime.runtimes.map((r) => <div className="row" key={r.name}><span className="grow t">{r.name}</span><Pill tone={r.state}>{r.detail}</Pill></div>)}
            </div>
          </div>
        </div>
      </div>

      {deployment.sample ? <div className="demoflag">Overview composes projections across Missions · Workflows · Discovery · Apps · Sources · Runtime health — example data via the mock Projects API client.</div> : null}
    </section>
  );
}
