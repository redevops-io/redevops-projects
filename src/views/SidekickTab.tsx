import { WorkflowCard } from "../components/interactive/WorkflowCard";
import type { ViewQuestion } from "../data/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { Section } from "../components/Rail";
import type { DataClient } from "../data/client";
import type { MissionTemplate, SidekickContext, SidekickReply, SourceProposal } from "../data/types";
import { APP_ID } from "../data/mock";
import { Pill } from "../components/Pill";
import { deployment } from "../data/deployment";
import { AppStateNote, Citations, ProvenanceBadge } from "../components/SidekickExtras";
import { extrasOf, type Msg as ReplyMsg } from "../components/Sidekick";
import { DocumentAnswer, MessageBoundary } from "../components/ContractFacts";
import type { FactConfirmationApi } from "../data/factConfirmation";
import { STILL_WORKING, sidekickFailureWords, useStillWorking } from "../data/sidekickWords";

// The DEDICATED Sidekick tab (doc §2) — a full-page conversational surface, distinct from
// the floating Sidekick panel. Chat carries the current context so "this" is never
// ambiguous; Mission templates (doc §16) surface per-dependency readiness so Sidekick can
// complete missing setup before creating a Mission; Recent lists prior interactions.

type Tab = "chat" | "templates" | "recent";

const TABS: { id: Tab; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "templates", label: "Mission templates" },
  { id: "recent", label: "Recent" },
];

// Example recent interactions (doc §2). Clicking one prefills the chat input.
const RECENT = [
  "Connect Google Drive",
  "Why is Mission #4821 waiting?",
  "Show new Discovery findings",
];

interface Msg { who: "you" | "sk"; text: string; provenance?: SidekickReply["provenance"]; actions?: { label: string; kind: string; ref?: string }[]; extras?: ReplyMsg["extras"]; }

// A small pill/label style for the required-app and required-source chips (doc §16). Kept
// inline — no new styles.css classes.
const chipStyle: React.CSSProperties = {
  display: "inline-block", padding: "2px 9px", marginRight: 6, marginBottom: 6,
  borderRadius: 999, border: "1px solid var(--line)", background: "var(--panel-2)",
  fontSize: 11.5, fontFamily: '"JetBrains Mono", monospace', color: "var(--muted)",
};

function Chips({ items }: { items: string[] }) {
  if (!items.length) return null;
  return <div>{items.map((c) => <span key={c} style={chipStyle}>{c}</span>)}</div>;
}

function TemplateCard({ t, onConnect }: { t: MissionTemplate; onConnect: (label: string) => void }) {
  const [note, setNote] = useState<string | null>(null);
  const notReady = t.readiness.filter((r) => !r.ready);

  return (
    <div className="card">
      <div className="hd">
        <span className="eyebrow">{t.suggested_workflow}</span>
        <span style={{ marginLeft: "auto" }}>
          <Pill tone={notReady.length ? "warn" : "ok"}>
            {notReady.length ? `${notReady.length} to connect` : "Ready"}
          </Pill>
        </span>
      </div>
      <div className="bd">
        <div className="t" style={{ fontSize: 15, marginBottom: 8 }}>{t.goal}</div>

        {notReady.length ? (
          <div className="s" style={{ marginBottom: 10, color: "var(--warn)", fontWeight: 600 }}>
            Needs: {notReady.map((r) => r.label).join(", ")}
          </div>
        ) : null}

        <div className="eyebrow" style={{ marginBottom: 4 }}>Uses</div>
        <Chips items={[...t.required_capabilities, ...t.required_sources]} />

        {t.authority_requirements.length ? (
          <div className="s" style={{ margin: "8px 0" }}>
            Authority: {t.authority_requirements.join(" · ")}
          </div>
        ) : null}

        <div className="eyebrow" style={{ margin: "10px 0 4px" }}>Readiness</div>
        <ul className="steps-trace">
          {t.readiness.map((r) => (
            <li key={r.label}>
              <span className={`mk ${r.ready ? "done" : "todo"}`}>{r.ready ? "✓" : "○"}</span>
              <span className="grow">{r.label}</span>
              {r.ready
                ? <Pill tone="ok">Ready</Pill>
                : <button className="btn sm" onClick={() => onConnect(r.label)}>Connect {r.label}</button>}
            </li>
          ))}
        </ul>

        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn pri sm" onClick={() => setNote(
            notReady.length
              ? `Sidekick will connect ${notReady.map((r) => r.label).join(", ")} before creating this Mission.`
              : "Proposing a governed Mission — confirm to compile.",
          )}>Run</button>
          <button className="btn sm" onClick={() => setNote("Customize the steps, sources, and authority before running.")}>Customize</button>
        </div>
        {note ? <div className="s" style={{ marginTop: 8 }}>{note}</div> : null}
      </div>
    </div>
  );
}

