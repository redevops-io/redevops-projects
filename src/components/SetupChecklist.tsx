import { useCallback, useEffect, useMemo, useState } from "react";
import { Pill } from "./Pill";
import type { Section } from "../nav";
import type { DataClient } from "../data/client";
import type { Egress } from "../data/context";
import type { AgentListing, AllowedFolders } from "../data/desktop";
import type { AppCapability } from "../data/types";
import { appIdentity } from "../data/appIdentity";
import { deployment } from "../data/deployment";
import { modelAnswering, setupWords } from "../data/modelStatus";
import { storeClosed, useModelStatusRefresh } from "../hooks/useModelStatusRefresh";

// "Set up rAIls Apps": the first steps of the installed app, on Today and on Summary (audit TF-3). Each step is ticked from what the app
// itself answers, never from a click here: a selected model that can answer (GET /api/model-egress `answering`), a verified app connection
// (the apps list and /api/apps/connect-info), an active AI agent (GET /api/local-agents), a workflow run, and an allowed folder or a
// data source. A step the app could not answer for is "Not known", not ticked. The card is the same in both editions; only the
// folder step says where a folder is allowed (the Mac App Store build allows it in the app's own window). The workflow step is optional
// (a template needs two connected business apps): it is shown and labelled so, but not counted in "N of M left", and the card is gone
// once every other step is done.

export interface SetupReads {
  client: DataClient;
  /** the installed app's model setting; without it (a hosted page) there is no card */
  egress?: () => Promise<Egress>;
  agents?: () => Promise<AgentListing>;
  folders?: () => Promise<AllowedFolders>;
}

type Done = boolean | null;          // null: the app did not answer, so it is not known
export interface SetupState { model: Done; apps: Done; agent: Done; workflow: Done; folder: Done;
  /** while a model is selected but cannot answer (or that is not known): the app's words about it */
  modelWords?: string }

const HIDE_KEY = "aos.setup-checklist.hidden";
const verified = (a: AppCapability) => a.state === "VERIFIED_READ" || a.state === "VERIFIED_WRITE" || a.state === "MISSION_READY";

async function tell<T>(read: (() => Promise<T>) | undefined, done: (v: T) => Done): Promise<Done> {
  if (!read) return null;
  try { return done(await read()); } catch { return null; }
}

/** The first step from the model status: done only when the selected model can answer. A selected one whose key cannot be read is not
 *  done, and says why; so does a chosen one that is not selected only because it needs confirming again (the app's words). */
export function modelStep(e: Egress): Pick<SetupState, "model" | "modelWords"> {
  const model = modelAnswering(e);
  const words = model !== true ? setupWords(e) : "";
  return { model, ...(words ? { modelWords: words } : {}) };
}

export async function readSetup(r: SetupReads): Promise<SetupState> {
  const pid = deployment.projectId;
  let modelWords = "";
  const [model, apps, business, agent, workflow, folders, sources] = await Promise.all([
    tell(r.egress, (e) => {
      const step = modelStep(e);
      modelWords = step.modelWords ?? "";
      return step.model;
    }),
    tell(() => r.client.getApps(pid), (l) => Array.isArray(l) && l.some(verified)),
    tell(() => r.client.getAppsConnectInfo(), (i) => !!i?.business_apps?.some(verified)),
    tell(r.agents, (l) => l.agents.some((a) => a.active)),
    tell(() => r.client.getMissions(pid), (l) => Array.isArray(l) && l.length > 0),
    tell(r.folders, (f) => f.granted.length > 0),
    tell(() => r.client.getSources(pid), (l) => Array.isArray(l) && l.length > 0),
  ]);
  const any = (...d: Done[]): Done => (d.some((x) => x === true) ? true : d.every((x) => x === null) ? null : false);
  return { model, apps: any(apps, business), agent, workflow, folder: any(folders, sources), ...(modelWords ? { modelWords } : {}) };
}

interface Step { key: keyof SetupState; title: string; how: string; link: string; go: () => void; recheck?: string; optional?: boolean }

