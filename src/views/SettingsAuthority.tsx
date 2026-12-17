import { useCallback, useEffect, useState } from "react";
import { useAutoRetry } from "../hooks/useAutoRetry";
import { CouldNotLoad } from "../components/CouldNotLoad";
import { Pill } from "../components/Pill";
import type { AgentAuthority, AuthorityListing, DesktopApi } from "../data/desktop";

// Settings, Authority, in the installed app: what each connected agent is allowed, read from the app's authority store (the record
// the gateway checks on every call), not from the agent list. Nothing here can widen anything; giving and taking back permissions is
// done on the Agents screen.
const when = (s: number) => new Date(s * 1000).toLocaleString();
const STATE: Record<AgentAuthority["state"], { words: string; tone: "ok" | "mut" | "warn" | "bad" }> = {
  active: { words: "In force", tone: "ok" },
  expired: { words: "Ended", tone: "mut" },
  revoked: { words: "Revoked", tone: "mut" },
  missing: { words: "No authority: every call is refused", tone: "warn" },
};

function AgentAuthorityRow({ a }: { a: AgentAuthority }) {
  const st = STATE[a.state] ?? { words: a.state, tone: "mut" as const };
  const env = a.authority;
  return (
    <div className="row" data-testid="authority-agent">
      <div className="grow">
        <div className="t">{a.label} <Pill tone={st.tone}>{st.words}</Pill></div>
        {env ? (<>
          <div className="s">Issued {when(env.issued_at)} · {a.state === "revoked"
            ? (a.revoked_at ? `revoked ${when(a.revoked_at)}` : "revoked")
            : `${a.state === "expired" ? "ended" : "ends"} ${when(env.expires_at)}`}</div>
          <ul className="grants" aria-label={`What ${a.label} may do`}>
            {env.capabilities.map((c) => <li key={c.capability}><code>{c.capability}</code></li>)}
          </ul>
          <div className="s">
            At most {env.max_actions} actions, {env.max_parallel} at a time · {env.may_delegate ? "may hand its authority on" : "may not hand its authority on"}
            {" "}· {env.spend_usd > 0 ? `may spend up to $${env.spend_usd}` : "may spend nothing"} · approves nothing
          </div>
          <div className="s mono" title="The fingerprint of this authority as stored">Authority {env.digest.slice(0, 16)}…</div>
        </>) : (
          <div className="s">{a.state === "revoked" ? "Its authority was taken back." : "The authority store holds nothing for this agent, so the app refuses all its calls."}</div>
        )}
      </div>
    </div>
  );
}

export function SettingsAuthority({ desktop, onAgents }: { desktop: DesktopApi; onAgents?: () => void }) {
  const [listing, setListing] = useState<AuthorityListing | null>(null);
  const [broken, setBroken] = useState<unknown>(null);
  const load = useCallback(async () => {
    try { setListing(await desktop.authority!()); setBroken(null); } catch (e) { setBroken(e); }
  }, [desktop]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null && !listing, load);

  if (!listing) {
    return broken !== null
      ? <CouldNotLoad what="the agents' authority" meaning="so nothing is shown here, which does not mean no agent holds any" error={broken} onRetry={() => void load()} />
      : <div className="row" role="status"><div className="grow s">Loading…</div></div>;
  }
  if (!listing.available) return <div className="row"><div className="grow s">{listing.reason || "This app keeps no agent authority."}</div></div>;
  // connected agents first (including one the store holds nothing for, which is refused everything and should be seen); ended ones folded
  const connected = (a: AgentAuthority) => a.state === "active" || a.state === "missing";
  const inForce = listing.agents.filter(connected);
  const other = listing.agents.filter((a) => !connected(a));
  return (
    <>
      <div className="row"><div className="grow s">
        What each connected agent may do, as the app checks it on every call. An agent's authority lasts {listing.default_days ?? 30} days
        unless you chose otherwise (at most {listing.max_days ?? 90}). No agent can approve anything.
        {onAgents ? <> Give or take back permissions on the <button type="button" className="btn sm" onClick={onAgents}>Agents</button> screen.</> : null}
      </div></div>
      {inForce.length === 0 && <div className="row"><div className="grow s">No agent is connected now.</div></div>}
      {inForce.map((a) => <AgentAuthorityRow key={a.id} a={a} />)}
      {other.length > 0 && (
        <details>
          <summary className="s">Ended or revoked ({other.length})</summary>
          {other.map((a) => <AgentAuthorityRow key={a.id} a={a} />)}
        </details>
      )}
    </>
  );
}
