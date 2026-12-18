import { useCallback, useState, type FormEvent } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import { Pill } from "../components/Pill";
import type { AppCapability, AppsConnectInfo, ConnectOutcome, Health } from "../data/types";
import { deployment } from "../data/deployment";

type Tab = "connected" | "available" | "health" | "permissions";

const TABS: { id: Tab; label: string }[] = [
  { id: "connected", label: "Connected" },
  { id: "available", label: "Available" },
  { id: "health", label: "Health" },
  { id: "permissions", label: "Permissions" },
];

// Map a connection state → a Pill tone + friendly label. Connected states borrow the
// app's live health dot; NOT_CONNECTED is a muted "Not connected".
function statePill(a: AppCapability): { tone: Health; label: string } {
  if (a.state === "NOT_CONNECTED") return { tone: "mut", label: "Not connected" };
  if (a.health === "bad") return { tone: "bad", label: "Check failed" };
  const label =
    a.state === "MISSION_READY" ? "Mission ready"
    : a.state === "VERIFIED_WRITE" ? "Verified · read+write"
    : a.state === "VERIFIED_READ" ? "Verified · read"
    : "Connected";
  return { tone: a.health || "ok", label };
}

// Which apps also provide EVIDENCE (doc §13) — connecting an app as an action provider does
// NOT imply permission to ingest all its data; the evidence grant lives under Sources. Illustrative: sample deployments only.
const CONTEXT_EVIDENCE: Record<string, string[]> = {
  hubspot: ["Customer records", "Deal history"],
  slack: ["Message history"],
  gmail: ["Email threads"],
};

// Illustrative context grants (doc §14) — kept separate from capability grants.
const CONTEXT_GRANTS: Record<string, { allow: string[]; deny: string[] }> = {
  hubspot: { allow: ["contacts", "support activity"], deny: ["deal financials"] },
  slack: { allow: ["#support history"], deny: ["DMs"] },
};

/** What the server said about a connect, a check or a removal, kept on the card until the next action. */
interface Note { ok: boolean; text: string }

function errorText(e: unknown): string {
  const m = (e as Error)?.message;
  return m && m.trim() ? m : "The app did not answer. Nothing was changed.";
}

interface CardProps {
  a: AppCapability;
  busy: boolean;
  note?: Note;
  onConnect: (provider: string, fields: Record<string, string>) => Promise<boolean>;
  onDisconnect: (provider: string) => void;
  onCheck: (provider: string) => void;
  onContext: () => void;
}

