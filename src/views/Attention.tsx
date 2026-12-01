import { useEffect, useState } from "react";
import { Pill } from "../components/Pill";
import type { Section } from "../components/Rail";
import type { DataClient } from "../data/client";
import type { AttentionItem, AttentionKind, Health } from "../data/types";
import { approvalRefOfId, cannotTell, clock, itemOf, type PendingSnapshot } from "../data/pending";
import { usePending } from "../hooks/usePending";
import { deployment } from "../data/deployment";

// P3 — one cross-Runtime "what needs me" queue. Every item is an AttentionItem projection
// (source_ref · kind · consequence · actions), grouped by kind into cards. Projects renders
// the truth the Runtimes surfaced; the action buttons route the user to where they resolve it.
// What waits in Approvals is read through the one store (data/pending.ts): when it cannot be read, this screen says so in a group of
// its own, and when it is only what was last known, it says that and labels each row.

type GroupKey = "approval" | "reconnect" | "clarification";

const GROUPS: { key: GroupKey; tone: Health; label: string; kinds: AttentionKind[] }[] = [
  { key: "approval", tone: "warn", label: "Approvals · Governance", kinds: ["approval"] },
  { key: "reconnect", tone: "bad", label: "Connectors", kinds: ["reconnect"] },
  { key: "clarification", tone: "mut", label: "Discovery · Clarifications",
    kinds: ["discovery_review", "clarification", "unmatched_identity"] },
];

const CANNOT_LABEL: Record<string, string> = {
  unavailable: "I cannot tell right now", stale: "I cannot confirm right now", unsupported: "This deployment cannot tell", forbidden: "Not shown here",
};

type Go = (s: Section, item?: string) => void;

// Where an item's primary action takes the user. An approval opens Approvals, focused on that item, where it is decided.
function destination(it: AttentionItem, approvals: boolean): { section: Section; item?: string } | null {
  const kind = it.kind;
  if (kind === "reconnect") return { section: "apps" };
  if (kind === "discovery_review") return { section: "discovery" };
  if (kind === "approval") {
    if (!approvals) return { section: "missions" };            // a deployment with no Approvals screen: its approvals live with the missions
    const ref = approvalRefOfId(it.id) ?? (it.source_refs ?? []).map((r) => approvalRefOfId(r)).find(Boolean) ?? null;
    const item = ref ? itemOf(ref) : null;
    return { section: "approvals", item: item ?? undefined };
  }
  if (kind === "unavailable") return approvals ? { section: "approvals" } : null;
  return null; // clarification / unmatched_identity — no-op for now
}

const open = (go: Go, d: { section: Section; item?: string }) => (d.item ? go(d.section, d.item) : go(d.section));

export function Attention({ client, go }: { client: DataClient; go: Go }) {
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { pending, desktop } = usePending();
  const approvals = desktop !== null;

  // read again whenever what is known about what waits changes (a decision, a new proposal, a state that is no longer an answer)
  useEffect(() => {
    let live = true;
    client.getAttention(deployment.projectId).then((a) => { if (live) { setItems(a); setFailed(null); } })
      .catch((e) => { if (live) setFailed(String((e as Error).message ?? e)); });
    return () => { live = false; };
  }, [client, pending.rev]);

  if (!items) return <section className="content">{failed ? <div className="card" role="alert"><div className="bd"><p>{failed}</p></div></div> : "Loading…"}</section>;

  const stale = pending.state === "stale";
  const all = items;
  const states = all.filter((it) => it.kind === "unavailable");
  const words = cannotTell(pending);
  const showCannot = states.length > 0 || words !== null;
  const nothing = pending.state === "ok" && all.length === 0;

  return (
    <section className="content">
      <div>
        <div className="eyebrow">Everything the system can't or shouldn't resolve without you</div>
        <h1 className="h">Attention</h1>
      </div>

      {stale && (
        <div className="banner warn" role="status" data-testid="attention-stale">
          <strong>Out of date.</strong> {pending.asOf ? `The approvals below are what was waiting at ${clock(pending.asOf)}.` : "The approvals below are what was last read."} They may have changed since, and none of them is counted as waiting now.
        </div>
      )}

      {showCannot && <CannotTell pending={pending} row={states[0]} go={go} approvals={approvals} />}

      {GROUPS.map((g) => {
        const group = all
          .filter((it) => g.kinds.includes(it.kind))
          .sort((a, b) => b.priority - a.priority);
        if (group.length === 0) return null;
        return (
          <div className="card" key={g.key}>
            <div className="hd">
              <Pill tone={g.tone}>{g.label}{g.key === "approval" && stale ? " · last known" : ""}</Pill>
              <span className="eyebrow" style={{ marginLeft: "auto" }}>{group.length}</span>
            </div>
            <div className="bd">
              {group.map((it) => {
                const dest = destination(it, approvals);
                const isApproval = it.kind === "approval";
                return (
                  <div className="row wrap" key={it.id}>
                    <div className="grow">
                      <div className="t">{it.title}</div>
                      <div className="s">{it.reason} · {it.consequence}</div>
                    </div>
                    {isApproval && it.requires_dismissal && <Pill tone="bad">Needs dismissal</Pill>}
                    {isApproval && stale && <Pill tone="mut">Last known</Pill>}
                    <button className="btn sm pri" aria-label={isApproval ? `${it.available_actions[0] ?? "Review"}: ${it.title}` : undefined}
                      onClick={() => { if (dest) open(go, dest); }}>
                      {it.available_actions[0] ?? "Review"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {nothing && <div className="card"><div className="bd">Nothing needs you right now.</div></div>}

      <div className="demoflag">One queue, many Runtimes — each item is an AttentionItem (source_ref · kind · consequence · actions).</div>
    </section>
  );
}

// "I cannot tell right now (reason)": a state, not a thing to decide. One group, one row, in the same words wherever the state came from.
function CannotTell({ pending, row, go, approvals }: { pending: PendingSnapshot; row?: AttentionItem; go: Go; approvals: boolean }) {
  const w = cannotTell(pending);
  const state = pending.state === "unreported" || pending.state === "ok" ? "unavailable" : pending.state;
  const title = w ? w.headline : row?.title ?? "I cannot tell right now what is waiting for you";
  const why = w ? w.detail : row?.reason ?? "";
  const dest = row ? destination(row, approvals) : approvals ? { section: "approvals" as Section } : null;
  return (
    <div className="card" data-testid="attention-cannot-tell" data-pending-state={state}>
      <div className="hd"><Pill tone="warn">{CANNOT_LABEL[state]}</Pill></div>
      <div className="bd">
        <div className="row wrap">
          <div className="grow">
            <div className="t">{title}</div>
            <div className="s">{why}{row?.consequence ? ` ${row.consequence}` : ""}</div>
          </div>
          {dest && <button className="btn sm" onClick={() => open(go, dest)}>{row?.available_actions[0] ?? "Open Approvals"}</button>}
        </div>
      </div>
    </div>
  );
}
