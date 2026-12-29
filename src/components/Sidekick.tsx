import { WorkflowCard } from "../components/interactive/WorkflowCard";
import type { ViewQuestion } from "../data/types";
import { useEffect, useRef, useState } from "react";
import type { DataClient } from "../data/client";
import type { Section } from "./Rail";
import type { ReplyAppState, SidekickContext, SidekickReply } from "../data/types";
import type { ContextApi, FollowupContext, FollowupPage, FollowupProposal } from "../data/context";
import { AppStateNote, Citations, Followups, ProvenanceBadge, ShapedBy } from "./SidekickExtras";
import { DocumentAnswer, MessageBoundary } from "./ContractFacts";
import { ErrorBoundary } from "./ErrorBoundary";
import type { FactConfirmationApi } from "../data/factConfirmation";
import { usePending } from "../hooks/usePending";
import { deployment } from "../data/deployment";
import { STILL_WORKING, sidekickFailureWords, useStillWorking } from "../data/sidekickWords";

export interface Msg {
  who: "you" | "sk"; text: string; provenance?: SidekickReply["provenance"]; actions?: { label: string; kind: string; ref?: string }[];
  // only the installed app sends these; a reply without them is drawn as it always was
  extras?: Pick<SidekickReply, "interactive_view" | "citations" | "grounded" | "extractive"> & { modelSelected?: boolean; appState?: ReplyAppState; proposals?: FollowupProposal[]; shaped?: FollowupContext; page?: FollowupPage;
    /** a document answer (it carries contract figures): drawn by DocumentAnswer, figures and quotations from one set of views */
    doc?: SidekickReply };
}

export function extrasOf(r: SidekickReply): Msg["extras"] {
  const f = r.followups;
  const proposals = Array.isArray(f) ? f : f?.proposals;
  const shaped = r.context ?? (f && !Array.isArray(f) ? f.context : undefined);
  // how much was cut and what the app adds: from the follow-ups, else from the context beside them
  const from = [f && !Array.isArray(f) ? f : undefined, shaped].filter(Boolean) as FollowupPage[];
  const pick = <K extends keyof FollowupPage>(k: K) => from.map((x) => x[k]).find((v) => v !== undefined);
  const page: FollowupPage = { total: pick("total"), shown: pick("shown"), truncated: pick("truncated"), notes: pick("notes") };
  const hasPage = page.truncated === true || (page.notes?.length ?? 0) > 0;
  const doc = r.resolution !== undefined || r.resolved_context !== undefined ? r : undefined;
  if (!r.citations?.length && !proposals?.length && !shaped && !hasPage && !r.app_state && !doc && !r.interactive_view) return undefined;
  return { interactive_view: r.interactive_view, citations: r.citations, grounded: r.grounded, extractive: r.extractive, modelSelected: r.model_selected, appState: r.app_state, proposals, shaped, page: hasPage ? page : undefined,
    doc };
}

// A seed carries a suggested prompt into the panel. `send:false` pre-fills the input and
// focuses it (the user edits before sending); `send:true` submits immediately so the panel
// opens straight onto the answer. `nonce` lets the same text re-trigger and is consumed once.
export interface SidekickSeed { text: string; send: boolean; nonce: number; }

