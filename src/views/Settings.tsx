import { useCallback, useEffect, useState } from "react";
import { useAutoRetry } from "../hooks/useAutoRetry";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../nav";
import type { NotificationPrefs } from "../data/types";
import { Pill } from "../components/Pill";
import { deployment } from "../data/deployment";
import type { ContextApi } from "../data/context";
import { ContextEndpoints } from "./ContextPlaces";
import type { DesktopApi } from "../data/desktop";
import { SettingsAuthority } from "./SettingsAuthority";
import { appIdentity } from "../data/appIdentity";
import { LocalSettingsTab } from "./SettingsLocal";

// Settings — project-level durable configuration. No Runtime projection to load; these are
// the project's standing policy facts. Kept on the same ({ client, go }) prop signature as
// every other view so App can route to it uniformly, though it consumes neither.
const TABS = ["General", "Notifications", "Members", "Authority", "Models", "Security", "Retention"] as const;
type Tab = (typeof TABS)[number];

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

// Notifications are derived from Today. Only items that genuinely need you interrupt; a snoozed item stays silent until
// it wakes. Quiet hours silence interruptions (the count still shows). OS-level notifications will show a content-free
// summary only — titles stay in the app.
function NotificationSettings({ client, onChanged }: { client: DataClient; onChanged?: () => void }) {
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [broken, setBroken] = useState<unknown>(null);
  const load = useCallback(() => client.getNotifications(deployment.projectId).then((n) => { setPrefs(n.prefs); setBroken(null); }).catch((e: unknown) => setBroken(e)), [client]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null && !prefs, load);
  async function save(p: Partial<NotificationPrefs> & { clear_quiet?: boolean }) {
    try {
      // tz is the browser's offset EAST of UTC, so quiet hours are in the user's own clock time
      setPrefs(await client.setNotificationPrefs(deployment.projectId, { tz_offset_minutes: -new Date().getTimezoneOffset(), ...p }));
      setErr(null); onChanged?.();
    } catch (e) { setErr((e as Error).message ?? String(e)); }
  }
  if (broken !== null && !prefs) return <CouldNotLoad what="the notification settings" meaning="so nothing is shown here, which does not mean there is nothing" error={broken} onRetry={() => void load()} />;
  if (!prefs) return <div className="row" role="status"><div className="grow s">Loading…</div></div>;
  const quiet = prefs.quiet_start != null && prefs.quiet_end != null;
  return (
    <>
      <div className="row">
        <label className="grow"><input type="checkbox" checked={prefs.enabled} onChange={(e) => void save({ enabled: e.target.checked })} /> <span className="t">Notify me when something needs me</span>
          <div className="s">Only items that genuinely need a decision. Waiting and snoozed items stay quiet until they come back.</div></label>
      </div>
      <div className="row">
        <div className="grow"><div className="t">Quiet hours</div>
          <div className="s">No interruptions during these hours (your local time). The count still shows.</div></div>
        <label className="s">From <select aria-label="Quiet hours start" value={quiet ? prefs.quiet_start! : ""} onChange={(e) => void save({ quiet_start: Number(e.target.value), quiet_end: prefs.quiet_end ?? 7 })}>
          <option value="" disabled>—</option>{HOURS.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select></label>
        <label className="s">to <select aria-label="Quiet hours end" value={quiet ? prefs.quiet_end! : ""} onChange={(e) => void save({ quiet_end: Number(e.target.value), quiet_start: prefs.quiet_start ?? 22 })}>
          <option value="" disabled>—</option>{HOURS.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select></label>
        {quiet && <button className="btn sm" onClick={() => void save({ clear_quiet: true })}>Clear</button>}
      </div>
      <div className="row"><div className="grow s">Desktop notifications, when added, will show only how many things need you — never customer names or message text on a lock screen.</div></div>
      {err && <div className="banner bad" role="alert">{err}</div>}
    </>
  );
}

// desktop: the installed app's own routes, given only where it answers for its agents; Authority then shows the real agent grants.
// local: the installed app, given only where it answers Members, Security and Retention itself (there the person at the app is its operator).
// tab: the tab a link opens (`#/settings/models`), by its name in lower case; anything else opens General.
export function Settings(props: { client: DataClient; go: (s: Section) => void; onPrefsChanged?: () => void; models?: ContextApi | null;
  desktop?: DesktopApi | null; local?: DesktopApi | null; tab?: string | null; onTab?: (tab: string) => void }) {
  const linked = (t?: string | null): Tab => TABS.find((x) => x.toLowerCase() === (t ?? "").toLowerCase()) ?? "General";
  const [tab, setTabState] = useState<Tab>(linked(props.tab));
  useEffect(() => { if (props.tab) setTabState(linked(props.tab)); }, [props.tab]);
  const setTab = (t: Tab) => { setTabState(t); props.onTab?.(t.toLowerCase()); };
  // In the installed app the model that answers Sidekick is the person's own choice: shown and changed here as well
  const ownModels = !!props.models;
  const authority = props.desktop?.authority ? props.desktop : null;
  const local = props.local?.settings ? props.local : null;
  const localTab = local && (tab === "Members" || tab === "Security" || tab === "Retention") ? tab : null;

  return (
    <section className="content">
      <div>
        <div className="eyebrow">{local ? `How ${appIdentity.name} works for you` : "Project settings"}</div>
        <h1 className="h">Settings</h1>
      </div>

      <div className="tabsrow" role="tablist">
        {TABS.map((t) => (
          <button role="tab" key={t} aria-selected={t === tab} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      <div className="card">
        <div className="hd"><span className="eyebrow">{tab}</span></div>
        <div className="bd">
          {tab === "General" && (
            <>
              <div className="row">
                <div className="grow"><div className="t">Project</div></div>
                <div className="s">{deployment.projectName}</div>
              </div>
              {local && (
                // About and licences inside the app, not only behind the sign-in panel (UIA-20); relative, so it follows the base path
                <div className="row">
                  <div className="grow"><div className="t">About and licences</div>
                    <div className="s">The app's name, version and the licences of the software it includes.</div></div>
                  <a className="btn sm" href="./about/">Open About</a>
                </div>
              )}
              {deployment.sample ? (
              <div className="row">
                <div className="grow"><div className="t">Approval policy</div>
                  <div className="s">Refunds require approval · outreach bounded</div></div>
                <Pill tone="ok">Active</Pill>
              </div>
              ) : null}
            </>
          )}

          {tab === "Notifications" && <NotificationSettings client={props.client} onChanged={props.onPrefsChanged} />}

          {ownModels && tab === "Models" && (
            <div className="row"><div className="grow s">Which model answers Sidekick and your apps, and what may be sent to it. This is the one place where models are chosen, keys entered, tested and revoked.</div></div>
          )}

          {tab === "Authority" && authority && <SettingsAuthority desktop={authority} onAgents={() => props.go("agents")} />}

          {localTab && local && <LocalSettingsTab tab={localTab} desktop={local} go={props.go} />}

          {!deployment.sample && !localTab && ["Members", "Authority", "Models", "Security", "Retention"]
            .filter((t) => !(ownModels && t === "Models") && !(authority && t === "Authority")).includes(tab) && (<div className="row"><div className="grow s">Managed by the operator of this deployment. Nothing is shown here that the server did not report.</div></div>)}

          {deployment.sample && tab === "Members" && (
            <div className="row">
              <div className="grow">2 admins · 1 operator — maker ≠ checker on consequential actions</div>
            </div>
          )}

          {deployment.sample && tab === "Authority" && !authority && (
            <div className="row">
              <div className="grow">Per-capability authority envelopes · kill switch · autonomy progression.</div>
            </div>
          )}

          {deployment.sample && !ownModels && tab === "Models" && (
            <div className="row">
              <div className="grow">Adaptive model · local-first where possible.</div>
            </div>
          )}

          {deployment.sample && tab === "Security" && (
            <div className="row">
              <div className="grow"><div className="t">Credential broker</div>
                <div className="mono s">secret:// · keys never enter chat, logs, or model context</div></div>
              <Pill tone="ok">Secured</Pill>
            </div>
          )}

          {deployment.sample && tab === "Retention" && (
            <div className="row">
              <div className="grow">Immutable event ledger · content-addressed evidence · retention policy.</div>
            </div>
          )}
        </div>
      </div>

      {ownModels && tab === "Models" && props.models && <ContextEndpoints api={props.models} />}

      {deployment.sample ? <div className="demoflag">Durable project configuration — example values in this standalone build.</div> : null}
    </section>
  );
}
