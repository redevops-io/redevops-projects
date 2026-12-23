import { useCallback, useEffect, useState } from "react";
import { useAutoRetry } from "../hooks/useAutoRetry";
import { CouldNotLoad } from "../components/CouldNotLoad";
import { usePending } from "../hooks/usePending";
import type { AgentListing, AgentSource, ClientSetup, Connected, DesktopApi, LocalAgent, Reconnected } from "../data/desktop";

// The agents on this computer. This is the only place an agent can be given a permission that changes something: it is
// given by the person, to one agent, for a limited time, and can be taken back at any moment.
const CLIENT_LABEL: Record<string, string> = { generic: "Another MCP client", "gemini-cli": "Gemini CLI", "claude-desktop": "Claude Desktop",
  "claude-code": "Claude Code", cursor: "Cursor", "local-model": "A local model" };
const day = (s: number) => new Date(s * 1000).toLocaleDateString();
// The app's label tells two agents whose names read the same apart (it appends the id); the name alone is only for an app that sends no label.
const shown = (a: LocalAgent) => a.label || a.name;
const when = (s: number) => new Date(s * 1000).toLocaleString();
// "Connected" only on the app's evidence (`health`): a request with the agent's token since the app started. An app that predates `health`
// sends only whether the agent is revoked.
const STATUS: Record<string, [string, string]> = { connected: ["Connected", "ok"], not_seen: ["Not confirmed yet", "mut"],
  needs_settings: ["Needs new settings", "warn"], needs_reconnect: ["Reconnect needed", "warn"], revoked: ["Revoked", "mut"] };
const status = (a: LocalAgent): [string, string] =>
  !a.active ? ["Revoked", "mut"] : a.health ? (STATUS[a.health.state] ?? ["Not confirmed yet", "mut"]) : ["Connected", "ok"];

