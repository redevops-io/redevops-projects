import { useEffect, useMemo, useState } from "react";
import { TERM_SCOPES, refusalWords, type ContextEntry, type KeyDecl, type Kind, type Level, type NewEntry } from "../data/context";
import { FOLLOWUP_KEY, ScopePicker, UnsupportedNote, defaultRef, inputKind, kindOfRole, normScopes, valueWords, type Env } from "./ContextShared";

// Add or change one thing Sidekick should know. The choices are built from what the installed workflows declare: no
// application, workflow or setting is named here. Each filled-in field becomes one entry, all with the same reach.
type Target = string;                       // "cap:<id>" | "term" | "note" | "objective"
const CAP = "cap:";
const settable = (k: KeyDecl) => k.key !== FOLLOWUP_KEY && k.role !== "fact" && k.type !== "object";

function coerce(k: KeyDecl, raw: string): { value?: unknown; problem?: string } {
  switch (inputKind(k)) {
    case "bool": return { value: raw === "yes" };
    case "choice": return { value: (k.choices ?? []).find((c) => String(c) === raw) ?? raw };
    case "list": return { value: raw.split(",").map((x) => x.trim()).filter(Boolean) };
    case "integer": case "number": {
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n)) return { problem: "Enter a number." };
      if (inputKind(k) === "integer" && !Number.isInteger(n)) return { problem: "Enter a whole number." };
      if (typeof k.minimum === "number" && n < k.minimum) return { problem: `Enter ${k.minimum} or more.` };
      if (typeof k.maximum === "number" && n > k.maximum) return { problem: `Enter ${k.maximum} or less.` };
      return { value: n };
    }
    default: return { value: raw };
  }
}
const toRaw = (k: KeyDecl, v: unknown) => (inputKind(k) === "bool" ? (v === true ? "yes" : v === false ? "no" : "") : Array.isArray(v) ? v.join(", ") : v === undefined || v === null ? "" : String(v));

function FieldInput({ k, value, set, label, locked }: { k: KeyDecl; value: string; set: (v: string) => void; label: string; locked: boolean }) {
  const kind = inputKind(k);
  const hint = typeof k.minimum === "number" || typeof k.maximum === "number" ? `Between ${k.minimum ?? "any"} and ${k.maximum ?? "any"}.` : "";
  const usual = k.default !== undefined && k.default !== null ? `Usually: ${valueWords(k.default)}` : "";
  return (
    <label>{label}
      {kind === "choice" ? (
        <select value={value} disabled={locked} onChange={(e) => set(e.target.value)}>
          <option value="">Leave as it is</option>
          {(k.choices ?? []).map((c) => <option key={String(c)} value={String(c)}>{valueWords(c)}</option>)}
        </select>
      ) : kind === "bool" ? (
        <select value={value} disabled={locked} onChange={(e) => set(e.target.value)}>
          <option value="">Leave as it is</option><option value="yes">Yes</option><option value="no">No</option>
        </select>
      ) : (
        <input type={kind === "integer" || kind === "number" ? "number" : "text"} step={kind === "integer" ? 1 : kind === "number" ? "any" : undefined} min={kind === "integer" || kind === "number" ? k.minimum ?? undefined : undefined}
          max={kind === "integer" || kind === "number" ? k.maximum ?? undefined : undefined} value={value} disabled={locked} placeholder={usual || (kind === "list" ? "Separate with commas" : undefined)} onChange={(e) => set(e.target.value)} />
      )}
      {(hint || usual) && <span className="s">{[hint, kind === "choice" || kind === "bool" ? usual : ""].filter(Boolean).join(" ")}</span>}
    </label>
  );
}