function AppCard({ a, busy, note, onConnect, onDisconnect, onCheck, onContext }: CardProps) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const connected = a.state !== "NOT_CONNECTED";
  const pill = statePill(a);
  const idBase = `app-${a.provider}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (await onConnect(a.provider, fields)) setFields({});      // a key that was accepted is not kept in the page
  }

  return (
    <div className="appcard">
      <div className="top">
        <div className="ico">{a.display_name[0]}</div>
        <div className="grow"><div className="nm">{a.display_name}</div></div>
        <Pill tone={pill.tone}>{pill.label}</Pill>
      </div>
      <div className="uf">{a.used_for}</div>
      {a.verified ? <div className="verified">{a.verified}</div> : null}
      {note ? <div className={note.ok ? "s" : "banner warn"} role={note.ok ? "status" : "alert"}>{note.text}</div> : null}

      <div className="act">
        <button className="btn sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {connected ? "Details" : "Connect"}
        </button>
      </div>

      {open ? (
        <div className="setup">
          {connected ? (
            <>
              {a.what_it_does ? <p className="s">{a.what_it_does}</p> : null}
              {a.capabilities.length ? (
                <>
                  <div className="eyebrow">What it may be used for</div>
                  <ul className="steps-trace">
                    {a.capabilities.map((c) => (
                      <li key={c}><span className="grow mono">{c}</span></li>
                    ))}
                  </ul>
                </>
              ) : null}
              {(a.can_check || a.can_disconnect) ? (
                <div className="act" style={{ padding: "10px 0 0" }}>
                  {a.can_check ? <button className="btn sm" disabled={busy} onClick={() => onCheck(a.provider)}>{busy ? "Checking…" : "Check again"}</button> : null}
                  {a.can_disconnect ? <button className="btn sm" disabled={busy} onClick={() => onDisconnect(a.provider)}>Disconnect</button> : null}
                </div>
              ) : null}
              {deployment.sample && CONTEXT_EVIDENCE[a.provider] ? (
                <div style={{ marginTop: 10 }}>
                  <div className="eyebrow">Available as context</div>
                  <div className="row" style={{ flexWrap: "wrap", marginTop: 6 }}>
                    {CONTEXT_EVIDENCE[a.provider].map((e) => <Pill key={e} tone="mut">{e}</Pill>)}
                  </div>
                  <div className="act" style={{ padding: "10px 0 0" }}>
                    <button className="btn sm" onClick={onContext}>Configure context access</button>
                  </div>
                  <div className="s" style={{ marginTop: 6 }}>
                    Connecting this app as an action provider doesn't grant evidence access — that's a separate grant under Sources.
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <form onSubmit={(e) => void submit(e)}>
              <ol className="steps">
                {a.manual_steps.map((s, i) => <li key={i}>{s}</li>)}
              </ol>
              {a.required_scopes.length ? (
                <div className="scopes">
                  {a.required_scopes.map((s) => <span className="scope" key={s}>{s}</span>)}
                </div>
              ) : null}
              {a.credential_fields.map((f) => (
                <div className="field" key={f.name}>
                  <label htmlFor={`${idBase}-${f.name}`} className="s">{f.label}{f.optional ? " (optional)" : ""}</label>
                  <input
                    id={`${idBase}-${f.name}`}
                    aria-label={f.label}
                    type={f.secret ? "password" : "text"}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={f.example || (f.secret ? "" : f.label)}
                    value={fields[f.name] ?? ""}
                    onChange={(e) => setFields((prev) => ({ ...prev, [f.name]: e.target.value }))}
                  />
                </div>
              ))}
              {/* Only what the server says it does with the key; a server that says nothing gets no promise here. */}
              {a.storage_note ? <div className="lock">🔒 {a.storage_note}</div> : null}
              <div className="act" style={{ padding: "12px 0 0" }}>
                <button type="submit" className="btn pri sm" disabled={busy}>{busy ? "Checking…" : "Connect & verify"}</button>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The apps list with what the desktop app says beside it: the business applications, and where a key is kept on a card that does not say. */
export function withConnectInfo(list: AppCapability[], info: AppsConnectInfo | null): AppCapability[] {
  if (!info) return list;
  const known = new Set(list.map((a) => a.provider));
  const all = list.concat((info.business_apps ?? []).filter((a) => !known.has(a.provider)));
  return info.storage_note ? all.map((a) => (a.storage_note ? a : { ...a, storage_note: info.storage_note })) : all;
}

type AppsRead = { apps: AppCapability[]; info: AppsConnectInfo | null; feeds: Set<string> };

/** The apps a dashboard reads: the business applications, any app a dashboard that is not offered yet names as the one to connect,
 *  and any app an offered dashboard lists among its sources (a source of a connected app has the app's id). */
export function feedingApps(apps: AppCapability[], catalog: { dashboards?: { sources?: { id: string }[] }[];
  not_connected?: { needs?: { connect_app?: string }[] }[] } | null): Set<string> {
  const out = new Set(apps.filter((a) => a.kind === "business").map((a) => a.provider));
  const ids = new Set(apps.map((a) => a.provider));
  for (const d of catalog?.not_connected ?? []) for (const n of d.needs ?? []) if (n.connect_app) out.add(n.connect_app);
  for (const d of catalog?.dashboards ?? []) for (const s of d.sources ?? []) if (ids.has(s.id)) out.add(s.id);
  return out;
}

export function Apps({ client, go }: { client: DataClient; go: (s: Section) => void }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(async (): Promise<AppsRead> => {
    const [list, info] = await Promise.all([client.getApps(deployment.projectId), client.getAppsConnectInfo()]);
    const apps = withConnectInfo(list, info);
    // which apps feed a dashboard is said by the dashboards (a need's connect_app); read only where the app groups its list
    const catalog = info?.groups ? await client.getDashboardCatalog().catch(() => null) : null;
    return { apps, info, feeds: feedingApps(apps, catalog) };
  }, [client]);
  const { data, error: loadError, failed: loadFailed, reload: reloadIt } = useLiveRead<AppsRead>(readIt, tick);
  const apps = data?.apps;
  const info = data?.info ?? null;
  const [tab, setTab] = useState<Tab>("connected");
  const [demoStatus, setDemoStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [banner, setBanner] = useState<Note | null>(null);

  if (!apps) {
    return <section className="content">{loadFailed ? <CouldNotLoad what="the apps" meaning="so it is not known what is connected" error={loadError} onRetry={() => void reloadIt()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
  }

  const nameOf = (provider: string) => apps.find((a) => a.provider === provider)?.display_name ?? provider;
  const note = (provider: string, n: Note) => setNotes((prev) => ({ ...prev, [provider]: n }));

  // The screen shows what the server answered and then reads the list again: a connection is shown as connected only when the server
  // says it is (it used to be flipped to "Verified just now" here, whatever the server answered).
  async function run(provider: string, call: () => Promise<ConnectOutcome>): Promise<ConnectOutcome | null> {
    setBusy(provider);
    try {
      return await call();
    } catch (e) {
      note(provider, { ok: false, text: errorText(e) });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function connect(provider: string, fields: Record<string, string>): Promise<boolean> {
    const out = await run(provider, () => client.connectApp(provider, fields));
    if (!out) return false;
    if (!out.connected) {
      note(provider, { ok: false, text: out.detail || `${nameOf(provider)} did not accept it. Nothing was saved.` });
      return false;
    }
    setNotes((prev) => { const { [provider]: _gone, ...rest } = prev; return rest; });
    setBanner({ ok: true, text: out.detail || `Connected to ${nameOf(provider)}.` });
    await reloadIt();
    setTab("connected");
    return true;
  }

  async function disconnect(provider: string) {
    const out = await run(provider, () => client.disconnectApp(provider));
    if (!out) return;
    setBanner({ ok: true, text: out.detail || `${nameOf(provider)} is disconnected.` });
    await reloadIt();
  }

  async function check(provider: string) {
    const out = await run(provider, () => client.checkApp(provider));
    if (!out) return;
    note(provider, { ok: out.verified !== false, text: out.detail || "" });
    await reloadIt();
  }

  const connected = apps.filter((a) => a.state !== "NOT_CONNECTED");
  const available = apps.filter((a) => a.state === "NOT_CONNECTED");
  // Audit TF-5: what feeds a dashboard first; what nothing reads yet folded under a heading that says so (both editions)
  const groups = info?.groups ?? null;
  const feeds = data?.feeds ?? new Set<string>();
  const feeding = available.filter((a) => feeds.has(a.provider)).sort((a, b) => Number(b.kind === "business") - Number(a.kind === "business"));
  const connectOnly = available.filter((a) => !feeds.has(a.provider));
  const card = (a: AppCapability) => (
    <AppCard key={a.provider} a={a} busy={busy === a.provider} note={notes[a.provider]} onConnect={connect}
             onDisconnect={(p) => void disconnect(p)} onCheck={(p) => void check(p)} onContext={() => go("sources")} />
  );

  return (
    <section className="content">
      <div>
        <div className="eyebrow">Connected capabilities</div>
        <h1 className="h">Apps</h1>
      </div>

      {banner ? <div className="banner" role="status">{banner.text} <button className="btn sm" onClick={() => setBanner(null)}>Dismiss</button></div> : null}

      {/* Killer-demo readiness card: a demo chain and a demo button, so only on a sample deployment */}
      {deployment.sample ? (
      <div className="card">
        <div className="hd">
          <span className="eyebrow">Killer demo</span>
          <span style={{ marginLeft: "auto" }}><Pill tone="ok">Ready to test</Pill></span>
        </div>
        <div className="bd">
          <div className="flowline">
            <span className="n">WhatsApp</span><span className="ar">→</span>
            <span className="n">HubSpot</span><span className="ar">→</span>
            <span className="n">Stripe charge</span><span className="ar">→</span>
            <span className="n">Slack approval</span><span className="ar">→</span>
            <span className="n">refund</span><span className="ar">→</span>
            <span className="n">verify</span><span className="ar">→</span>
            <span className="n">reply</span>
          </div>
          <div className="row">
            <button className="btn pri" onClick={() => setDemoStatus("Running demo Mission…")}>Run demo Mission</button>
            {demoStatus ? <span className="s" style={{ marginLeft: 4 }}>{demoStatus}</span> : null}
          </div>
        </div>
      </div>
      ) : null}

      <div className="tabsrow" role="tablist">
        {TABS.map((t) => (
          <button role="tab" key={t.id} aria-selected={t.id === tab} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {tab === "connected" ? (
        <div className="apps">
          {connected.length === 0
            ? <div className="placeholder" style={{ gridColumn: "1 / -1" }}>Nothing is connected yet. Open the Available tab to connect an app.</div>
            : connected.map(card)}
        </div>
      ) : null}

      {tab === "available" && info?.connector_note ? <p className="s" role="note">{info.connector_note}</p> : null}
      {tab === "available" && groups && available.length > 0 ? (
        <>
          <section aria-labelledby="apps-feeds">
            <h2 className="eyebrow" id="apps-feeds">{groups.feeds.title}</h2>
            <p className="s">{groups.feeds.note}</p>
            <div className="apps">{feeding.length === 0 ? <div className="placeholder">Every app that feeds a dashboard is connected.</div> : feeding.map(card)}</div>
          </section>
          {connectOnly.length > 0 ? (
            <details className="connect-only" data-testid="connect-only">
              <summary className="eyebrow">{groups.connect_only.title} ({connectOnly.length})</summary>
              <p className="s">{groups.connect_only.note}</p>
              <div className="apps">{connectOnly.map(card)}</div>
            </details>
          ) : null}
        </>
      ) : tab === "available" ? (
        <div className="apps">
          {available.length === 0
            ? <div className="placeholder">{apps.length === 0 ? "No apps are offered on this installation yet." : "Every discovered app is connected."}</div>
            : available.map(card)}
        </div>
      ) : null}

      {tab === "health" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Connection health</span>
            <span className="eyebrow" style={{ marginLeft: "auto" }}>{apps.length}</span></div>
          <div className="bd">
            {apps.map((a) => {
              const pill = statePill(a);
              return (
                <div className="row" key={a.provider}>
                  <div className="grow"><div className="t">{a.display_name}</div>
                    <div className="s">{a.verified || "Not yet verified"}</div></div>
                  <Pill tone={pill.tone}>{pill.label}</Pill>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {tab === "permissions" ? (
        <>
          <div className="card">
            <div className="hd"><span className="eyebrow">Capability grants · what each app may do</span></div>
            <div className="bd">
              {apps.every((a) => a.capabilities.length === 0) ? <div className="s">No app has a capability grant on this installation.</div> : null}
              {apps.flatMap((a) => a.capabilities.map((c) => (
                <div className="row" key={a.provider + c}>
                  <div className="grow mono">{c}</div>
                  <div className="colw mono">{a.provider}</div>
                </div>
              )))}
            </div>
          </div>
          <div className="card">
            <div className="hd"><span className="eyebrow">Context grants · what each app may be read as evidence</span>
              <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => go("sources")}>Open Sources</button></div>
            <div className="bd">
              {!deployment.sample ? <div className="s">No context grant is recorded on this deployment.</div> : null}
              {(deployment.sample ? Object.entries(CONTEXT_GRANTS) : []).map(([provider, g]) => (
                <div className="row" key={provider}>
                  <div className="colw mono">{provider}</div>
                  <div className="grow" style={{ flexWrap: "wrap", display: "flex", gap: 6 }}>
                    {g.allow.map((x) => <Pill key={x} tone="ok">ALLOW {x}</Pill>)}
                    {g.deny.map((x) => <Pill key={x} tone="bad">DENY {x}</Pill>)}
                  </div>
                </div>
              ))}
              <div className="s" style={{ marginTop: 8 }}>
                Capability grants (actions) and context grants (evidence) are separate — connecting an app never implies ingesting all its data.
              </div>
            </div>
          </div>
        </>
      ) : null}

      {deployment.sample ? <div className="demoflag">Setup cards render the runtime's ProviderSetupGuide — same descriptor, any surface.</div> : null}
    </section>
  );
}
