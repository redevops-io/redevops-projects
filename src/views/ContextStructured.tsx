import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorSummary, SchemaForm } from "../components/SchemaForm";
import { refusalWords, type ContextEntry, type Kind, type Level, type NewEntry } from "../data/context";
import { IntegrationError, type ContextKeySchema, type IntegrationsApi } from "../data/integrations";
import { blankValue, checkSchema, summarize, type FieldError } from "../data/uiSchema";
import { ScopePicker, defaultRef, kindOfRole, normScopes, type Env } from "./ContextShared";

// Settings that have several parts (a criterion for a good lead, when you work, who a case goes to): a form per setting, built from the schema the app sends for
// it, checked as you go and again by the app before anything is saved. Which settings exist, what they are called and what they accept are all in the schema.
const OP_WORDS: Record<string, string> = { ">=": "is at least", ">": "is more than", "<=": "is at most", "<": "is less than", "==": "is", "!=": "is not", in: "is one of", contains: "contains" };

export const wordsFor = (s: ContextKeySchema, value: unknown): string => (s.summary ? summarize(s.summary, value, OP_WORDS) : "");

export function StructuredContext({ env, integrations, schemas, editing, onDone }: { env: Env; integrations: IntegrationsApi; schemas: ContextKeySchema[]; editing: ContextEntry | null; onDone: () => void }) {
  const structured = useMemo(() => schemas.filter((s) => s.editable && s.value.type === "object"), [schemas]);
  const [which, setWhich] = useState<string>(editing?.key ?? structured[0]?.key ?? "");
  const schema = structured.find((s) => s.key === which);
  const [value, setValue] = useState<unknown>(undefined);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<{ level: Level; ref: string }>({ level: editing?.level ?? "global", ref: editing?.ref ?? "" });
  const first = useRef(true);
  useEffect(() => {
    if (!schema) return;
    setErrors([]); setProblem(null); setSaved(null);
    setValue(editing && editing.key === schema.key ? editing.value : blankValue(schema.value));
    first.current = false;
  }, [schema?.key, editing?.id, editing?.version]);              // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (editing) setWhich(editing.key); }, [editing?.id]);       // eslint-disable-line react-hooks/exhaustive-deps
  if (!schema) return null;
  const allowed = normScopes(schema.scopes, ["global", "app", "workflow"]);
  const existing = env.state.entries.filter((e) => e.key === schema.key);

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    if (!schema) return;
    setProblem(null); setSaved(null);
    const local = checkSchema(schema.value, value);
    if (local.length) { setErrors(local); return; }
    setBusy(true);
    try {
      const v = await integrations.validateContext(schema.key, value);        // the capability's own check: what it accepts is what is saved
      if (!v.ok) { setErrors(v.errors); return; }
      setErrors([]);
      if (editing && editing.key === schema.key) await env.api.update(editing.id, { value: v.value, version: editing.version });
      else {
        const level = allowed.includes(scope.level) ? scope.level : allowed[0] ?? "global";
        const body: NewEntry = { kind: kindOfRole(schema.role as never) as Kind, level, ref: level === "global" ? "" : scope.ref || defaultRef(level, env.decl), key: schema.key, value: v.value };
        await env.api.create(body);
        setValue(blankValue(schema.value));
      }
      setSaved(editing ? "Saved." : `Saved. ${schema.multiple ? "Add another if you like." : ""}`.trim());
      await env.reload();
    } catch (e) {
      const f = (e as IntegrationError).fields;
      if (f?.length) setErrors(f);
      setProblem(refusalWords(e));
    } finally { setBusy(false); }
  }
  const prefix = `ctxs-${schema.key.replace(/\W/g, "-")}`;
  return (
    <div className="card" aria-label="A setting with several parts"><div className="hd"><h2 className="eyebrow">{editing ? "Change this setting" : "Set something with several parts"}</h2></div><div className="bd">
      <form className="form sf-form" noValidate onSubmit={(e) => void save(e)} aria-label={editing ? `Change: ${schema.title}` : "Add a setting with several parts"}>
        {!editing && structured.length > 1 && (
          <div className="sf-field"><label htmlFor="ctxs-which">What to set</label>
            <select id="ctxs-which" value={which} onChange={(e) => setWhich(e.target.value)}>{structured.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}</select></div>
        )}
        <p className="s">{schema.help}</p>
        {schema.effect && <p className="s ctx-effect">What it does: {schema.effect}</p>}
        {schema.multiple && existing.length > 0 && !editing && (
          <div className="ctx-chips" aria-label="Already saved"><span className="s">Already saved: {existing.map((e) => wordsFor(schema, e.value)).join("; ")}</span></div>
        )}
        <ErrorSummary errors={errors} prefix={prefix} />
        <SchemaForm schema={schema.value} value={value} onChange={setValue} errors={errors} prefix={prefix} disabled={env.locked || busy} />
        {!editing && <ScopePicker legend="Where should this apply?" allowed={allowed.length ? allowed : ["global"]} level={scope.level} refId={scope.ref} decl={env.decl} disabled={env.locked} onChange={(level, ref) => setScope({ level, ref })} />}
        {problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}
        <div aria-live="polite">{saved && <p className="ctx-note">{saved}</p>}</div>
        <div className="actions"><button className="btn pri" type="submit" disabled={env.locked || busy}>{editing ? "Save changes" : "Save"}</button>{editing && <button className="btn" type="button" onClick={onDone}>Close</button>}</div>
      </form>
    </div></div>
  );
}
