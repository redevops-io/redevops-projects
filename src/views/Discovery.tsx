import { useCallback, useState } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import { Pill } from "../components/Pill";
import type { DiscoveryFinding } from "../data/types";
import { deployment } from "../data/deployment";

const TABS = ["Findings", "Evidence", "Sources", "Changes", "History"] as const;
type Tab = (typeof TABS)[number];

// Source systems that feed Discovery — shown as Pills under the Sources tab.
const SOURCES: { label: string; tone: "ok" | "run" | "warn" | "mut" }[] = [
  { label: "Stripe", tone: "ok" },
  { label: "HubSpot", tone: "ok" },
  { label: "Slack", tone: "ok" },
  { label: "WhatsApp", tone: "warn" },
  { label: "Context Runtime", tone: "run" },
];

export function Discovery({ client, go }: { client: DataClient; go: (s: Section) => void }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(() => client.getDiscovery(deployment.projectId), [client]);
  const { data: findings, error: loadError, failed: loadFailed, reload: reloadIt } = useLiveRead<DiscoveryFinding[]>(readIt, tick);
  const [tab, setTab] = useState<Tab>("Findings");

  if (!findings) {
    return <section className="content">{loadFailed ? <CouldNotLoad what="the discovery findings" meaning="so nothing is shown here, which does not mean there is nothing" error={loadError} onRetry={() => void reloadIt()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
  }

  return (
    <section className="content">
      <div>
        <div className="eyebrow">What the system found, changed, inferred or flagged</div>
        <h1 className="h">Discovery</h1>
      </div>

      <div className="tabsrow" role="tablist">
        {TABS.map((t) => (
          <button role="tab" key={t} aria-selected={t === tab} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === "Findings" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Findings</span>
            <span className="eyebrow" style={{ marginLeft: "auto" }}>{findings.length}</span></div>
          <div className="bd">
            {findings.map((f) => (
              <div className="finding" key={f.id}>
                <div className="row" style={{ padding: 0, border: 0 }}>
                  <div className="grow"><span className="t">{f.title}</span></div>
                  {f.needsReview
                    ? <Pill tone="warn">Needs review</Pill>
                    : <Pill tone="mut">Noted</Pill>}
                </div>
                <div className="s">
                  {f.detail}{f.confidence ? ` · Confidence: ${f.confidence}` : ""}
                </div>
                <div className="links">
                  {f.affects.workflows.map((w) => (
                    <span className="chiplink" key={`wf-${w}`} onClick={() => go("workflows")}>Workflow: {w}</span>
                  ))}
                  {f.affects.missions.map((m) => (
                    <span className="chiplink" key={`ms-${m}`} onClick={() => go("missions")}>Mission #{m}</span>
                  ))}
                  {f.affects.scheduled > 0 ? (
                    <span className="chiplink" onClick={() => go("missions")}>Scheduled Missions ({f.affects.scheduled})</span>
                  ) : null}
                  <span className="chiplink" onClick={() => {}}>Ask Sidekick</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "Evidence" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Evidence</span></div>
          <div className="bd">
            <div className="s">{findings.length} evidence changes — each pinned with provenance + identity</div>
          </div>
        </div>
      ) : null}

      {tab === "Sources" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Sources</span></div>
          <div className="bd">
            <div className="row" style={{ flexWrap: "wrap" }}>
              {!deployment.sample ? <span className="s">No source system is feeding Discovery on this deployment.</span> : null}
              {(deployment.sample ? SOURCES : []).map((s) => (
                <Pill key={s.label} tone={s.tone}>{s.label}</Pill>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {tab === "Changes" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Changes</span></div>
          <div className="bd">
            <div className="s">what moved, when, and which work it touches</div>
          </div>
        </div>
      ) : null}

      {tab === "History" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">History</span></div>
          <div className="bd">
            <div className="s">past findings + how they were resolved</div>
          </div>
        </div>
      ) : null}

      {deployment.sample ? <div className="demoflag">Discovery is a first-class Runtime surface — cross-linked to the Workflows and Missions it affects.</div> : null}
    </section>
  );
}
