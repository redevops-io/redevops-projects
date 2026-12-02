import { useCallback } from "react";
import { Pill } from "../components/Pill";
import type { DataClient } from "../data/client";
import type { AttentionItem, AttentionKind, Health } from "../data/types";
import { askedBy, cardNamed, cannotTell, clock, insteadOfNothing, type PendingSnapshot } from "../data/pending";
import { lastRead } from "../data/when";
import { describeFailure } from "../data/failures";
import { destinationOfItem, openAt, type Go } from "../data/destinations";
import { usePending } from "../hooks/usePending";
import { CouldNotLoad } from "../components/CouldNotLoad";
import { useLiveRead } from "../hooks/useLiveRead";
import { deployment } from "../data/deployment";

// P3 — one cross-Runtime "what needs me" queue. Every item is an AttentionItem projection
// (source_ref · kind · consequence · actions), grouped by kind into cards. Projects renders
// the truth the Runtimes surfaced; the action buttons route the user to where they resolve it.
// The queue is read again while the screen stays open. What waits in Approvals is read through the one store (data/pending.ts): when it
// cannot be read, this screen says so in a group of its own, and when it is only what was last known, it says that and labels each row.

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

export function Attention({ client, go }: { client: DataClient; go: Go }) {
  const { pending, desktop, store } = usePending();
  const approvals = desktop !== null;
  const read = useCallback(async () => {
    const a = await client.getAttention(deployment.projectId);
    if (!Array.isArray(a)) throw new Error("the Attention queue was not a list");
    return a;
  }, [client]);
  const { data: items, error, failed, at, reload } = useLiveRead<AttentionItem[]>(read, pending);
  const retry = () => { void reload(); void store?.refresh(); };

  if (!items) return <section className="content">{failed ? <CouldNotLoad what="the Attention queue" error={error} onRetry={retry} /> : "Loading…"}</section>;

  const stale = pending.state === "stale";
  const states = items.filter((it) => it.kind === "unavailable");
  const words = cannotTell(pending);
  const showCannot = states.length > 0 || words !== null;
  const instead = insteadOfNothing(pending, failed);

  return (
    <section className="content">
      <div>
        <div className="eyebrow">Everything the system can't or shouldn't resolve without you</div>
        <h1 className="h">Attention</h1>
      </div>

      {failed && !words && <div className="banner warn" role="status">I could not read this queue again just now, so what is below may be out of date ({lastRead(at)}). {describeFailure(error).cause} I am still trying. <button className="btn sm" onClick={retry}>Try again</button></div>}

      {stale && (
        <div className="banner warn" role="status" data-testid="attention-stale">
          <strong>Out of date.</strong> {pending.asOf ? `The approvals below are what was waiting at ${clock(pending.asOf)}.` : "The approvals below are what was last read."} They may have changed since, and none of them is counted as waiting now.
        </div>
      )}

      {showCannot && <CannotTell pending={pending} row={states[0]} go={go} approvals={approvals} retry={retry} />}

      {items.length === 0 && !showCannot && <div className="card"><div className="bd">{instead ? instead.text : "No items need you right now."}</div></div>}

      {GROUPS.map((g) => {
        const group = items
          .filter((it) => g.kinds.includes(it.kind))
          .sort((a, b) => b.priority - a.priority);
        if (group.length === 0) return null;
        return (
          <div className="card" key={g.key}>
            <div className="hd">
              <Pill tone={g.tone}>{g.label}{g.key === "approval" && stale ? " · last known" : ""}</Pill>
              <span className="eyebrow" style={{ marginLeft: "auto" }}>{group.length}{failed || (g.key === "approval" && stale) ? " · last known" : ""}</span>
            </div>
            <div className="bd">
              {group.map((it) => {
                const dest = destinationOfItem(it, pending.cards, approvals, "missions");
                const isApproval = it.kind === "approval";
                const card = isApproval ? cardNamed([it.id, ...(it.source_refs ?? [])], pending.cards) : undefined;
                const dismissal = isApproval && (it.requires_dismissal || card?.requires_dismissal);
                return (
                  <div className="row wrap" key={it.id}>
                    <div className="grow">
                      <div className="t">{it.title}</div>
                      <div className="s">{it.reason} · {it.consequence}{card ? ` · asked by ${askedBy(card)}` : ""}</div>
                    </div>
                    {dismissal && <Pill tone="bad">Needs dismissal</Pill>}
                    {isApproval && stale && <Pill tone="mut">Last known</Pill>}
                    <button className="btn sm pri" aria-label={isApproval ? `${it.available_actions[0] ?? "Review"}: ${it.title}` : undefined}
                      onClick={() => { if (dest) openAt(go, dest); }}>
                      {it.available_actions[0] ?? "Review"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {deployment.sample ? <div className="demoflag">One queue, many Runtimes — each item is an AttentionItem (source_ref · kind · consequence · actions).</div> : null}
    </section>
  );
}

// "I cannot tell right now (reason)": a state, not a thing to decide. One group, one row, in the same words wherever the state came from.
function CannotTell({ pending, row, go, approvals, retry }: { pending: PendingSnapshot; row?: AttentionItem; go: Go; approvals: boolean; retry: () => void }) {
  const w = cannotTell(pending);
  const state = pending.state === "unreported" || pending.state === "ok" ? "unavailable" : pending.state;
  const title = w ? w.headline : row?.title ?? "I cannot tell right now what is waiting for you";
  const why = w ? w.detail : row?.reason ?? "";
  return (
    <div className="card" data-testid="attention-cannot-tell" data-pending-state={state}>
      <div className="hd"><Pill tone="warn">{CANNOT_LABEL[state]}</Pill></div>
      <div className="bd">
        <div className="row wrap">
          <div className="grow">
            <div className="t">{title}</div>
            <div className="s">{why}{row?.consequence ? ` ${row.consequence}` : ""}</div>
          </div>
          {approvals && <button className="btn sm" onClick={() => go("approvals")}>{row?.available_actions[0] ?? "Open Approvals"}</button>}
          <button className="btn sm" onClick={retry}>Try again</button>
        </div>
      </div>
    </div>
  );
}
