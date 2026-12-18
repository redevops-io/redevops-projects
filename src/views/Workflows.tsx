import { useCallback, useState } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import { Pill } from "../components/Pill";
import type { WorkflowSummary, WorkflowState } from "../data/types";
import { deployment } from "../data/deployment";
import { defaultWorkflowTemplatesApi, type WorkflowTemplatesApi } from "../data/workflowTemplates";
import { WorkflowTemplates } from "./WorkflowTemplates";

const DEFAULT_TEMPLATES_API = defaultWorkflowTemplatesApi();

const STATE_PILL: Record<WorkflowState, { tone: "run" | "mut"; label: string }> = {
  active: { tone: "run", label: "Active" },
  scheduled: { tone: "run", label: "Scheduled" },
  paused: { tone: "mut", label: "Paused" },
};

const DETAIL_TABS = ["Overview", "Steps", "Apps", "Sources", "Policy", "Schedule", "Runs"] as const;

// A logical step list rendered as a flowline of nodes joined by arrows. The nodes are the
// logical intent; the Mission plan resolves them to physical providers at run time.
function Flowline({ steps }: { steps: string[] }) {
  return (
    <div className="flowline">
      {steps.map((s, i) => (
        <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className="n">{s}</span>
          {i < steps.length - 1 ? <span className="ar">→</span> : null}
        </span>
      ))}
    </div>
  );
}

const RECENT_RUNS: { id: string; note: string; tone: "warn" | "ok"; label: string }[] = [
  { id: "#4821", note: "Refund Sarah Chen · $129", tone: "warn", label: "Waiting approval" },
  { id: "#4818", note: "Refund Marcus Lee · $54", tone: "ok", label: "Completed" },
  { id: "#4805", note: "Refund Dana Okafor · $312", tone: "ok", label: "Completed" },
];

const APP_PILLS: { name: string; tone: "ok" | "run" }[] = [
  { name: "WhatsApp", tone: "run" },
  { name: "HubSpot", tone: "ok" },
  { name: "Slack", tone: "ok" },
  { name: "Polar", tone: "ok" },
];

// Evidence this pattern reads (doc §15). apps = actions · sources = evidence.
const SOURCE_PILLS: { name: string; tone: "ok" | "warn" }[] = [
  { name: "Customer policy docs", tone: "ok" },
  { name: "HubSpot customer history", tone: "ok" },
  { name: "Support Postgres", tone: "ok" },
];

