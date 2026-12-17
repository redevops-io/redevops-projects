import { useCallback, } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import type { SocialMissionView, Health } from "../data/types";
import { Pill } from "../components/Pill";
import { deployment } from "../data/deployment";
import { socialSourceChip } from "../data/provenance";

// The source status STRING comes straight from the projection; tone only colours it. Availability is
// never re-derived client-side.
function sourceTone(status: string): Health {
  if (status.startsWith("AVAILABLE")) return status.includes("policy-scoped") ? "run" : "ok";
  return "mut";   // UNAVAILABLE / unverified
}

// The buttons come from the response's own proposed actions; the ones the UI knows get a short label and a fuller request.
const ACTIONS: Record<string, { label: string; prompt: string; primary?: boolean }> = {
  "Draft response": { label: "Draft response", prompt: "Draft useful replies to the solution-seeking discussions", primary: true },
  "Create content mission": { label: "Create mission", prompt: "Create a content mission from the recurring market signal" },
  "Track topic": { label: "Track topic", prompt: "Track the recurring topic across sources" },
};

export function SocialIntel({ client, go, ask }:
  { client: DataClient; go: (s: Section) => void; ask?: (p: string) => void }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(() => client.getSocialIntelligence(deployment.projectId), [client]);
  const { data: data, error: loadError, failed: loadFailed, reload: reloadIt } = useLiveRead<SocialMissionView>(readIt, tick);

  if (!data) return <section className="content">{loadFailed ? <CouldNotLoad what="social intelligence" meaning="so nothing is shown here, which does not mean there is nothing" error={loadError} onRetry={() => void reloadIt()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;

  const o = data.opportunities;
  // Rendered verbatim from the projection — complaint ≠ solution-seeking ≠ purchase-intent, and UNKNOWN
  // is its own line, never collapsed into a boolean.
  const counts: { label: string; value: number; tone: Health }[] = [
    { label: "Observations", value: data.observations, tone: "mut" },
    { label: "Problem signals", value: o.problem_signals, tone: "run" },
    { label: "Solution-seeking", value: o.solution_seeking, tone: "run" },
    { label: "Purchase intent", value: o.commercial_intent_evidence, tone: "ok" },
    { label: "Intent unknown", value: o.unknown_commercial_intent, tone: "warn" },
    { label: "Market signals", value: data.market_signals, tone: "mut" },
  ];

  const notConnected = socialSourceChip(data.data_source ?? "").kind === "none";
  return (
    <section className="content">
      <div>
        <div className="eyebrow">What people say in public about the problems you solve</div>
        <h1 className="h">Social signals</h1>
      </div>
      {notConnected ? (
        <div className="placeholder" data-testid="social-not-connected" style={{ marginBottom: 14 }}>
          No social source is connected, so nothing is read and every count below is 0. A source is a public forum or
          network account this app may read. <button className="btn sm" onClick={() => go("apps")}>Open Connections</button>
        </div>
      ) : null}
      <div className="card">
        <div className="hd">
          <b>{data.mission}</b>
          {data.data_source && <Pill tone="mut">{socialSourceChip(data.data_source).text}</Pill>}
        </div>
        <div className="bd">
          <div className="t" style={{ marginTop: 8 }}>Providers</div>
          {data.sources.map((s, i) => (
            <div className="row" key={i}>
              <div className="grow"><div className="t">{s.source}</div></div>
              <Pill tone={sourceTone(s.status)}>{s.status}</Pill>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="hd"><b>Signals</b>{data.observations > 0 ? <span className="s" style={{ marginLeft: "auto" }}>Counted separately: a complaint is not a request for a solution, and a request is not an intent to buy.</span> : null}</div>
        <div className="bd">
          {counts.map((c, i) => (
            <div className="row" key={i}>
              <div className="grow"><div className="t">{c.label}</div></div>
              <Pill tone={c.tone}>{c.value}</Pill>
            </div>
          ))}
        </div>
      </div>

      {/* Only what the response proposes: no proposals (a deployment with no social provider) means no buttons. */}
      {data.proposed_actions.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="hd"><b>Next</b></div>
          <div className="bd">
            {ask && (
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                {data.proposed_actions.map((a, i) => {
                  const k = ACTIONS[a];
                  return <button key={`${a}-${i}`} className={k?.primary ? "btn sm pri" : "btn sm"} onClick={() => ask(k?.prompt ?? a)}>{k?.label ?? a}</button>;
                })}
              </div>
            )}
            <div className="s" style={{ marginTop: 8 }}>Suggested: {data.proposed_actions.join(" · ")}</div>
          </div>
        </div>
      )}
    </section>
  );
}