export function Sidekick({ open, ctx, client, onClose, onResume, seed, go, context, openEntry, facts }:
  { open: boolean; ctx: SidekickContext; client: DataClient; onClose: () => void; onResume?: () => void;
    seed?: SidekickSeed | null; go?: (s: Section) => void;
    /** the installed app's context routes, when it offers them (follow-ups are applied through them) */
    context?: ContextApi | null; openEntry?: (id: string) => void;
    /** the installed app's routes to confirm a model's proposed figure, when it offers them (the server still decides who may) */
    facts?: FactConfirmationApi | null }) {
  const { pending: waitsNow } = usePending();            // what waits now, from the one store: an earlier answer is marked when it no longer agrees
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(0);
  const stillWorking = useStillWorking(pending > 0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const consumed = useRef<number>(0);

  useEffect(() => {
    if (open && msgs.length === 0) {
      setMsgs([{ who: "sk", text: "I carry your current context (shown above), so “this” always means what you're looking at. Ask a question, or describe in your own words what you want done." }]);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Consume a seed once per nonce: either submit it (path B — show the answer) or pre-fill and
  // focus the input (suggested-prompt path A) so the user can edit before sending.
  useEffect(() => {
    if (!open || !seed || seed.nonce === consumed.current) return;
    consumed.current = seed.nonce;
    if (seed.send) { void send(seed.text); }
    else { setInput(seed.text); requestAnimationFrame(() => inputRef.current?.focus()); }
  }, [open, seed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight; }, [msgs, stillWorking]);

  async function send(text: string, interactive?: ViewQuestion) {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { who: "you", text }]);
    setInput("");
    setPending((n) => n + 1);
    try {
      const reply = await client.askSidekick(interactive ? { ...ctx, interactive } : ctx, text);
      setMsgs((m) => [...m, { who: "sk", text: reply.text, provenance: reply.provenance, actions: reply.actions, extras: extrasOf(reply) }]);
      return reply;
    } catch (e) {
      // a refused or failed request must be said, not swallowed: the person asked something and is waiting
      const why = sidekickFailureWords(e);
      setMsgs((m) => [...m, { who: "sk", text: why }]);
    } finally { setPending((n) => n - 1); }
  }

  const drawer = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    const el = drawer.current;
    if (!el) return;
    if (open) {
      el.removeAttribute("inert");
      // ⌘K, the top bar and every other way in: the person types next, so the input takes focus (focus stayed in <main>: UIA-16);
      // closing gives it back to where it was
      opener.current = typeof document !== "undefined" ? document.activeElement : null;
      requestAnimationFrame(() => { if (inputRef.current && !inputRef.current.disabled) inputRef.current.focus(); });
    } else {
      el.setAttribute("inert", "");
      const back = opener.current as HTMLElement | null;
      opener.current = null;
      if (back && typeof back.focus === "function" && back.isConnected && back !== document.body) back.focus();
    }
  }, [open]);

  const objectLine = ctx.objectRef ? <> · Object <b>{ctx.objectRef}</b></> : null;

  return (
    <>
      <div className={`backdrop ${open ? "open" : ""}`} onClick={onClose} />
      {/* closed = out of the focus order AND the accessibility tree (it is only slid off-screen, so without this a keyboard user
          tabs into three invisible controls and a screen reader reads a panel nobody can see) */}
      <aside ref={drawer} className={`sk ${open ? "open" : ""}`} aria-label="Sidekick" aria-hidden={open ? undefined : true}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <div className="hd">
          <span className="logo" aria-hidden="true">◆</span><b>Sidekick</b>
          <button className="x" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="ctxchip">Project <b>{deployment.projectName}</b> · Section <b>{ctx.section}</b>{objectLine}</div>
        <ErrorBoundary resetKey={String(msgs.length)}>
        <div className="body" ref={bodyRef}>
          <WorkflowCard client={client} ctx={ctx} surface="drawer" ask={send} onResume={onResume} />
          {msgs.map((m, i) => (
            <div key={i} className={`msg ${m.who}`}>
              {m.provenance && <ProvenanceBadge provenance={m.provenance} />}
              {m.extras?.doc === undefined && m.text}
              {m.extras?.interactive_view && <WorkflowCard client={client} ctx={ctx} surface="drawer" ask={send} source={m.extras.interactive_view} />}
              {m.extras?.appState && <AppStateNote appState={m.extras.appState} pending={waitsNow} />}
              {m.extras?.doc !== undefined && <MessageBoundary><DocumentAnswer reply={m.extras.doc} api={facts ?? null} citations={m.extras.citations} grounded={m.extras.grounded} extractive={m.extras.extractive} modelSelected={m.extras.modelSelected} text={m.text} /></MessageBoundary>}
              {m.extras?.doc === undefined && m.extras?.citations && <MessageBoundary><Citations citations={m.extras.citations} grounded={m.extras.grounded} extractive={m.extras.extractive} modelSelected={m.extras.modelSelected} /></MessageBoundary>}
              {(m.extras?.proposals || m.extras?.page) && <Followups proposals={m.extras.proposals ?? []} api={context ?? null} page={m.extras.page} />}
              {m.extras?.shaped && <ShapedBy context={m.extras.shaped} openEntry={openEntry} />}
              {m.actions && (
                <div className="acts">
                  {m.actions.filter(a => !m.extras?.interactive_view || a.kind !== "open").map((a, j) => (
                    <button key={j} className={`btn sm ${a.kind === "edit" ? "" : "pri"}`}
                      onClick={() => {
                        if (a.kind === "navigate" && a.ref && go) { go(a.ref as Section); return; }
                        setMsgs((x) => [...x, { who: "sk", text: `✓ ${a.label}` }]);
                      }}>{a.label}</button>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div role="status" aria-live="polite">{stillWorking && <div className="msg sk">{STILL_WORKING}</div>}</div>
        </div>
        </ErrorBoundary>
        <div className="foot">
          <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") send(input); }}
            placeholder="Tell Sidekick what you want done…" />
          <button className="btn pri" onClick={() => send(input)}>Send</button>
        </div>
      </aside>
    </>
  );
}
