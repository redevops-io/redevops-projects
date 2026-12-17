import { useState } from "react";
import { Pill } from "./Pill";
import type { ProjectRef } from "../data/types";
import type { HealthView } from "../data/health";

// The top bar is itself an input (doc §2): type an outcome here and submit — the side panel
// opens onto Sidekick's answer, so the user never has to open the panel first to ask. An
// empty submit (or ⌘K) just opens the panel.
export function Topbar({ project, projectName, health, onAsk, onOpen, onDashboards, onDashboardsNow }:
  { project: ProjectRef | null; /** shown while the project itself could not be read */ projectName?: string; health: HealthView; onAsk: (text: string) => void; onOpen: () => void; onDashboards?: () => void; onDashboardsNow?: boolean }) {
  const [q, setQ] = useState("");
  return (
    <header className="topbar">
      {/* the project's name, as a label: there is one project and nothing to switch to, so no chevron that suggests a menu (UIA-15) */}
      <div className="proj" title="Project">{project ? project.name : projectName ?? "Loading…"}</div>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          const t = q.trim();
          if (t) { onAsk(t); setQ(""); } else { onOpen(); }
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Ask Sidekick"
          placeholder="Ask Sidekick — what would you like done?"
          style={{ flex: 1, background: "transparent", border: 0, outline: "none",
            color: "inherit", font: "inherit", padding: 0 }}
        />
        <span className="k mono">⌘K</span>
      </form>
      {/* Dashboards are reachable from every screen: people starting on Today could not tell they live under Work (UI Test Agent, 5 of 5 personas). */}
      {onDashboards && <button type="button" className="btn sm topdash" aria-current={onDashboardsNow ? "page" : undefined} onClick={onDashboards}>Dashboards</button>}
      <span className="healthpill" role="status" aria-label={`${health.label}. ${health.detail}`} title={health.detail} data-health-state={health.state}><Pill tone={health.tone}>{health.label}</Pill></span>
    </header>
  );
}
