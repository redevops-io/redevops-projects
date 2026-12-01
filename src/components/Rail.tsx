import { destinationOf, offered, type DesktopFeature, type Section } from "../nav";
export type { Section } from "../nav";

// Five primary destinations + Settings. Only Today carries a count, and it is the real count of actionable items —
// no placeholder badges. Sidekick is not here: it is global (top bar / ⌘K).
export function Rail({ section, onNavigate, badges, features }: { section: Section; onNavigate: (s: Section) => void; badges?: Partial<Record<string, number | { text: string; label: string }>>; features?: Partial<Record<DesktopFeature, boolean>> | null }) {
  const here = destinationOf(section).id;
  const all = offered(features);
  const primary = all.filter((d) => !d.secondary), secondary = all.filter((d) => d.secondary);
  // A badge is a count, or a "?" with its own words when what waits cannot be told: a number is never shown for a state that is not an answer.
  const btn = (d: (typeof all)[number]) => {
    const raw = badges?.[d.id];
    const badge = typeof raw === "object" ? raw : raw ? { text: String(raw), label: `${raw} need you` } : null;
    return (
      <button key={d.id} className="nav" aria-label={badge ? `${d.label}, ${badge.label}` : d.label} title={d.label} aria-current={here === d.id ? "page" : undefined} onClick={() => onNavigate(d.sections[0])}>
        <span className="ic" aria-hidden="true">{d.icon}</span>
        <span className="lbl">{d.label}</span>
        {badge ? <span className={`badge${badge.text === "?" ? " unknown" : ""}`} aria-hidden="true">{badge.text}</span> : null}
      </button>
    );
  };
  return (
    <aside className="rail">
      <div className="brand"><span className="logo" aria-hidden="true">◆</span><span className="txt">ReDevOps</span></div>
      <nav aria-label="Primary">{primary.map(btn)}</nav>
      <nav aria-label="Settings" className="rail-bottom">{secondary.map(btn)}</nav>
      <div className="foot">Projects renders truth · Sidekick proposes.</div>
    </aside>
  );
}