export function ContextForm({ env, editing, onDone }: { env: Env; editing: ContextEntry | null; onDone: () => void }) {
  const { decl, api, locked } = env;
  const targetOf = (e: ContextEntry | null): Target => {
    if (!e) return decl.capabilities[0] ? CAP + decl.capabilities[0].capability_id : "note";
    if (e.kind === "term" || e.kind === "note") return e.kind;
    if (e.kind === "objective" && !e.key) return "objective";
    return CAP + (decl.capabilities.find((c) => c.keys.some((k) => k.key === e.key))?.capability_id ?? "");
  };
  const [target, setTarget] = useState<Target>(() => targetOf(editing));
  const [vals, setVals] = useState<Record<string, string>>({});
  const [word, setWord] = useState(""), [meaning, setMeaning] = useState(""), [text, setText] = useState("");
  const [scope, setScope] = useState<{ level: Level; ref: string }>({ level: "global", ref: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);

  // the screen remounts this form for another entry; a newer version of the same entry (after a reload) refills it
  useEffect(() => {
    setErrors({}); setProblem(null); setStale(false);
    setTarget(targetOf(editing));
    if (editing) {
      setScope({ level: editing.level, ref: editing.ref });
      if (editing.kind === "term") { setWord(editing.key); setMeaning(valueWords(editing.value)); }
      else if (editing.kind === "note" || (editing.kind === "objective" && !editing.key)) setText(editing.text || valueWords(editing.value));
      else {
        const k = declaredFor(editing.key);
        setVals({ [editing.key]: k ? toRaw(k, editing.value) : valueWords(editing.value) });
      }
    } else { setScope({ level: "global", ref: "" }); setVals({}); setWord(""); setMeaning(""); setText(""); }
  }, [editing?.id, editing?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  function declaredFor(key: string): KeyDecl | undefined { return decl.capabilities.flatMap((c) => c.keys).find((k) => k.key === key); }
  const cap = target.startsWith(CAP) ? decl.capabilities.find((c) => c.capability_id === target.slice(CAP.length)) : undefined;
  const keys = useMemo(() => (cap ? cap.keys.filter(settable) : []), [cap]);
  const shownKeys = editing && cap ? keys.filter((k) => k.key === editing.key) : keys;
  const filled = shownKeys.filter((k) => (vals[k.key] ?? "") !== "");

  const allowed: Level[] = cap
    ? (() => {
        const pool = filled.length ? filled : shownKeys;
        const sets = pool.map((k) => normScopes(k.scopes, ["global", "app", "workflow"]));
        const every = (["global", "app", "workflow"] as Level[]).filter((l) => sets.every((s) => s.includes(l)));
        return filled.length ? every : (["global", "app", "workflow"] as Level[]).filter((l) => sets.some((s) => s.includes(l)));
      })()
    : target === "term"
      // a word is written as free text, which has no application: only these two reaches make sense
      ? normScopes(decl.scopes, ["global", "app", "workflow"]).filter((l) => TERM_SCOPES.includes(l))
      : normScopes(decl.scopes, ["global", "app", "workflow"]);
  const scopeOk = allowed.includes(scope.level);
  // a reach the chosen fields do not allow is replaced, never silently sent
  useEffect(() => { if (!editing && !scopeOk && allowed[0]) setScope({ level: allowed[0], ref: defaultRef(allowed[0], decl, cap?.capability_id) }); }, [scopeOk, allowed.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: string, v: string) => setVals((m) => ({ ...m, [key]: v }));

  async function one(body: NewEntry): Promise<{ ok: boolean; warning?: string; error?: unknown }> {
    try { const r = await api.create(body); return { ok: true, warning: r.warning }; } catch (e) { return { ok: false, error: e }; }
  }

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setErrors({}); setNotices([]); setProblem(null); setStale(false); setBusy(true);
    const reach = { level: scope.level, ref: scope.level === "global" ? "" : scope.level === "workflow" && cap ? cap.capability_id : scope.ref };
    const out: string[] = [];
    const errs: Record<string, string> = {};
    try {
      if (editing) {
        const patch: Partial<NewEntry> & { version: number } = { version: editing.version };
        if (editing.kind === "term") { patch.key = word; patch.value = meaning; }
        else if (editing.kind === "note" || (editing.kind === "objective" && !editing.key)) patch.text = text;
        else {
          const k = declaredFor(editing.key);
          if (k) { const c = coerce(k, vals[editing.key] ?? ""); if (c.problem) { setErrors({ [editing.key]: c.problem }); return; } patch.value = c.value; }
          else { if (typeof editing.value !== "string") { setProblem("This entry cannot be changed here. Delete it and add it again."); return; } patch.value = vals[editing.key] ?? ""; }
        }
        try {
          const r = await api.update(editing.id, patch);
          out.push(r.warning ? `Saved. ${r.warning}` : "Saved.");
          await env.reload(); setNotices(out);
        } catch (e) { if ((e as { code?: string }).code === "stale") setStale(true); setProblem(refusalWords(e)); }
        return;
      }
      if (target === "term") {
        if (!word.trim() || !meaning.trim()) { setProblem("Write the word and what it means."); return; }
        const r = await one({ kind: "term", ...reach, key: word.trim(), value: meaning.trim() });
        if (!r.ok) { setProblem(refusalWords(r.error)); return; }
        out.push(r.warning ? `Saved. ${r.warning}` : "Saved."); setWord(""); setMeaning("");
      } else if (target === "note" || target === "objective") {
        if (!text.trim()) { setProblem(target === "note" ? "Write the note." : "Write the objective."); return; }
        const r = await one({ kind: target as Kind, ...reach, text: text.trim() });
        if (!r.ok) { setProblem(refusalWords(r.error)); return; }
        out.push(r.warning ? `Saved. ${r.warning}` : "Saved."); setText("");
      } else {
        if (filled.length === 0) { setProblem("Fill in at least one thing to change."); return; }
        const bodies: { k: KeyDecl; body: NewEntry }[] = [];
        for (const k of filled) {
          const c = coerce(k, vals[k.key]);
          if (c.problem) errs[k.key] = c.problem; else bodies.push({ k, body: { kind: kindOfRole(k.role), ...reach, key: k.key, value: c.value } });
        }
        if (Object.keys(errs).length) { setErrors(errs); return; }
        const left = { ...vals };
        for (const { k, body } of bodies) {
          const r = await one(body);
          if (r.ok) { out.push(`${k.description}: saved.${r.warning ? " " + r.warning : ""}`); delete left[k.key]; }
          else errs[k.key] = refusalWords(r.error);
        }
        setVals(left);
      }
      setErrors(errs); await env.reload(); setNotices(out);
    } finally { setBusy(false); }
  }

  const known = Boolean(editing && editing.kind !== "term" && editing.kind !== "note" && !(editing.kind === "objective" && !editing.key) && !declaredFor(editing.key));
  const group = (title: string, kind: Kind) => {
    const list = shownKeys.filter((k) => kindOfRole(k.role) === kind);
    if (list.length === 0) return null;
    return (
      <fieldset key={title}>
        <legend>{title}</legend>
        {list.map((k) => (
          <div key={k.key} className="ctx-field">
            <FieldInput k={k} value={vals[k.key] ?? ""} set={(v) => set(k.key, v)} label={k.description || k.key} locked={locked} />
            {k.effect && <p className="s ctx-effect">What it does: {k.effect}</p>}
            {errors[k.key] && <p role="alert" className="ctx-err">{errors[k.key]}</p>}
          </div>
        ))}
      </fieldset>
    );
  };

  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">{editing ? "Change what Sidekick knows" : "Tell Sidekick something"}</h2></div><div className="bd">
      <UnsupportedNote decl={decl} />
      <form className="form" noValidate onSubmit={(e) => void save(e)} aria-label={editing ? "Change an entry" : "Add an entry"}>
        {!editing && (
          <label>What would you like to customise
            <select value={target} onChange={(e) => { setTarget(e.target.value); setErrors({}); setProblem(null); }}>
              {decl.capabilities.map((c) => <option key={c.capability_id} value={CAP + c.capability_id}>{c.title}</option>)}
              <option value="term">Your own words</option>
              <option value="objective">An objective</option>
              <option value="note">A note</option>
            </select>
          </label>
        )}
        {cap && <p className="s">{cap.summary}</p>}
        {cap && group("Preferences", "preference")}
        {cap && group("Rules", "rule")}
        {cap && group("Objectives", "objective")}
        {known && editing && <label>{editing.key.replace(/[_.]/g, " ")}<input value={vals[editing.key] ?? ""} disabled={locked} onChange={(e) => set(editing.key, e.target.value)} /></label>}
        {target === "term" && (<>
          <label>Your word<input value={word} disabled={locked} maxLength={80} onChange={(e) => setWord(e.target.value)} /></label>
          <label>What it means<input value={meaning} disabled={locked} maxLength={400} onChange={(e) => setMeaning(e.target.value)} /></label>
        </>)}
        {(target === "note" || (target === "objective" && !cap)) && (
          <label>{target === "note" ? "Note" : "Objective"}<textarea rows={3} value={text} disabled={locked} maxLength={2000} onChange={(e) => setText(e.target.value)} /></label>
        )}
        {editing ? (
          <p className="s">It applies: {scope.level === "global" ? "everywhere" : scope.level === "app" ? "in one application" : "in one workflow"}. To change where, add it again and delete this one.</p>
        ) : (
          <>
          {target === "term" && <p className="s ctx-term-scope">A word is understood in the questions you type, which belong to no single application, so it can apply everywhere or in one workflow.</p>}
          <ScopePicker legend="Where should this apply?" allowed={allowed} level={scope.level} refId={scope.ref} decl={decl} disabled={locked}
            defaultWorkflow={cap?.capability_id} fixedWorkflow={Boolean(cap)} onChange={(level, ref) => setScope({ level, ref })} />
          </>
        )}
        {allowed.length === 0 && !editing && <p role="alert" className="ctx-err">These settings cannot be given one shared reach. Fill in fewer of them at once.</p>}
        <div className="actions">
          <button className="btn pri" type="submit" disabled={locked || busy || (!editing && allowed.length === 0)}>{editing ? "Save changes" : "Save"}</button>
          {editing && <button className="btn" type="button" onClick={onDone}>Close</button>}
        </div>
        <div aria-live="polite" className="ctx-live">{notices.map((n, i) => <p key={i} className="ctx-note">{n}</p>)}</div>
        {problem && <div role="alert" className="ctx-err"><p>{problem}</p>{stale && <button type="button" className="btn sm" onClick={() => { void env.reload(); setProblem(null); setStale(false); }}>Reload</button>}</div>}
      </form>
    </div></div>
  );
}
