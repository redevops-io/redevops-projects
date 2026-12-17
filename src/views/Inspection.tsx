import { useCallback } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import { lastRead } from "../data/when";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import type { DeploymentInspection, DeploymentFinding, GovernedActionView, Health } from "../data/types";
import { Pill } from "../components/Pill";
import { deployment } from "../data/deployment";
import { inspectionAnswer, inspectionChip } from "../data/provenance";

// Presentation-only tone maps. The LABEL rendered is always the projection's own string — these only
// pick a colour. The card never re-derives severity, approval, verification or provider state.
const SEV_TONE: Record<string, Health> = { critical: "bad", high: "bad", medium: "warn", low: "run" };
const APPROVAL_TONE: Record<string, Health> = { authorized: "ok", pending: "warn", denied: "bad" };
const VERIFY_TONE: Record<string, Health> = { verified: "ok", abstained: "warn", refuted: "bad", "n/a": "mut" };
const RECEIPT_TONE: Record<string, Health> = { SUCCEEDED: "ok", HELD: "warn", FAILED: "bad" };
const tone = (m: Record<string, Health>, k: string): Health => m[k] ?? "mut";

const SEV_ORDER = ["critical", "high", "medium", "low"];

export function Inspection({ client, ask }:
  { client: DataClient; go: (s: Section) => void; ask?: (p: string) => void }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(() => client.getDeploymentInspection(deployment.projectId), [client]);
  const { data, error, failed, at, reload } = useLiveRead<DeploymentInspection>(readIt, tick, 60_000);

  // "Checking" has an end: the read is given up on after 15 seconds, and the screen then says the check is unavailable, with a retry.
  if (!data) return <section className="content">{failed
    ? <><div className="card"><div className="bd"><Pill tone="warn">Unavailable</Pill></div></div><CouldNotLoad what="the deployment check" meaning="so nothing is known about the deployment" error={error} onRetry={() => void reload()} /></>
    : <div className="placeholder" role="status" data-health-state="checking">Checking the deployment… This ends within 15 seconds, with a result or with the reason there is none.</div>}</section>;

  const boundary = data.boundary ?? { inspection: "", remediation: "" };
  const chip = inspectionChip(boundary.inspection);
  const answer = inspectionAnswer(data);
  const bySeverity = data.findings_by_severity ?? {};
  const groups = SEV_ORDER.filter((s) => bySeverity[s]?.length);
  const kpis = Array.isArray(data.kpis) ? data.kpis : [];
  const proposed = Array.isArray(data.proposed_actions) ? data.proposed_actions : [];
  const count = typeof data.finding_count === "number" ? data.finding_count : null;
  const notChecked = answer.state === "not_checked";
  const state = inspectionState(data, failed);

  return (
    <section className="content">
      <div>
        <div className="eyebrow">Checks a deployment you run for problems</div>
        <h1 className="h">Deployment health</h1>
      </div>
      {chip.kind === "none" ? (
        <div className="placeholder" data-testid="inspection-not-connected" style={{ marginBottom: 14 }}>
          No deployment is connected, so nothing is checked here. When one is (for example a server or a cluster you run), this
          page lists what is wrong with it and proposes fixes; nothing is changed unless you approve it.
        </div>
      ) : null}
      {/* target + connection + the explicit live/simulated boundary */}
      <div className="card">
        <div className="hd">
          <b>{data.mission}</b>
          <span data-health-state={state.state}><Pill tone={state.tone}>{state.label}</Pill></span>
          <span className="mono s" style={{ marginLeft: "auto" }}>{data.target}</span>
        </div>
        <div className="bd">
          <div className="row">
            <div className="grow">
              <div className="t">Boundary</div>
              <div className="s">Inspection: <b>{boundary.inspection || "unknown"}</b> · Remediation: <b>{boundary.remediation || "unknown"}</b></div>
            </div>
            <Pill tone={chip.kind === "live" ? "run" : "mut"}>{chip.text}</Pill>
          </div>
          {kpis.length > 0 && (
            <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
              {kpis.map((k, i) => (
                <span key={i} className="pill mut"><span className="dot" />{k.label}: <b style={{ marginLeft: 4 }}>{k.value}</b></span>
              ))}
            </div>
          )}
        </div>
      </div>

      {failed && <div className="banner warn" role="status">The check could not be repeated just now, so what is below is from before ({lastRead(at)}). <button className="btn sm" onClick={() => void reload()}>Try again</button></div>}

      {/* findings grouped by the projection's own severity buckets */}
      <div className="card" style={{ marginTop: 14 }}>
        <div className="hd"><b>Findings</b><Pill tone="mut">{notChecked ? "not checked" : count === null ? "unknown" : `${count} total`}</Pill></div>
        <div className="bd">
          {/* A clean claim is made only when the inspection really ran and answered: a live read that reached the deployment
              (or the demo's own sample snapshot, which the chip above says is a fixture). Anything else was not checked. */}
          {notChecked && (
            <div className="s" role="status" style={{ padding: "10px 0" }}>
              Nothing was checked: the inspection is not available{answer.reason ? ` (${answer.reason})` : ""}.
            </div>
          )}
          {!notChecked && count === null && <div className="s" style={{ padding: "10px 0" }}>The inspection did not say how many findings there were.</div>}
          {!notChecked && count === 0 && <div className="s" style={{ padding: "10px 0" }}>No findings — deployment posture is clean.</div>}
          {groups.map((sev) => (
            <div key={sev}>
              {bySeverity[sev].map((f: DeploymentFinding, i) => (
                <div className="row" key={`${sev}-${i}`}>
                  <div className="grow">
                    <div className="t">{f.kind} <span className="s">· {f.source}</span></div>
                    <div className="s">{f.detail}</div>
                    <div className="s mono" style={{ fontSize: 11 }}>{f.evidence_ref}</div>
                  </div>
                  <Pill tone={tone(SEV_TONE, f.severity)}>{f.severity}</Pill>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* the governed remediation — approval / receipt / verification rendered verbatim */}
      {data.governed_action && <GovernedAction ga={data.governed_action} />}

      {proposed.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="hd"><b>Proposed actions</b></div>
          <div className="bd">
            {proposed.map((a, i) => (
              <div className="row" key={i}>
                <div className="grow"><div className="t">{a}</div></div>
                {ask && <button className="btn sm" onClick={() => ask(a)}>Ask Sidekick</button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Not checked (nothing is named for inspection), unavailable (a check that did not complete), or checked, which carries the result.
 *  Green only for a check that really read the deployment and found nothing. */
export function inspectionState(data: DeploymentInspection, failed: boolean): { state: "unchecked" | "unavailable" | "checked" | "example"; label: string; tone: Health } {
  const said = data.boundary?.inspection ?? "";
  if (failed) return { state: "unavailable", label: "Unavailable: this result is old", tone: "warn" };
  if (/^sample/i.test(said)) return { state: "example", label: "Example data, not a check", tone: "mut" };
  if (said === "live" && data.connected) {
    const n = typeof data.finding_count === "number" ? data.finding_count : null;
    if (n === null) return { state: "checked", label: "Checked: the result did not say how many findings", tone: "warn" };
    return n === 0 ? { state: "checked", label: "Checked: no findings", tone: "ok" } : { state: "checked", label: `Checked: ${n} finding${n === 1 ? "" : "s"}`, tone: "warn" };
  }
  if (/^(unreachable|partial)/i.test(said) || data.target) return { state: "unavailable", label: "Unavailable: the check did not complete", tone: "warn" };
  return { state: "unchecked", label: "Not checked", tone: "mut" };
}

function GovernedAction({ ga }: { ga: GovernedActionView }) {
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="hd">
        <b>Governed remediation</b>
        <Pill tone="mut">simulated</Pill>
        <span className="s" style={{ marginLeft: "auto" }}>{ga.capability}</span>
      </div>
      <div className="bd">
        <div className="row">
          <div className="grow"><div className="t">Goal</div><div className="s">{ga.goal}</div></div>
        </div>
        <div className="row">
          <div className="grow"><div className="t">Approval</div><div className="s mono" style={{ fontSize: 11 }}>{ga.approval.decision_id || "—"}</div></div>
          <Pill tone={tone(APPROVAL_TONE, ga.approval.state)}>{ga.approval.state}</Pill>
        </div>
        <div className="row">
          <div className="grow"><div className="t">Receipt</div><div className="s mono" style={{ fontSize: 11 }}>{ga.receipt.receipt_id || "—"}</div></div>
          <Pill tone={tone(RECEIPT_TONE, ga.receipt.status)}>{ga.receipt.status || "—"}</Pill>
        </div>
        <div className="row">
          <div className="grow"><div className="t">Verification</div><div className="s">provider claim vs observed outcome</div></div>
          <Pill tone={tone(VERIFY_TONE, ga.verification)}>{ga.verification || "—"}</Pill>
        </div>
        {ga.evidence_refs.length > 0 && (
          <div className="row">
            <div className="grow"><div className="t">Evidence</div>
              <div className="s mono" style={{ fontSize: 11 }}>{ga.evidence_refs.join(", ")}</div></div>
          </div>
        )}
      </div>
    </div>
  );
}