// The documents one agent may read. Nothing is readable by an agent until the person ticks it here, and the choice is kept
// only for this session of the app; the app's own words for a refusal are shown as sent.
function AgentSources({ desktop, agent }: { desktop: DesktopApi; agent: string }) {
  const [sources, setSources] = useState<AgentSource[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const [broken, setBroken] = useState(false);
  const load = useCallback(async () => {
    try {
      const s = await desktop.agentSources(agent);
      setSources(s); setTicked(new Set(s.filter((x) => x.allowed).map((x) => x.source_id))); setBroken(false); setError(null);
    } catch (e) { setBroken(true); setError((e as Error).message || "That did not work."); }
  }, [desktop, agent]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken, load);

  async function save() {
    setBusy(true); setError(null); setSaved(null);
    try {
      const ids = (sources ?? []).filter((s) => ticked.has(s.source_id)).map((s) => s.source_id);
      await desktop.setAgentSources(agent, ids);
      await load();
      setSaved((sources ?? []).filter((s) => ids.includes(s.source_id)).map((s) => s.name));
    } catch (e) { setError((e as Error).message || "That did not work, and nothing was changed."); } finally { setBusy(false); }
  }
  const toggle = (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allowedNow = (sources ?? []).filter((s) => s.allowed).map((s) => s.name);

  return (
    <fieldset className="agent-sources" aria-busy={sources === null}>
      <legend>Documents this agent may read</legend>
      <p className="s">Nothing is readable by an agent until you tick it here. The agent can then read passages of exactly the sources you tick. Your choice ends when a source is removed, when you sign out, or when the app restarts; you will have to choose again.</p>
      {sources === null ? (broken ? <p className="s">Which documents this agent may read could not be loaded. <button type="button" className="btn sm" onClick={() => void load()}>Try again</button></p> : <p className="s" role="status">Loading…</p>) : (<>
        <p className="s">May read now: {allowedNow.length ? allowedNow.join(", ") : "none"}.</p>
        {sources.length === 0 ? <p className="s">There are no documents to choose from. Add one under Connections, Data sources.</p> : (
          <div className="agent-source-list">
            {sources.map((s) => (
              <label className="grant" key={s.source_id}><input type="checkbox" checked={ticked.has(s.source_id)} onChange={() => toggle(s.source_id)} /> {s.name}</label>
            ))}
          </div>
        )}
        {sources.length > 0 && <button type="button" className="btn sm pri" disabled={busy} onClick={() => void save()}>Save</button>}
        <div aria-live="polite">{saved && <p className="ctx-note">Saved. This agent may read: {saved.length ? saved.join(", ") : "none"}.</p>}</div>
      </>)}
      {error && <p role="alert" className="ctx-err">{error}</p>}
    </fieldset>
  );
}

// The settings for each client after a connect, in the build that returns them (the Mac App Store build): the token is in them, shown
// this once and kept nowhere by this page; leaving the page forgets them. Every client's settings start the app's helper, which checks
// it is talking to the app before it sends the token; the bare web address (advanced) is folded away with its warning.
function ClientSetups({ setups, notes }: { setups: ClientSetup[]; notes?: string[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(s: ClientSetup) {
    try { await navigator.clipboard.writeText(s.text); setCopied(`Copied the settings for ${s.title}.`); }
    catch { setCopied(`Copying did not work here. Select the settings for ${s.title} and copy them.`); }
  }
  const block = (s: ClientSetup) => (
    <div className="agent-setup" key={s.client}>
      <h3 className="t">{s.title}</h3>
      <p className="s">{s.where}</p>
      <pre className="technical" tabIndex={0}>{s.text}</pre>
      <button type="button" className="btn sm" onClick={() => void copy(s)} aria-label={`Copy the settings for ${s.title}`}>Copy</button>
    </div>
  );
  const advanced = setups.filter((s) => s.advanced);
  return (
    <div role="group" aria-label="Settings for each MCP client">
      {setups.filter((s) => !s.advanced).map(block)}
      {(notes ?? []).map((n) => <p className="s" key={n}>{n}</p>)}
      {advanced.length > 0 && (
        <details className="agent-advanced"><summary>Advanced: a web address instead of the helper</summary>{advanced.map(block)}</details>
      )}
      <div aria-live="polite">{copied && <p className="ctx-note">{copied}</p>}</div>
    </div>
  );
}

export function Agents({ desktop }: { desktop: DesktopApi }) {
  const { store } = usePending();
  const [listing, setListing] = useState<AgentListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [client, setClient] = useState("generic");
  const [days, setDays] = useState(30);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [made, setMade] = useState<Connected | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [reconnected, setReconnected] = useState<{ name: string; result: Reconnected } | null>(null);
  const [reconnecting, setReconnecting] = useState<string | null>(null);

  const [broken, setBroken] = useState<unknown>(null);
  const load = useCallback(async () => {
    try { const l = await desktop.agents(); setListing(l); setBroken(null); } catch (e) { setBroken(e); }
  }, [desktop]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null, load);

  const toggle = (g: string) => setTicked((t) => { const n = new Set(t); if (n.has(g)) n.delete(g); else n.add(g); return n; });

  async function connect(e: React.FormEvent) {
    e.preventDefault(); setError(null); setMade(null);
    try {
      setMade(await desktop.connect(name, [...ticked], days, client));
      setName(""); setTicked(new Set()); await load();
    } catch (x) { setError((x as Error).message); }
  }

  async function reconnect(a: LocalAgent) {
    if (!desktop.reconnect) return;
    setError(null); setReconnected(null); setReconnecting(a.id);
    try { setReconnected({ name: shown(a), result: await desktop.reconnect(a.id) }); await load(); }
    catch (x) { setError((x as Error).message); } finally { setReconnecting(null); }
  }

  async function revoke(id: string) {
    setError(null); setConfirming(null);
    try { await desktop.revoke(id); void store?.refresh(); await load(); } catch (x) { setError((x as Error).message); }
  }

  if (!listing) return <section className="content">{broken !== null ? <CouldNotLoad what="the connected agents" meaning="so nothing is shown here, which does not mean there is nothing" error={broken} onRetry={() => void load()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
  const meaning = new Map(listing.grantable.map((g) => [g.grant, g.meaning]));
  const group = (changes: boolean, legend: string) => {
    const items = listing.grantable.filter((g) => g.changes === changes);
    return items.length === 0 ? null : (
      <fieldset>
        <legend>{legend}</legend>
        {items.map((g) => (
          <label className="grant" key={g.grant}><input type="checkbox" checked={ticked.has(g.grant)} onChange={() => toggle(g.grant)} /> <code>{g.grant}</code> <span className="s">{g.meaning}</span></label>
        ))}
      </fieldset>
    );
  };
  return (
    <section className="content">
      <div><div className="eyebrow">Each agent has its own permissions, for a limited time</div><h1 className="h">Connected agents</h1></div>
      {error && <div className="card" role="alert"><div className="bd"><p>{error}</p></div></div>}
      {made && made.token_shown_once && !(made.setup && made.setup.length > 0) && (
        <div className="card" role="alert"><div className="hd"><h2 className="eyebrow">Added: {shown(made.agent)}</h2></div><div className="bd">
          <p>The app could not produce settings for your agent's app, and in this build the token exists only in those settings, so this
            agent cannot be used. Revoke it, and connect it again.</p>
        </div></div>
      )}
      {made && made.setup && made.setup.length > 0 && (
        <div className="card" role="status"><div className="hd"><h2 className="eyebrow">Added: {shown(made.agent)}</h2></div><div className="bd">
          {made.token_shown_once ? (
            // the Mac App Store build: no other app may read this app's files, so the token is in the settings, this once
            <p>Copy the settings for your agent's app now. They hold this agent's token, which is shown only this once: the app keeps only a
              fingerprint of it, and this page forgets it when you leave. If it is lost, revoke this agent and connect it again.</p>
          ) : (
            // every other build: the token is in a file only your user account can read, and the settings name that file
            <p>Copy the settings for your agent's app. They name the file that holds this agent's token; the token itself is not shown here.
              Keep that file: if it is removed, press Reconnect on this agent to write a new token to the same file.</p>
          )}
          <ClientSetups setups={made.setup} notes={made.setup_notes} />
          {!made.token_shown_once && made.token_file && <p className="s">Token file: <code>{made.token_file}</code>.</p>}
          <p className="s">It is shown as connected once its client reaches the app. Its permissions end in {made.expires_in_days} days.</p>
        </div></div>
      )}
      {made && !made.token_shown_once && !(made.setup && made.setup.length > 0) && (
        <div className="card" role="status"><div className="hd"><h2 className="eyebrow">Added: {shown(made.agent)}</h2></div><div className="bd">
          <p>Add this server to the agent's settings. It names the file that holds the token; the token itself is not shown.</p>
          <pre className="technical" tabIndex={0}>{JSON.stringify({ mcpServers: { rails: made.mcp_server } }, null, 2)}</pre>
          <p className="s">Token file: <code>{made.token_file}</code>. It is shown as connected once its client reaches the app. Its permissions end in {made.expires_in_days} days.</p>
        </div></div>
      )}
      {reconnected && (
        <div className="card" role="status"><div className="hd"><h2 className="eyebrow">Reconnected: {reconnected.name}</h2></div><div className="bd">
          <p>It has a new token, in the same file as before; the old one no longer works. It keeps its name and permissions. Settings that
            already name that file work again once its client restarts; otherwise use these. They name the file, not the token.</p>
          <ClientSetups setups={reconnected.result.setup} notes={reconnected.result.setup_notes} />
          <p className="s">It is shown as connected once its client reaches the app.</p>
        </div></div>
      )}
      <div className="card"><div className="hd"><h2 className="eyebrow">Agents</h2></div><div className="bd">
        {listing.agents.length === 0 && <div className="placeholder">No agent is connected.</div>}
        {listing.agents.map((a) => (
          <div className="row agent-row" key={a.id}>
            <div className="grow">
              <div className="t">{shown(a)} <span className={`pill ${status(a)[1]}`}>{status(a)[0]}</span></div>
              <div className="s">{CLIENT_LABEL[a.client] ?? a.client} · connected {day(a.created_at)}
                {a.health?.last_seen_at ? ` · last reached the app ${when(a.health.last_seen_at)}` : ""}</div>
              {a.active && a.health && (a.health.state !== "connected" || a.health.action) && <p className="s agent-health">{a.health.detail}</p>}
              {a.active && a.health?.action === "reconnect" && desktop.reconnect && (
                <button type="button" className="btn sm pri" disabled={reconnecting === a.id} onClick={() => void reconnect(a)}
                  aria-label={`Reconnect ${shown(a)}`}>Reconnect</button>
              )}
              {a.active && a.health?.action === "copy_settings" && a.health.setup && a.health.setup.length > 0 && (
                <div className="agent-new-settings" aria-label={`New settings for ${shown(a)}`} role="group">
                  <h3 className="eyebrow">New settings for {shown(a)}</h3>
                  <ClientSetups setups={a.health.setup} notes={a.health.setup_notes} />
                </div>
              )}
              <ul className="grants">{a.grants.map((g) => <li key={g}><code>{g}</code> <span className="s">{meaning.get(g) ?? ""}</span></li>)}</ul>
              {a.active && <AgentSources desktop={desktop} agent={a.id} />}
            </div>
            {a.active && (confirming === a.id ? (
              <span role="group" aria-label={`Revoke ${shown(a)}?`}>
                <span className="s">Its waiting requests can then no longer be approved.</span>{" "}
                <button className="btn sm pri" onClick={() => void revoke(a.id)}>Revoke now</button>{" "}
                <button className="btn sm" onClick={() => setConfirming(null)}>Keep</button>
              </span>
            ) : <button className="btn sm" onClick={() => setConfirming(a.id)} aria-label={`Revoke ${shown(a)}`}>Revoke</button>)}
          </div>
        ))}
      </div></div>
      <div className="card"><div className="hd"><h2 className="eyebrow">Connect an agent</h2></div><div className="bd">
        <p className="s">Here you choose each permission yourself. An agent connected from the app's window (AI agents) gets only these
          three, for 30 days: projects.read, missions.read and sources.read; connect it here to give it more. No agent can approve anything:
          approving is yours alone, on the Approvals screen.</p>
        <form onSubmit={(e) => void connect(e)} className="form">
          <label>Name <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></label>
          <label>Client <select value={client} onChange={(e) => setClient(e.target.value)}>{listing.clients.map((c) => <option key={c} value={c}>{CLIENT_LABEL[c] ?? c}</option>)}</select></label>
          <label>Days <input type="number" min={1} max={listing.max_days} value={days} onChange={(e) => setDays(Number(e.target.value))} required /></label>
          {group(false, "See")}
          {group(true, "Make changes")}
          <p className="s">Records and new media files are saved at once. Installing an application, and every change to anything else, waits for your approval here.</p>
          <button className="btn pri" type="submit" disabled={!name.trim() || ticked.size === 0}>Connect</button>
        </form>
      </div></div>
    </section>
  );
}
