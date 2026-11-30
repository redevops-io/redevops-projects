import { useId } from "react";
import type { ContextKeySchema } from "../data/integrations";
import { summarize } from "../data/uiSchema";
import { SCOPE_WORDS, type ContextApi, type ContextEntry, type ContextState, type Declarations, type KeyDecl, type Kind, type Level } from "../data/context";

// Pieces the "Your context" screens share: what a screen is given, the words for an entry, and the choice of where an
// entry applies. Nothing here shows an id, a level, a ref or a key to a person: those become words.
export interface Env {
  api: ContextApi; decl: Declarations; state: ContextState;
  /** the store cannot be used (damaged, newer, unreadable): every control that would change it is disabled */
  locked: boolean;
  reload: () => Promise<void>;
  edit: (id: string | null, tab?: string) => void;
  /** the forms the app sends for settings with several parts, by key (absent where the app sends none) */
  schemas?: Record<string, ContextKeySchema>;
}

export const FOLLOWUP_KEY = "followup.rules";
export const PLACEHOLDERS: { label: string; token: string }[] = [
  { label: "Owner", token: "{owner}" }, { label: "Due date", token: "{due}" }, { label: "Payment terms", token: "{terms}" },
  { label: "Title prefix", token: "{prefix}" }, { label: "Today", token: "{today}" },
];

export const humanize = (n: string) => n.replace(/[_.]/g, " ");
/** a field name as a label: "due date" becomes "Due date" */
export const labelOf = (n: string) => { const h = humanize(n); return h.charAt(0).toUpperCase() + h.slice(1); };

export function declaredKeys(decl: Declarations): KeyDecl[] {
  return decl.capabilities.flatMap((c) => c.keys);
}
export function keyDecl(decl: Declarations, key: string, capability?: string): KeyDecl | undefined {
  const own = capability ? decl.capabilities.find((c) => c.capability_id === capability)?.keys.find((k) => k.key === key) : undefined;
  return own ?? declaredKeys(decl).find((k) => k.key === key);
}
/** the kind of entry a declared key is stored as */
export function kindOfRole(role: KeyDecl["role"]): Kind {
  return role === "constraint" ? "rule" : role === "convention" ? "convention" : role === "objective" ? "objective" : "preference";
}
export function inputKind(k: KeyDecl): "choice" | "bool" | "integer" | "number" | "list" | "text" {
  if (Array.isArray(k.choices) && k.choices.length > 0) return "choice";
  switch (k.type) {
    case "boolean": return "bool";
    case "integer": return "integer";
    case "number": return "number";
    case "string_list": return "list";
    default: return "text";
  }
}
export function normScopes(scopes: string[] | undefined | null, fallback: string[]): Level[] {
  const wanted = (scopes && scopes.length ? scopes : fallback).map((s) => String(s).toLowerCase());
  return (["global", "app", "workflow"] as Level[]).filter((l) => wanted.includes(l));
}

export function valueWords(v: unknown): string {
  if (v === true) return "Yes";
  if (v === false) return "No";
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(valueWords).join(", ");
  if (typeof v === "object") { try { return JSON.stringify(v); } catch { return ""; } }
  return String(v);
}

interface Rule { id?: string; title?: string; when?: { app?: string; collection?: string; field?: string; equals?: unknown }; then?: { app?: string; collection?: string; values?: Record<string, string> }[] }
export function asRule(v: unknown): Rule | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Rule) : null;
}

/** How an entry reads to a person: a headline, a line about its value, and what it does (only where the app says). */
export function entryWords(e: ContextEntry, decl: Declarations, schemas?: Record<string, ContextKeySchema>): { title: string; line: string; effect: string } {
  const own = e.key ? schemas?.[e.key] : undefined;
  if (own?.summary) return { title: own.title, line: summarize(own.summary, e.value, { ">=": "is at least", ">": "is more than", "<=": "is at most", "<": "is less than", "==": "is", "!=": "is not", in: "is one of", contains: "contains" }), effect: own.effect };
  if (e.kind === "term") return { title: `“${e.key}” means “${valueWords(e.value)}”`, line: "", effect: "" };
  if (e.kind === "note") return { title: e.text, line: "", effect: "" };
  if (e.key === FOLLOWUP_KEY || e.kind === "convention") {
    const r = asRule(e.value);
    const app = decl.applications.find((a) => a.id === r?.when?.app)?.name ?? r?.when?.app ?? "";
    const n = r?.then?.length ?? 0;
    return {
      title: r?.title || "A workflow of yours",
      line: r?.when ? `When ${humanize(String(r.when.field ?? ""))} in ${humanize(String(r.when.collection ?? ""))} (${app}) is “${valueWords(r.when.equals)}”, propose ${n} ${n === 1 ? "step" : "steps"}.` : "",
      effect: "",
    };
  }
  if (e.kind === "objective" && !e.key) return { title: e.text || valueWords(e.value), line: "", effect: "" };
  const k = keyDecl(decl, e.key, e.level === "workflow" ? e.ref : undefined);
  return { title: k?.description || humanize(e.key), line: e.text || valueWords(e.value), effect: k?.effect ?? "" };
}

/** What the installed workflows do not support (for example a limit that differs for one project), in the app's own words. */
export function UnsupportedNote({ decl }: { decl: Declarations }) {
  const items = (decl.unsupported ?? []).filter((u) => typeof u?.words === "string" && u.words.trim() !== "");
  if (items.length === 0) return null;
  return (
    <div className="ctx-unsupported" role="note" aria-label="What cannot be set here">
      {items.map((u, i) => <p key={i} className="s">{u.words}</p>)}
    </div>
  );
}

export const SOURCE_WORDS: Record<string, string> = { imported: "Imported", agent: "Added by a connected agent" };

/** the first thing a reach can point at: an application, or a workflow (the one being customised when there is one) */
export function defaultRef(level: Level, decl: Declarations, workflow?: string): string {
  return level === "app" ? decl.applications[0]?.id ?? "" : level === "workflow" ? workflow ?? decl.capabilities[0]?.capability_id ?? "" : "";
}

/** Where an entry applies, chosen in words. `allowed` is only what the declaration lets. */
export function ScopePicker({ legend, allowed, level, refId, onChange, decl, defaultWorkflow, fixedWorkflow, disabled }: {
  legend: string; allowed: Level[]; level: Level; refId: string; decl: Declarations; defaultWorkflow?: string; disabled?: boolean;
  /** the workflow is the one being customised: it is not asked again */
  fixedWorkflow?: boolean;
  onChange: (level: Level, ref: string) => void;
}) {
  const id = useId();
  const pick = (l: Level) => onChange(l, defaultRef(l, decl, defaultWorkflow));
  return (
    <fieldset className="ctx-scope" disabled={disabled}>
      <legend>{legend}</legend>
      {allowed.map((l) => (
        <label className="grant" key={l}><input type="radio" name={`scope-${id}`} checked={level === l} onChange={() => pick(l)} /> {SCOPE_WORDS[l]}</label>
      ))}
      {level === "app" && (
        <label>Which application
          <select value={refId} onChange={(e) => onChange("app", e.target.value)}>
            {decl.applications.length === 0 && <option value="">No application is installed</option>}
            {decl.applications.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      {level === "workflow" && !fixedWorkflow && (
        <label>Which workflow
          <select value={refId} onChange={(e) => onChange("workflow", e.target.value)}>
            {decl.capabilities.map((c) => <option key={c.capability_id} value={c.capability_id}>{c.title}</option>)}
          </select>
        </label>
      )}
    </fieldset>
  );
}
