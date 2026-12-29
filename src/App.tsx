import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./styles.css";
import { Rail } from "./components/Rail";
import { SectionTabs } from "./components/SectionTabs";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NotificationToasts } from "./components/NotificationToasts";
import { useNotifications } from "./hooks/useNotifications";
import { ConnectionBanner } from "./components/ConnectionBanner";
import type { Section } from "./nav";
import { formatHash, initialRoute, parseHash, rememberPlace } from "./route";
import { Topbar } from "./components/Topbar";
import { Sidekick, type SidekickSeed } from "./components/Sidekick";
import { Today } from "./views/Today";
import { Overview } from "./views/Overview";
import { Dashboards } from "./views/Dashboards";
import { Missions } from "./views/Missions";
import { Inspection } from "./views/Inspection";
import { SocialIntel } from "./views/SocialIntel";
import { Workflows } from "./views/Workflows";
import { SidekickTab } from "./views/SidekickTab";
import { Attention } from "./views/Attention";
import { Discovery } from "./views/Discovery";
import { Sources } from "./views/Sources";
import { Apps } from "./views/Apps";
import { Activity } from "./views/Activity";
import { Settings } from "./views/Settings";
import { Approvals } from "./views/Approvals";
import { Agents } from "./views/Agents";
import { Applications } from "./views/Applications";
import { Context } from "./views/Context";
import { defaultDesktopApi, runningInInstalledApp, type DesktopApi, type DesktopFeatures } from "./data/desktop";
import { CHECKING_LIMIT_MS, CHECKING_POLL_MS, healthView } from "./data/health";
import { PendingStore, POLL_MS, badgeOf, cannotTell, fromListing, fromProjection } from "./data/pending";
import { CouldNotLoad } from "./components/CouldNotLoad";
import type { SetupReads } from "./components/SetupChecklist";
import { PendingProvider, useSnapshot } from "./hooks/usePending";
import { useLiveRead } from "./hooks/useLiveRead";
import { makeClient, type DataClient } from "./data/client";
import type { ProjectOverview, SidekickContext } from "./data/types";
import { deployment, recallDeployment, rememberDeployment, setDeployment } from "./data/deployment";
import { pageTitle, setAppIdentity } from "./data/appIdentity";
import { TodayApiError } from "./data/client";

const SECTION_LABEL: Record<Section, string> = {
  today: "Today", dashboards: "Dashboards", overview: "Summary", missions: "Missions", inspection: "Deployment health",
  social: "Social signals", workflows: "Workflows", sidekick: "Sidekick",
  attention: "Attention", discovery: "Discovery", sources: "Sources", apps: "Apps",
  activity: "Activity", settings: "Settings", approvals: "Approvals", applications: "Applications", agents: "Agents", context: "Your context",
};
const HOLDS_ITEM: Section[] = ["approvals", "applications", "context", "settings"];
const FEATURES_RETRY_MS = 5_000;

