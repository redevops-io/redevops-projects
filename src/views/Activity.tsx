import { useCallback, useState } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import type { ActivityEvent, SourceRuntime } from "../data/types";
import { deployment } from "../data/deployment";

// The Activity view (P8) renders the event ledger projected across Runtimes. Each event
// carries its source_runtime provenance, so the filter row is a lens onto one Runtime's
// contribution to the shared, immutable ledger — never a separate store.
type Filter = "all" | SourceRuntime;

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "mission", label: "Missions" },
  { id: "discovery", label: "Discovery" },
  { id: "connector", label: "Apps" },
  { id: "governance", label: "Governance" },
];

export function Activity({ client }: { client: DataClient; go: (s: Section) => void }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(() => client.getActivity(deployment.projectId), [client]);
  const { data: events, error: loadError, failed: loadFailed, reload: reloadIt } = useLiveRead<ActivityEvent[]>(readIt, tick);
  const [filter, setFilter] = useState<Filter>("all");

  if (!events) {
    return <section className="content">{loadFailed ? <CouldNotLoad what="the activity" meaning="so nothing is shown here, which does not mean there is nothing" error={loadError} onRetry={() => void reloadIt()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
  }

  const shown = filter === "all" ? events : events.filter((e) => e.source_runtime === filter);

  return (
    <section className="content">
      <div>
        <div className="eyebrow">What has happened here, newest first</div>
        <h1 className="h">Activity</h1>
      </div>

      <div className="tabsrow" role="tablist">
        {FILTERS.map((f) => (
          <button role="tab" key={f.id} aria-selected={f.id === filter} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>

      <div className="card">
        <div className="hd"><span className="eyebrow">{FILTERS.find((f) => f.id === filter)!.label}</span>
          <span className="eyebrow" style={{ marginLeft: "auto" }}>{shown.length}</span></div>
        <div className="bd">
          {shown.length === 0 ? <div className="placeholder">{filter === "all"
            ? "Nothing has happened here yet. Missions, approvals and connected apps record what they do here."
            : `Nothing recorded under ${FILTERS.find((f) => f.id === filter)!.label} yet.`}</div> : shown.map((e) => (
            <div className="row" key={e.id}>
              <div className="mono s" style={{ width: 56 }}>{e.time}</div>
              <div className="grow">{e.text}</div>
            </div>
          ))}
        </div>
      </div>

      {deployment.sample ? <div className="demoflag">One immutable ledger; each filter is a lens onto a Runtime's contribution — example data via the mock Projects API client.</div> : null}
    </section>
  );
}
