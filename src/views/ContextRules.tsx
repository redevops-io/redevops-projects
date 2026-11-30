import { useId, useMemo, useRef, useState } from "react";
import { refusalWords, type ContextEntry, type Level } from "../data/context";
import { FOLLOWUP_KEY, PLACEHOLDERS, ScopePicker, UnsupportedNote, asRule, humanize, keyDecl, labelOf, normScopes, valueWords, type Env } from "./ContextShared";

// A workflow of the person's own: "when this happens in an application, propose these steps". It is a form, never
// JSON, and it is built from what the installed applications declare. What it saves is the follow-up rule the app
// documents: {id, title, when: {app, collection, field, equals}, then: [{app, collection, values}]}.
interface Step { app: string; collection: string; values: Record<string, string> }
interface Draft { name: string; app: string; collection: string; field: string; equals: string; steps: Step[] }
const MAX_STEPS = 5;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "rule";

export function ContextRules({ env, editing, onDone }: { env: Env; editing: ContextEntry | null; onDone: () => void }) {
  const { decl, api, locked } = env;
  const equalsId = useId();
  const rules = env.state.entries.filter((e) => e.key === FOLLOWUP_KEY);
  const blank = (): Draft => ({ name: "", app: "", collection: "", field: "", equals: "", steps: [{ app: "", collection: "", values: {} }] });
  const fromEntry = (e: ContextEntry | null): Draft => {
    const r = asRule(e?.value);
    if (!e || !r) return blank();
    return {
      name: r.title ?? "", app: r.when?.app ?? "", collection: r.when?.collection ?? "", field: r.when?.field ?? "", equals: valueWords(r.when?.equals),
      steps: (r.then?.length ? r.then : [{}]).slice(0, MAX_STEPS).map((s) => ({ app: s.app ?? "", collection: s.collection ?? "", values: { ...(s.values ?? {}) } })),
    };
  };
  const [openId, setOpenId] = useState<string | null>(editing?.key === FOLLOWUP_KEY ? editing.id : null);
  const current = openId ? rules.find((r) => r.id === openId) ?? null : null;
  const [d, setD] = useState<Draft>(() => fromEntry(editing?.key === FOLLOWUP_KEY ? editing : null));
  const [scope, setScope] = useState<{ level: Level; ref: string }>(() => ({ level: editing?.key === FOLLOWUP_KEY ? editing.level : "global", ref: editing?.key === FOLLOWUP_KEY ? editing.ref : "" }));
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const lastFocus = useRef<Record<number, string>>({});

  const allowed = normScopes(keyDecl(decl, FOLLOWUP_KEY)?.scopes, ["global"]);
  const appOf = (id: string) => decl.applications.find((a) => a.id === id);
  const collOf = (app: string, c: string) => appOf(app)?.collections.find((x) => x.name === c);
  const whenFields = collOf(d.app, d.collection)?.fields ?? [];
  const whenField = whenFields.find((f) => f.name === d.field);
  const sourceChips = useMemo(() => whenFields.map((f) => ({ label: humanize(f.name), token: `{${f.name}}` })), [whenFields]);
  const allowedTokens = useMemo(() => new Set([...sourceChips, ...PLACEHOLDERS].map((c) => c.token)), [sourceChips]);

  const patch = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const patchStep = (i: number, p: Partial<Step>) => setD((x) => ({ ...x, steps: x.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) }));

  function startNew() { setOpenId(null); setD(blank()); setScope({ level: "global", ref: "" }); setProblems([]); setSaved(null); }
  function startEdit(e: ContextEntry) { setOpenId(e.id); setD(fromEntry(e)); setScope({ level: e.level, ref: e.ref }); setProblems([]); setSaved(null); }

  function insert(i: number, token: string) {
    const field = lastFocus.current[i] ?? collOf(d.steps[i].app, d.steps[i].collection)?.fields[0]?.name;
    if (!field) return;
    const el = inputs.current[`${i}:${field}`];
    const cur = d.steps[i].values[field] ?? "";
    const at = el && el.selectionStart !== null ? el.selectionStart : cur.length;
    const end = el && el.selectionEnd !== null ? el.selectionEnd : at;
    const next = cur.slice(0, at) + token + cur.slice(end);
    patchStep(i, { values: { ...d.steps[i].values, [field]: next } });
    requestAnimationFrame(() => { const e2 = inputs.current[`${i}:${field}`]; if (e2) { e2.focus(); e2.setSelectionRange(at + token.length, at + token.length); } });
  }

  function check(): string[] {
    const out: string[] = [];
    if (!d.name.trim()) out.push("Give the workflow a name.");
    if (!d.app || !d.collection || !d.field) out.push("Say what starts it: an application, a list in it and a field of that list.");
    else if (d.equals.trim() === "") out.push("Say which value starts it.");
    d.steps.forEach((s, i) => {
      const where = `Step ${i + 1}`;
      const c = collOf(s.app, s.collection);
      if (!s.app || !s.collection || !c) { out.push(`${where}: choose an application and a list.`); return; }
      const filled = Object.entries(s.values).filter(([, v]) => v.trim() !== "");
      if (filled.length === 0) out.push(`${where}: fill in at least one field.`);
      for (const f of c.fields) if (f.required && !(s.values[f.name] ?? "").trim()) out.push(`${where}: ${humanize(f.name)} is needed.`);
      for (const [, v] of filled) for (const m of v.match(/\{[^{}]*\}/g) ?? []) if (!allowedTokens.has(m)) out.push(`${where}: ${m} is not something Sidekick can fill in. Use the buttons to add one.`);
    });
    return out;
  }

  const existingIds = new Set(rules.filter((r) => r.id !== openId).map((r) => asRule(r.value)?.id));
  function ruleId(): string {
    const keep = asRule(current?.value)?.id;
    if (keep) return keep;
    const base = slug(d.name); let id = base, n = 2;
    while (existingIds.has(id)) id = `${base}-${n++}`;
    return id;
  }

  async function save(ev: React.FormEvent) {
    ev.preventDefault(); setSaved(null); setStale(false);
    const found = check(); setProblems(found);
    if (found.length) return;
    const value = {
      id: ruleId(), title: d.name.trim(),
      when: { app: d.app, collection: d.collection, field: d.field, equals: d.equals },
      then: d.steps.map((s) => ({ app: s.app, collection: s.collection, values: Object.fromEntries(Object.entries(s.values).filter(([, v]) => v.trim() !== "")) })),
    };
    const reach = scope.level === "global" ? {} : { level: scope.level, ref: scope.ref };
    setBusy(true);
    try {
      if (current) await api.update(current.id, { version: current.version, value });
      else await api.create({ kind: "convention", ...reach, key: FOLLOWUP_KEY, value });
      await env.reload();
      setSaved(current ? "Saved." : "Saved. It is switched on."); startNewAfterSave();
    } catch (e) {
      setProblems([refusalWords(e)]); setStale((e as { code?: string }).code === "stale");
    } finally { setBusy(false); }
  }
  function startNewAfterSave() { setOpenId(null); setD(blank()); setScope({ level: "global", ref: "" }); }

  const choose = (label: string, value: string, set: (v: string) => void, options: { value: string; label: string }[]) => (
    <label>{label}
      <select value={value} disabled={locked} onChange={(e) => set(e.target.value)}>
        <option value="">Choose…</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const apps = decl.applications.map((a) => ({ value: a.id, label: a.name }));
  const colls = (app: string) => (appOf(app)?.collections ?? []).map((c) => ({ value: c.name, label: humanize(c.name) }));

  return (
    <div className="ctx-stack">
      <UnsupportedNote decl={decl} />
      <div className="card"><div className="hd"><h2 className="eyebrow">Your workflows</h2></div><div className="bd">
        {rules.length === 0 && <div className="placeholder">You have not defined a workflow yet.</div>}
        {rules.map((r) => (
          <div className="row" key={r.id}>
            <div className="grow"><div className="t">{asRule(r.value)?.title || "A workflow of yours"}</div><div className="s">{r.enabled ? "On" : "Off"}</div></div>
            <button className="btn sm" disabled={locked} aria-label={`Change ${asRule(r.value)?.title ?? "this workflow"}`} onClick={() => startEdit(r)}>Change</button>
          </div>
        ))}
      </div></div>
      <div className="card"><div className="hd"><h2 className="eyebrow">{current ? "Change this workflow" : "Define a workflow"}</h2></div><div className="bd">
        <form className="form" noValidate aria-label="Workflow you define" onSubmit={(e) => void save(e)}>
          <label>Name of the workflow<input value={d.name} maxLength={80} disabled={locked} onChange={(e) => patch({ name: e.target.value })} /></label>
          <fieldset><legend>When</legend>
            {choose("In this application", d.app, (v) => patch({ app: v, collection: "", field: "", equals: "" }), apps)}
            {choose("A new or changed item in this list", d.collection, (v) => patch({ collection: v, field: "", equals: "" }), colls(d.app))}
            {choose("Where this field", d.field, (v) => patch({ field: v, equals: "" }), whenFields.map((f) => ({ value: f.name, label: humanize(f.name) })))}
            <label htmlFor={equalsId}>is</label>
            {whenField?.choices?.length ? (
              <select id={equalsId} value={d.equals} disabled={locked} onChange={(e) => patch({ equals: e.target.value })}>
                <option value="">Choose…</option>{whenField.choices.map((c) => <option key={c} value={c}>{c}</option>)}</select>
            ) : (
              <input id={equalsId} value={d.equals} disabled={locked || !d.field} onChange={(e) => patch({ equals: e.target.value })} />
            )}
          </fieldset>
          <fieldset><legend>Then propose</legend>
            <p className="s">Sidekick only proposes these. Nothing is written until you approve a step.</p>
            {d.steps.map((s, i) => {
              const c = collOf(s.app, s.collection);
              return (
                <fieldset key={i} className="ctx-step"><legend>Step {i + 1}</legend>
                  {choose(`Step ${i + 1}: application`, s.app, (v) => patchStep(i, { app: v, collection: "", values: {} }), apps)}
                  {choose(`Step ${i + 1}: list`, s.collection, (v) => patchStep(i, { collection: v, values: {} }), colls(s.app))}
                  {c && (<>
                    <div className="ctx-chips" role="group" aria-label={`Step ${i + 1}: add to the text`}>
                      <span className="s">Add to the text:</span>
                      {[...sourceChips, ...PLACEHOLDERS].map((p) => (
                        <button type="button" key={p.token} className="chiplink" disabled={locked} aria-label={`Step ${i + 1}: insert ${p.label}`} onClick={() => insert(i, p.token)}>{p.label}</button>
                      ))}
                    </div>
                    {c.fields.map((f) => (
                      <label key={f.name}>{`Step ${i + 1}: ${labelOf(f.name)}${f.required ? " (needed)" : ""}`}
                        <input ref={(el) => { inputs.current[`${i}:${f.name}`] = el; }} value={s.values[f.name] ?? ""} disabled={locked}
                          onFocus={() => { lastFocus.current[i] = f.name; }}
                          onChange={(e) => patchStep(i, { values: { ...s.values, [f.name]: e.target.value } })} />
                        {f.choices?.length ? <span className="s">One of: {f.choices.join(", ")}</span> : null}
                      </label>
                    ))}
                  </>)}
                  {d.steps.length > 1 && <button type="button" className="btn sm" disabled={locked} onClick={() => setD((x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) }))}>Remove step {i + 1}</button>}
                </fieldset>
              );
            })}
            <button type="button" className="btn sm" disabled={locked || d.steps.length >= MAX_STEPS} onClick={() => setD((x) => ({ ...x, steps: [...x.steps, { app: "", collection: "", values: {} }] }))}>Add another step</button>
            {d.steps.length >= MAX_STEPS && <span className="s">Five steps is the most.</span>}
          </fieldset>
          {allowed.length > 1 && <ScopePicker legend="Where should this apply?" allowed={allowed} level={scope.level} refId={scope.ref} decl={decl} disabled={locked} onChange={(level, ref) => setScope({ level, ref })} />}
          <div className="actions">
            <button className="btn pri" type="submit" disabled={locked || busy}>{current ? "Save changes" : "Save workflow"}</button>
            {(current || d.name) && <button className="btn" type="button" onClick={() => { startNew(); onDone(); }}>Start over</button>}
          </div>
          <div aria-live="polite" className="ctx-live">{saved && <p className="ctx-note">{saved}</p>}</div>
          {problems.length > 0 && (
            <div role="alert" className="ctx-err"><ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              {stale && <button type="button" className="btn sm" onClick={() => void env.reload()}>Reload</button>}</div>
          )}
        </form>
      </div></div>
    </div>
  );
}