export function App({ client, desktop, installed: installedProp }: { client?: DataClient; desktop?: DesktopApi | null; installed?: boolean }) {
  // In the installed app's own page "the app did not say it has this screen" is a failure to load, never "this is not the installed app".
  const installed = useMemo(() => installedProp ?? runningInInstalledApp(), [installedProp]);
  const api = useMemo(() => client ?? makeClient(), [client]);
  // The installed app: asked once whether this is one. A hosted or sample deployment does not answer, and nothing changes.
  const desk = useMemo(() => (desktop !== undefined ? desktop : client ? null : defaultDesktopApi()), [client, desktop]);
  const [features, setFeatures] = useState<DesktopFeatures | null | undefined>(desk ? undefined : null);
  // Asked until it is answered. While it cannot be asked, the desktop screens say so (with a retry) instead of "part of the installed app",
  // and what waits is read from the deployment's priorities, where a failure to answer is "cannot tell".
  const [unreachable, setUnreachable] = useState(false);
  const [featuresError, setFeaturesError] = useState<unknown>(null);
  const askFeatures = useCallback(async () => {
    if (!desk) return;
    try {
      const f = await desk.features();
      if (f === null && installed) { setFeaturesError({ status: 404 }); setUnreachable(true); return; }
      setAppIdentity(f ? f.app ?? {} : null);           // the wordmark and the tab title name the installed app as its window does
      setFeatures(f); setUnreachable(false);
    } catch (e) { setFeaturesError(e); setUnreachable(true); }
  }, [desk, installed]);
  useEffect(() => { void askFeatures(); }, [askFeatures]);
  useEffect(() => {
    if (!unreachable) return;
    const t = setInterval(() => void askFeatures(), FEATURES_RETRY_MS);
    const back = () => void askFeatures();
    window.addEventListener("focus", back);
    return () => { clearInterval(t); window.removeEventListener("focus", back); };
  }, [unreachable, askFeatures]);
  // Place comes from the URL hash (deep link / refresh), else the last place, else Today — identical in the browser and
  // the desktop shell, which just points its window at the deployment and (for deep links) sets this hash.
  const start = useMemo(() => {
    const hash = typeof window === "undefined" ? "" : window.location.hash;
    const r = initialRoute(hash);
    // an address whose hash names no screen (#/nope) opens the start screen AND says so in the address bar, so a reload or a copied
    // link is not a dead address (UIA-21)
    if (hash && hash !== "#" && !parseHash(hash) && !/(?:^#|&)lc=/.test(hash)) { try { window.history.replaceState(null, "", formatHash(r)); } catch { /* ignore */ } }
    return r;
  }, []);
  const [section, setSectionState] = useState<Section>(start.section);
  const [deskItem, setDeskItem] = useState<string | null>(HOLDS_ITEM.includes(start.section) ? start.item ?? null : null);
  const setSection = useCallback((s: Section, item?: string) => {
    setSectionState(s);
    setDeskItem(HOLDS_ITEM.includes(s) ? item ?? null : null);
    if (typeof window !== "undefined") {
      const h = formatHash({ section: s, item });
      if (window.location.hash !== h) window.history.pushState(null, "", h);
    }
    rememberPlace(s);
  }, []);
  const [todayCount, setTodayCount] = useState<number | undefined>(undefined);
  const [focusItem, setFocusItem] = useState<string | null>(start.section === "today" ? start.item ?? null : null);
  // Dashboards: the open dashboard (deep-linkable as #/dashboards/<id>) and what Sidekick's "this" means while there.
  const [dashItem, setDashItem] = useState<string | null>(start.section === "dashboards" ? start.item ?? null : null);
  const [dashRef, setDashRef] = useState<string | undefined>(undefined);
  const [dashProject, setDashProject] = useState("");
  const [skOpen, setSkOpen] = useState(false);
  const [skSeed, setSkSeed] = useState<SidekickSeed | null>(null);

  // Both entry points converge here. `send:false` (suggested prompts) pre-fills + focuses the
  // panel input; `send:true` (top-bar submit) opens straight onto the answer.
  function askSidekick(text: string, send: boolean, objectRef?: string) {
    if (objectRef !== undefined) setDashRef(objectRef);
    setSkSeed({ text, send, nonce: Date.now() });
    setSkOpen(true);
  }

  // Which project this deployment has and whether it serves demo fixtures: asked once, before any screen is shown, so no screen
  // fetches with the wrong project or flashes demo content on a real deployment.
  // A returning visit starts from what this origin answered last time (no wait before the first paint); a first visit waits,
  // except on the Dashboards, which need neither the project id nor the demo flag to draw.
  const [ready, setReady] = useState(() => recallDeployment());
  const [depRev, setDepRev] = useState(0);
  // What waits for the person: ONE store and ONE polling loop for the badges, Approvals, Today, Attention, the Summary and the dashboards.
  // The installed app answers with its approval list; any other deployment may answer with the `pending` object of its priorities. Both go
  // through the same reading, so a state means the same wherever it came from.
  // What the "Set up" card on Today and Summary reads: the installed app's own answers, only where it offers them (audit TF-3).
  const setupReads = useMemo<SetupReads>(() => ({
    client: api,
    egress: desk?.context && features?.context ? () => desk.context!.egress() : undefined,
    agents: desk && features?.agents ? () => desk.agents() : undefined,
    folders: desk?.folders && features?.folders ? () => desk.folders!() : undefined,
  }), [api, desk, features]);
  const approvalsDesk = desk && features?.approvals ? desk : null;
  const deskStore = useMemo(() => (approvalsDesk ? new PendingStore(async () => fromListing(await approvalsDesk.approvals()), { source: "desktop" }) : null), [approvalsDesk]);
  const hostedStore = useMemo(() => (!desk || features === null || features?.approvals === false || (unreachable && !features)) && !approvalsDesk && ready && api.getPriorities
    ? new PendingStore(async () => fromProjection(await api.getPriorities!(deployment.projectId)), { source: "projection", intervalMs: unreachable ? POLL_MS : 30_000, claimOnFailure: unreachable }) : null,
  [desk, features, unreachable, approvalsDesk, api, ready, depRev]);                  // eslint-disable-line react-hooks/exhaustive-deps
  const store = deskStore ?? hostedStore;
  const pending = useSnapshot(store);
  const unknown = cannotTell(pending) !== null;
  // The installed app's Today badge, pill and title come from this count, so there it is read as often as what waits (the 10-second promise).
  const notif = useNotifications(api, deployment.projectId, approvalsDesk ? POLL_MS : 30_000, ready);
  useEffect(() => { if (pending.rev > 0) void notif.refresh(); }, [pending.rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The shell's own projection: the Summary and the health pill. It was read once at startup and kept for the life of the page.
  const readOverview = useCallback(() => api.getOverview(deployment.projectId), [api, depRev]);   // eslint-disable-line react-hooks/exhaustive-deps
  const overview = useLiveRead<ProjectOverview>(ready ? readOverview : null, pending);
  const onSummary = section === "overview";
  const wasOnSummary = useRef(onSummary);
  useEffect(() => { if (onSummary && !wasOnSummary.current) void overview.reload(); wasOnSummary.current = onSummary; }, [onSummary]);   // eslint-disable-line react-hooks/exhaustive-deps
  const project = overview.data?.project ?? null;
  // "Checking" ends: while the app says a check is running it is asked again every few seconds, and after a limit it is "unavailable".
  const checking = project?.health_check?.state === "checking" && !overview.failed;
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!checking) { setOverdue(false); return; }
    const again = setInterval(() => void overview.reload(), CHECKING_POLL_MS);
    const limit = setTimeout(() => setOverdue(true), CHECKING_LIMIT_MS);
    return () => { clearInterval(again); clearTimeout(limit); };
  }, [checking, overview.reload]);
  const health = healthView(project, overview.failed, overdue);
  // A badge is a number only when it is known. Today's counts what its feed says needs a decision, never less than the approvals the app
  // itself lists; while what waits is not known it is "?", like the Approvals badge.
  // The installed app that cannot say what it offers keeps its menu: a badge that vanished would read as "nothing".
  const unknownApp = installed && unreachable && !features;
  const cannotSay = { text: "?", label: "I cannot tell right now what is waiting for you" };
  const approvalsBadge = badgeOf(pending) ?? (unknownApp && pending.state !== "ok" ? cannotSay : undefined);
  const todayBadge = unknown || (unknownApp && pending.state !== "ok") ? approvalsBadge : Math.max(notif.state?.count ?? todayCount ?? 0, pending.count ?? 0);
  const menu = unknownApp ? { approvals: true, agents: true, applications: true } : features;
  const signedOut = useRef(false);
  useEffect(() => {
    let live = true;
    api.listProjects().then((ps) => {
      const p = ps[0];
      if (!p) return;
      const next = { projectId: p.id, projectName: p.name, sample: p.sample !== false };
      const changed = next.projectId !== deployment.projectId || next.sample !== deployment.sample || next.projectName !== deployment.projectName;
      setDeployment(next); rememberDeployment();
      if (changed && live) setDepRev((n) => n + 1);          // what was remembered is stale: redraw the screen with the truth
    }).catch((e) => {
      // Not signed in (the sign-in panel owns the page): nothing more is asked, and above all not about a project this app may not have
      // (the hidden screens used to ask for a built-in demo project id, about 9 refused requests per load: UIA-23)
      if (e instanceof TodayApiError && e.status === 401) { signedOut.current = true; return; }
      setDeployment({ sample: false }); /* unknown server: show no demo content; the connection banner explains the rest */
    })
      .finally(() => { if (live && !signedOut.current) setReady(true); });
    return () => { live = false; };
  }, [api]);
  useEffect(() => {     // back/forward and desktop deep links (hash changes) navigate without a reload
    const onHash = () => {
      const r = parseHash(window.location.hash);
      if (!r) {
        // a hash that names no screen: back to Today, with the address saying so (the previous screen stayed, with no rail item lit: UIA-21)
        if (/(?:^#|&)lc=/.test(window.location.hash)) return;
        setSectionState("today"); rememberPlace("today"); setFocusItem(null); setDeskItem(null);
        try { window.history.replaceState(null, "", formatHash({ section: "today" })); } catch { /* ignore */ }
        return;
      }
      setSectionState(r.section); rememberPlace(r.section);
      setFocusItem(r.section === "today" ? r.item ?? null : null);
      if (r.section === "dashboards") setDashItem(r.item ?? null);
      setDeskItem(HOLDS_ITEM.includes(r.section) ? r.item ?? null : null);
    };
    window.addEventListener("hashchange", onHash); window.addEventListener("popstate", onHash);
    return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("popstate", onHash); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSkOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The tab title says where the person is, and names the app (WCAG 2.4.2; it was "Today · ReDevOps" on every screen: UIA-11). Only a count
  // of what needs them is added, never content; "?" while that is not known.
  const titleCount = notif.state?.count;
  const titleUnknown = unknown && !!notif.state;
  useEffect(() => {
    try { document.title = pageTitle(SECTION_LABEL[section], titleCount, titleUnknown); } catch { /* no document */ }
  }, [section, titleCount, titleUnknown, features]);

  const ctx: SidekickContext = section === "dashboards"
    ? { projectId: dashProject || deployment.projectId, section: SECTION_LABEL[section], objectRef: dashRef }
    : { projectId: deployment.projectId, section: SECTION_LABEL[section] };

  const notHere = <section className="content">{!features && unreachable
    ? <CouldNotLoad what="this screen" meaning="because the app did not say what it offers; what may be waiting for you is not shown" error={featuresError} onRetry={() => void askFeatures()} />
    : <div className="placeholder" role="status">{features === undefined || (installed && !features) ? "Loading…" : installed ? "This installation does not offer this screen." : "This screen is part of the installed app."}</div>}</section>;
  function view() {
    switch (section) {
      case "approvals": return desk && features?.approvals
        ? <Approvals desktop={desk} item={deskItem} open={(i) => setSection("approvals", i ?? undefined)} /> : notHere;
      case "agents": return desk && features?.agents ? <Agents desktop={desk} /> : notHere;
      case "applications": return desk && features?.applications
        ? <Applications desktop={desk} item={deskItem} open={(i) => setSection("applications", i ?? undefined)} toApprovals={() => setSection("approvals")} /> : notHere;
      case "context": return desk?.context && features?.context
        ? <Context api={desk.context} client={api} item={deskItem} open={(i) => setSection("context", i ?? undefined)} toModels={() => setSection("settings", "models")} /> : notHere;
      case "today": return <Today client={api} go={setSection} setup={setupReads} onCount={setTodayCount} focusItem={focusItem} onFocused={() => { setFocusItem(null); if (parseHash(window.location.hash)?.item) window.history.replaceState(null, "", formatHash({ section: "today" })); }} />;
      case "dashboards":
        return <Dashboards client={api} go={setSection} ask={askSidekick} initial={dashItem}
          onContext={(ref, project) => { setDashRef(ref); setDashProject(project); }} />;
      case "overview":
        return overview.data
          ? <Overview data={overview.data} failed={overview.failed} readAt={overview.at} retry={() => void overview.reload()} go={setSection} setup={setupReads} />
          : <section className="content">{overview.failed ? <CouldNotLoad what="the Summary" error={overview.error} onRetry={() => { void overview.reload(); void store?.refresh(); }} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
      case "missions": return <Missions client={api} go={setSection} ask={(t) => askSidekick(t, false)} />;
      case "inspection": return <Inspection client={api} go={setSection} ask={(t) => askSidekick(t, false)} />;
      case "social": return <SocialIntel client={api} go={setSection} ask={(t) => askSidekick(t, false)} />;
      case "workflows": return <Workflows client={api} go={setSection} />;
      case "sidekick": return <SidekickTab client={api} go={setSection} ctx={ctx} facts={desk?.facts && features?.fact_confirmation === true ? desk.facts : null} />;
      case "attention": return <Attention client={api} go={setSection} />;
      case "discovery": return <Discovery client={api} go={setSection} />;
      case "sources": return <Sources client={api} go={setSection} desktop={desk && features?.folders ? desk : null} />;
      case "apps": return <Apps client={api} go={setSection} />;
      case "activity": return <Activity client={api} go={setSection} />;
      case "settings": return <Settings client={api} go={setSection} onPrefsChanged={() => void notif.refresh()}
        models={desk?.context && features?.context ? desk.context : null} desktop={desk && features?.agents ? desk : null}
        local={desk && features?.settings ? desk : null} tab={deskItem} onTab={(t) => setSection("settings", t)} />;
    }
  }

  return (
    <PendingProvider store={store} desktop={approvalsDesk}>
    <div className={`app${skOpen ? " sk-open" : ""}`}>
      <a className="skip" href="#main">Skip to content</a>
      <Rail section={section} onNavigate={setSection} features={menu} badges={{ today: todayBadge, approvals: approvalsBadge }} installed={installed || !!features} />
      <div className="main">
        <Topbar project={project} projectName={overview.failed ? deployment.projectName : undefined} health={health} onAsk={(t) => askSidekick(t, true)} onOpen={() => setSkOpen(true)}
          onDashboards={() => setSection("dashboards")} onDashboardsNow={section === "dashboards"} />
        <ConnectionBanner problem={notif.problem} onRetry={() => void notif.refresh()} />
        <SectionTabs section={section} onNavigate={setSection} features={menu} />
        <main id="main" tabIndex={-1} className="viewport"><ErrorBoundary resetKey={`${section}:${section === "dashboards" ? 0 : depRev}`} key={section === "dashboards" ? "dashboards" : depRev}>{ready || section === "dashboards" ? view() : <section className="content"><div className="placeholder" role="status" data-testid="deployment-wait">Loading…</div></section>}</ErrorBoundary></main>
      </div>
      <NotificationToasts pending={notif.state?.pending ?? []} unconfirmed={unknown || (unknownApp && pending.state !== "ok")}
        onOpen={(n) => { setSection("today"); setFocusItem(n.id); void notif.ack([n.key]); }}
        onDismiss={(n) => void notif.ack([n.key])} onDismissAll={() => void notif.ack((notif.state?.pending ?? []).map((p) => p.key))} />
      <Sidekick open={skOpen} onResume={() => setSkOpen(true)} ctx={ctx} client={api} seed={skSeed} onClose={() => setSkOpen(false)}
        go={(s) => { setSection(s); setSkOpen(false); }}
        context={desk?.context && features?.context ? desk.context : null}
        facts={desk?.facts && features?.fact_confirmation === true ? desk.facts : null}
        openEntry={(id) => { setSection("context", id); setSkOpen(false); }} />
    </div>
    </PendingProvider>
  );
}