export function SidekickTab({ client, go, ctx, facts }: { client: DataClient; go: (s: Section) => void; ctx: SidekickContext; facts?: FactConfirmationApi | null }) {
  const [tab, setTab] = useState<Tab>("chat");
  const { pending: tick } = usePending();
  const readTemplates = useCallback(() => client.getTemplates(ctx.projectId), [client, ctx.projectId]);
  const { data: templates, error: templatesError, failed: templatesFailed, reload: reloadTemplates } = useLiveRead<MissionTemplate[]>(readTemplates, tick);
  const [msgs, setMsgs] = useState<Msg[]>([
    { who: "sk", text: "I carry your current context (shown above), so “this” always means what you're looking at. Ask a question, or describe in your own words what you want done." },
  ]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(0);
  const stillWorking = useStillWorking(pending > 0);
  const [pendingSource, setPendingSource] = useState<SourceProposal | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight; }, [msgs, stillWorking]);

  // "use my … as context" routes to the confirm-first Source flow (doc §8), not a chat reply.
  function isSourceIntent(t: string): boolean {
    const s = t.toLowerCase();
    return s.includes("as context") ||
      ((s.includes("use my") || s.includes("use the")) &&
        /(database|postgres|drive|files|folder|pdfs?)/.test(s));
  }

  async function send(text: string, interactive?: ViewQuestion) {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { who: "you", text }]);
    setInput("");
    if (!interactive && isSourceIntent(text)) {
      const prop = await client.proposeSource(ctx.projectId, text);
      setPendingSource(prop);
      const lines = prop.sources.map((s) => `${s.kind} · ${s.location}`).join("; ") || "(nothing recognised)";
      const assume = prop.assumptions.length ? ` Assuming: ${prop.assumptions.join("; ")}.` : "";
      const ask = prop.questions.length ? ` First: ${prop.questions.join(" ")}` : "";
      setMsgs((m) => [...m, {
        who: "sk",
        text: `I'll add as context — ${lines}.${assume}${ask}`,
        actions: prop.sources.length && !prop.questions.length ? [{ label: "Looks right — connect", kind: "confirm_source" }] : [],
      }]);
      return;
    }
    setPending((n) => n + 1);
    try {
      const reply = await client.askSidekick(interactive ? { ...ctx, interactive } : ctx, text);
      setMsgs((m) => [...m, { who: "sk", text: reply.text, provenance: reply.provenance, actions: reply.actions, extras: extrasOf(reply) }]);
      return reply;
    } catch (e) {
      // the person is waiting for an answer: say what happened, in words that match the cause
      setMsgs((m) => [...m, { who: "sk", text: sidekickFailureWords(e) }]);
    } finally { setPending((n) => n - 1); }
  }

  // Reply-action handling: "setup" routes to where pieces connect; "confirm_source" commits
  // the confirm-first Source proposal; "commit" is a governed no-op stub; anything else echoes.
  async function runAction(a: { label: string; kind: string; ref?: string }) {
    if (a.kind === "navigate" && a.ref) { go(a.ref as Section); return; }   // hand off to the Mission surface
    if (a.kind === "setup") { go("sources"); return; }
    if (a.kind === "confirm_source" && pendingSource) {
      const created = await client.confirmSources(ctx.projectId, pendingSource.sources, "you");
      const names = created.map((c) => `${c.name} (${c.health.state})`).join(", ");
      setPendingSource(null);
      setMsgs((m) => [...m, { who: "sk", text: `✓ Added ${names}. It's on the Sources tab now.` }]);
      return;
    }
    setMsgs((m) => [...m, { who: "sk", text: `✓ ${a.label}` }]);
  }

  // Connect a template's missing dependency: an app is connected on the Apps screen, where its key is entered and checked with the app
  // (a one-click "connected" here would claim a connection nobody made); a source dependency routes to Add source.
  async function connectDep(label: string) {
    const provider = APP_ID[label];
    if (!provider) { go("sources"); return; }
    setMsgs((m) => [...m, { who: "sk", text: `${label} is connected on the Apps screen: open it under Available, enter its key, and press Connect & verify.` }]);
    go("apps");
  }

  const objectLine = ctx.objectRef ? <> · Object <b>{ctx.objectRef}</b></> : null;

  return (
    <section className="content">
      <div>
        <div className="eyebrow">Ask for something to be done, in your own words</div>
        <h1 className="h">Sidekick</h1>
      </div>

      <div className="ctxchip" style={{ border: "1px solid var(--line)", borderRadius: 8 }}>
        Project: <b>{deployment.projectName}</b> · Section: <b>{ctx.section}</b>{objectLine}
      </div>

      <div className="tabsrow" role="tablist">
        {TABS.map((t) => (
          <button role="tab" key={t.id} aria-selected={t.id === tab} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {tab === "chat" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Ask or describe a Mission</span></div>
          <div className="bd">
            <div ref={bodyRef} style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: 380, overflowY: "auto", marginBottom: 12 }}>
              <WorkflowCard client={client} ctx={ctx} surface="tab" ask={send} />
              {msgs.map((m, i) => (
                <div key={i} className={`msg ${m.who}`}>
                  {m.provenance && <ProvenanceBadge provenance={m.provenance} />}
                  {m.extras?.doc === undefined && m.text}
                  {m.extras?.interactive_view && <WorkflowCard client={client} ctx={ctx} surface="tab" ask={send} source={m.extras.interactive_view} />}
                  {m.extras?.appState && <AppStateNote appState={m.extras.appState} pending={tick} />}
                  {m.extras?.doc !== undefined && <MessageBoundary><DocumentAnswer reply={m.extras.doc} api={facts ?? null} citations={m.extras.citations} grounded={m.extras.grounded} extractive={m.extras.extractive} modelSelected={m.extras.modelSelected} text={m.text} /></MessageBoundary>}
                  {m.extras?.doc === undefined && m.extras?.citations && <MessageBoundary><Citations citations={m.extras.citations} grounded={m.extras.grounded} extractive={m.extras.extractive} modelSelected={m.extras.modelSelected} /></MessageBoundary>}
                  {m.actions && (
                    <div className="acts">
                      {m.actions.filter(a => !m.extras?.interactive_view || a.kind !== "open").map((a, j) => (
                        <button key={j} className={`btn sm ${a.kind === "edit" ? "" : "pri"}`}
                          onClick={() => runAction(a)}>{a.label}</button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              <div role="status" aria-live="polite">{stillWorking && <div className="msg sk">{STILL_WORKING}</div>}</div>
            </div>
            <textarea
              aria-label="Ask Sidekick"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(input); }}
              placeholder="Ask a question or describe a Mission…"
              rows={3}
              style={{ width: "100%", resize: "vertical", boxSizing: "border-box", padding: "10px 12px",
                borderRadius: 8, border: "1px solid var(--line)", background: "var(--panel-2)",
                color: "inherit", font: "inherit" }}
            />
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn pri" onClick={() => send(input)}>Send</button>
            </div>
          </div>
        </div>
      ) : null}

      {tab === "templates" ? (
        !templates
          ? (templatesFailed ? <CouldNotLoad what="the mission templates" meaning="so nothing is shown here, which does not mean there is nothing" error={templatesError} onRetry={() => void reloadTemplates()} /> : <div className="placeholder" role="status">Loading…</div>)
          : templates.length === 0
            ? <div className="placeholder" data-testid="templates-empty">No mission template is available here yet. A template is a ready-made request, such as a weekly contract review, with what it needs listed. You can still describe what you want on the Chat tab.</div>
            : <div>{templates.map((t) => <TemplateCard key={t.id} t={t} onConnect={connectDep} />)}</div>
      ) : null}

      {tab === "recent" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Recent interactions</span></div>
          <div className="bd">
            {!deployment.sample ? <div className="s">Nothing has been asked here yet.</div> : null}
            {(deployment.sample ? RECENT : []).map((r) => (
              <div className="row" key={r} style={{ cursor: "pointer" }}
                onClick={() => { setInput(r); setTab("chat"); }}>
                <div className="grow"><div className="t">{r}</div></div>
                <span className="s">Reuse</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {deployment.sample ? <div className="demoflag">Sidekick is the conversational control surface — LLM interprets · human confirms · Runtime compiles. Example replies via the mock Projects API client.</div> : null}
    </section>
  );
}
