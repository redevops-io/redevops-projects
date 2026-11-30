// Five places, not thirteen (CONTROL_SURFACES_UX plan §3.1). Every existing section id and view is kept; they are
// regrouped under destinations so a user thinks "what needs me / my work / what happened / what runs by itself /
// what's connected" instead of Runtime nouns. Sidekick is global (top bar, ⌘K), not a destination.
export type Section =
  | "today" | "dashboards" | "overview" | "missions" | "inspection" | "social" | "workflows" | "sidekick" | "attention"
  | "discovery" | "sources" | "apps" | "activity" | "settings" | "approvals" | "applications" | "agents" | "context"
  | "permissions" | "receipts" | "services";

// The installed app's own sections: offered only where the app answers for them (data/desktop.ts), never on a hosted page.
export type DesktopFeature = "approvals" | "agents" | "applications" | "context" | "integrations";
export const DESKTOP_SECTIONS: Partial<Record<Section, DesktopFeature>> = { approvals: "approvals", applications: "applications", agents: "agents", context: "context", permissions: "integrations", receipts: "integrations", services: "integrations" };

export interface Destination { id: string; label: string; icon: string; sections: Section[]; secondary?: boolean }

export const DESTINATIONS: Destination[] = [
  { id: "today", label: "Today", icon: "☀", sections: ["today"] },
  { id: "approvals", label: "Approvals", icon: "✓", sections: ["approvals", "permissions"] },
  { id: "applications", label: "Applications", icon: "▦", sections: ["applications"] },
  { id: "context", label: "Your context", icon: "✎", sections: ["context"] },
  { id: "work", label: "Work", icon: "◈", sections: ["missions", "dashboards", "overview", "attention", "social", "discovery"] },
  { id: "activity", label: "Activity", icon: "≣", sections: ["activity", "receipts"] },
  { id: "automations", label: "Automations", icon: "⟲", sections: ["workflows"] },
  { id: "connections", label: "Connections", icon: "⧉", sections: ["apps", "agents", "sources", "inspection", "services"] },
  { id: "settings", label: "Settings", icon: "⚙", sections: ["settings", "sidekick"], secondary: true },
];

// the label a section carries as a tab inside its destination
export const TAB_LABEL: Record<Section, string> = {
  approvals: "Approvals", applications: "Applications", agents: "Agents", context: "Your context",
  today: "Today", dashboards: "Dashboards", missions: "Missions", overview: "Summary", attention: "Attention", social: "Social",
  discovery: "Discovery", activity: "Activity", workflows: "Workflows", apps: "Apps", sources: "Data sources",
  inspection: "Deployment health", settings: "General", sidekick: "Sidekick",
  permissions: "Allowed on its own", receipts: "Sent and done", services: "Other services",
};

/** The destinations as this deployment offers them: an installed app's sections only where it has that feature. */
export function offered(features?: Partial<Record<DesktopFeature, boolean>> | null): Destination[] {
  return DESTINATIONS.map((d) => ({ ...d, sections: d.sections.filter((s) => { const f = DESKTOP_SECTIONS[s]; return !f || !!features?.[f]; }) }))
    .filter((d) => d.sections.length > 0);
}

export function destinationOf(section: Section): Destination {
  return DESTINATIONS.find((d) => d.sections.includes(section)) ?? DESTINATIONS[0];
}