export function SetupChecklist({ reads, go, where }: { reads: SetupReads; go: (s: Section, item?: string) => void; where: "today" | "summary" }) {
  const [state, setState] = useState<SetupState | null>(null);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(HIDE_KEY) === "1"; } catch { return false; } });
  // whether the app's credential store was closed at the last read of the model status: then only that status is read again, every few
  // seconds, until the store opens (B8-01 N-L1); the whole card is read again when the page is returned to
  const [closed, setClosed] = useState(false);
  const egress = useMemo(() => reads.egress && (async () => { const e = await reads.egress!(); setClosed(storeClosed(e)); return e; }), [reads.egress]);
  const load = useCallback(async () => setState(await readSetup({ ...reads, egress })), [reads, egress]);
  const recheckModel = useCallback(async () => {
    if (!egress) return;
    let step: Pick<SetupState, "model" | "modelWords">;
    try { step = modelStep(await egress()); } catch { step = { model: null }; }
    setState((s) => {
      if (!s) return s;
      const { modelWords: _old, ...rest } = s;          // eslint-disable-line @typescript-eslint/no-unused-vars
      return { ...rest, ...step };
    });
  }, [egress]);
  const live = !!reads.egress && !deployment.sample && !hidden;
  useEffect(() => { if (reads.egress && !deployment.sample) void load(); }, [load, reads.egress]);
  useModelStatusRefresh(live ? load : null, closed, { poll: recheckModel });
  if (!reads.egress || deployment.sample || hidden || !state) return null;

  const name = appIdentity.name;
  const steps: Step[] = [
    { key: "model", title: "Choose a model", how: "Any OpenAI-compatible server: one on this computer or an address you enter. Nothing is sent until you authorize it.",
      link: "Settings › Models", go: () => go("settings", "models") },
    { key: "apps", title: "Connect your apps, or start the community suite",
      how: "Connect an application you already run (CRM, ERP, support, billing…), or start the community suite and connect its apps. Its dashboard then appears.",
      link: "Connections › Apps", go: () => go("apps") },
    { key: "agent", title: "Connect an AI agent", how: "Claude, Cursor or another MCP client, with only the permissions you grant.",
      link: "Connections › Agents", go: () => go("agents") },
    { key: "workflow", title: "Run a workflow template", how: "Start one of the ready-made workflows and follow it here.",
      link: "Automations › Workflows", go: () => go("workflows"), optional: true },
    { key: "folder", title: "Allow a folder",
      how: appIdentity.store ? `Allow it in the ${name} window, under Folders, then add it as a data source.` : "Add a folder of your documents as a data source.",
      link: "Connections › Data sources", go: () => go("sources") },
  ];
  const counted = steps.filter((s) => !s.optional);
  if (counted.every((s) => state[s.key] === true)) return null;
  const left = counted.filter((s) => state[s.key] !== true).length;
  const hide = () => { try { localStorage.setItem(HIDE_KEY, "1"); } catch { /* storage may be unavailable */ } setHidden(true); };

  return (
    <div className="card setup-checklist" data-testid={`setup-checklist-${where}`}>
      <div className="hd">
        <h2 className="eyebrow">Set up {name}</h2>
        <span className="s" style={{ marginLeft: 8 }}>{left} of {counted.length} left</span>
        <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => void load()}>Look again</button>
        <button className="btn sm" onClick={hide}>Hide</button>
      </div>
      <ol className="bd" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {steps.map((s, i) => {
          const d = state[s.key];
          return (
            <li className="row" key={s.key} data-step={s.key} data-done={d === true ? "yes" : d === false ? "no" : "unknown"}>
              <span className="grow">
                <span className="t">{i + 1}. {s.title}{s.optional ? " (optional)" : ""}</span>
                {s.key === "model" && d !== true && state.modelWords
                  ? <span className="s" role="status"> {state.modelWords}</span>
                  : <span className="s"> {s.how}</span>}
              </span>
              {d === true ? <Pill tone="ok">Done</Pill> : d === null ? <Pill tone="mut">Not known</Pill> : null}
              {d !== true && <button className="btn sm" aria-label={`${s.title}: open ${s.link}`} onClick={s.go}>{s.link}</button>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