export function Workflows({ client, go, templatesApi = DEFAULT_TEMPLATES_API }: { client: DataClient; go: (s: Section) => void; templatesApi?: WorkflowTemplatesApi | null }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(() => client.getWorkflows(deployment.projectId), [client]);
  const { data: workflows, error: loadError, failed: loadFailed, reload: reloadIt } = useLiveRead<WorkflowSummary[]>(readIt, tick);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof DETAIL_TABS)[number]>("Overview");

  // the ready-to-run templates (where the app has them) are offered whether or not the saved patterns below could be read
  const templates = templatesApi ? <WorkflowTemplates api={templatesApi} go={go} /> : null;

  if (!workflows) {
    return <section className="content">{templates}{loadFailed ? <CouldNotLoad what="the workflows" meaning="so nothing is shown here, which does not mean there is nothing" error={loadError} onRetry={() => void reloadIt()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
  }

  const selected = selectedId ? workflows.find((w) => w.id === selectedId) ?? null : null;

  if (selected) {
    const isRefund = selected.id === "refund";
    return (
      <section className="content">
        <div>
          <button className="btn sm" onClick={() => { setSelectedId(null); setTab("Overview"); }}>← Workflows</button>
        </div>
        <div>
          <div className="eyebrow">Workflow</div>
          <h1 className="h">{selected.name}</h1>
        </div>

        <div className="tabsrow" role="tablist">
          {DETAIL_TABS.map((t) => (
            <button role="tab" key={t} aria-selected={t === tab} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>

        {tab === "Overview" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">What this pattern does</span></div>
            <div className="bd">
              <p className="s">
                This is a reusable operating pattern — a logical sequence of intents. The planner
                resolves each step to physical providers when a Mission runs it, so the pattern
                stays stable while the Runtime chooses execution.
              </p>
              <Flowline steps={selected.steps} />
              <div className="s" style={{ marginTop: 8 }}>
                Logical intent above; the Mission plan resolves it physically — see a Mission's Graph / EXPLAIN.
              </div>
            </div>
          </div>
        )}

        {tab === "Steps" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">Steps</span></div>
            <div className="bd">
              <ul className="steps-trace">
                {selected.steps.map((s, i) => (
                  <li key={i}>
                    <span className="mk done">✓</span>
                    <span className="grow">{s}</span>
                  </li>
                ))}
              </ul>
              {isRefund && (
                <div className="kv">
                  <span className="k">capability</span><span className="mono">billing.refund.execute</span>
                  <span className="k">provider</span><span>Stripe</span>
                  <span className="k">authority</span><span>tier 4 · approval required</span>
                  <span className="k">verification</span><span>re-read the refund after execution</span>
                  <span className="k">retry policy</span><span>none — money-moving step, fail closed</span>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "Apps" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">Apps this workflow recruits</span></div>
            <div className="bd">
              <div className="row" style={{ flexWrap: "wrap" }}>
                {deployment.sample ? APP_PILLS.map((a) => <Pill key={a.name} tone={a.tone}>{a.name}</Pill>) : null}
              </div>
              <div className="s" style={{ marginTop: 8 }}>{deployment.sample ? "Illustrative — the planner recruits providers by capability." : "The planner recruits providers by capability when the workflow runs; none is recorded for it yet."}</div>
            </div>
          </div>
        )}

        {tab === "Sources" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">Evidence this workflow reads</span></div>
            <div className="bd">
              <div className="row" style={{ flexWrap: "wrap" }}>
                {deployment.sample ? SOURCE_PILLS.map((s) => <Pill key={s.name} tone={s.tone}>{s.name}</Pill>) : null}
              </div>
              <div className="s" style={{ marginTop: 8 }}>
                Apps are the actions this pattern can take; sources are the evidence it may read. Both are governed separately.
              </div>
            </div>
          </div>
        )}

        {tab === "Policy" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">Policy</span></div>
            <div className="bd">
              <div className="kv">
                <span className="k">refund</span><span>approval required below $500, two approvers above</span>
                <span className="k">sending</span><span>test mode</span>
                <span className="k">bounds</span><span>1 refund / customer / 24h</span>
              </div>
              <button className="btn sm" onClick={() => { /* no-op demo */ }}>Change with Sidekick</button>
            </div>
          </div>
        )}

        {tab === "Schedule" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">Schedule</span></div>
            <div className="bd">
              <div className="s">{selected.cadence}</div>
            </div>
          </div>
        )}

        {tab === "Runs" && (
          <div className="card">
            <div className="hd"><span className="eyebrow">Recent runs</span></div>
            <div className="bd">
              {!deployment.sample ? <div className="s">No run is recorded for this workflow yet.</div> : null}
              {(deployment.sample ? RECENT_RUNS : []).map((r) => (
                <div className="row" key={r.id}>
                  <div className="grow"><div className="t">{r.id}</div><div className="s">{r.note}</div></div>
                  <Pill tone={r.tone}>{r.label}</Pill>
                </div>
              ))}
            </div>
          </div>
        )}

        {deployment.sample ? <div className="demoflag">
          WorkflowDefinition → Mission → Mission Plan: the logical pattern stays stable while the Runtime chooses execution.
        </div> : null}
      </section>
    );
  }

  return (
    <section className="content">
      <div>
        <div className="eyebrow">Reusable operating patterns</div>
        <h1 className="h">Workflows</h1>
      </div>

      {templates}

      <div className="card">
        <div className="hd"><span className="eyebrow">Patterns</span>
          <span className="eyebrow" style={{ marginLeft: "auto" }}>{workflows.length}</span></div>
        <div className="bd">
          {workflows.length === 0 ? (
            <div className="placeholder" data-testid="workflows-empty">
              No workflow is saved yet. A workflow is a set of steps you want done the same way each time, such as reviewing
              a new contract. <button className="btn sm" onClick={() => go("sidekick")}>Ask Sidekick to set one up</button>
            </div>
          ) : null}
          {workflows.map((w) => {
            const sp = STATE_PILL[w.state];
            return (
              <div className="row" key={w.id}>
                <div className="grow">
                  <div className="t">{w.name}</div>
                  <Flowline steps={w.steps} />
                  <div className="s">{w.runsNote}</div>
                </div>
                <Pill tone={sp.tone}>{sp.label}</Pill>
                <button className="btn sm pri" onClick={() => { setSelectedId(w.id); setTab("Overview"); }}>Open</button>
                <button className="btn sm">{w.state === "paused" ? "Run now" : "Pause"}</button>
              </div>
            );
          })}
        </div>
      </div>

      {deployment.sample ? <div className="demoflag">
        WorkflowDefinition → Mission → Mission Plan: the logical pattern stays stable while the Runtime chooses execution.
      </div> : null}
    </section>
  );
}
