import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { blankValue, exponentOf, majorText, minorFrom, optionLabel, optionValue, parseTyped, textOf, type EnumOption, type FieldError, type UiSchema } from "../data/uiSchema";

// A form built from an `aos.ui-schema/v1` schema (data/uiSchema.ts): text, numbers with units, choices, yes/no, lists, repeatable groups, fixed pairs and
// maps keyed by a choice (days of the week). It knows no workflow, provider or key: the words, limits, choices and messages are all in the schema.
// The value is plain JSON the app's own validator accepts; the form never writes a shape the schema does not describe.
type J = Record<string, unknown>;
const get = (v: unknown, k: string): unknown => (v && typeof v === "object" ? (v as J)[k] : undefined);
const idOf = (prefix: string, path: string) => `${prefix}${path.replace(/[^A-Za-z0-9]+/g, "-")}`;
const isBlank = (v: unknown) => v === undefined || v === null || v === "";

interface Ctx { prefix: string; errors: FieldError[]; disabled: boolean; hide: string[] }

function Errors({ id, errs }: { id: string; errs: FieldError[] }) {
  if (errs.length === 0) return null;
  return <div id={`${id}-err`} className="sf-err" role="alert">{errs.map((e, i) => <p key={i}>{e.message}</p>)}</div>;
}
function describedBy(id: string, hasHelp: boolean, hasErr: boolean): string | undefined {
  const parts = [hasHelp ? `${id}-help` : "", hasErr ? `${id}-err` : ""].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

function Label({ id, schema, required, name }: { id: string; schema: UiSchema; required: boolean; name: string }) {
  return <label htmlFor={id}>{schema.title || name}{required ? <span className="sf-req"> (required)</span> : null}</label>;
}

/** an input that keeps what is being typed (so "1." or a trailing comma survive) and tells the form what it means */
function TextControl({ id, value, parse, format, onValue, describedby, invalid, disabled, inputMode, placeholder, type = "text", list, multiline, readOnly }: {
  id: string; value: unknown; parse: (t: string) => unknown; format: (v: unknown) => string; onValue: (v: unknown) => void; describedby?: string; invalid: boolean;
  disabled: boolean; inputMode?: "numeric" | "decimal" | "text"; placeholder?: string; type?: string; list?: string; multiline?: boolean; readOnly?: boolean;
}) {
  const [text, setText] = useState(() => format(value));
  const last = useRef(value);
  useEffect(() => {          // the value changed from outside (another entry, a reset): follow it, but not what this box itself just said
    if (JSON.stringify(last.current) !== JSON.stringify(value)) { last.current = value; setText(format(value)); }
  }, [value]);               // eslint-disable-line react-hooks/exhaustive-deps
  const change = (t: string) => { setText(t); const v = parse(t); last.current = v; onValue(v); };
  const common = { id, value: text, disabled, readOnly, "aria-invalid": invalid || undefined, "aria-describedby": describedby, placeholder, onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => change(e.target.value) };
  return multiline ? <textarea rows={3} {...common} /> : <input type={type} inputMode={inputMode} list={list} {...common} />;
}

function Choice({ id, schema, value, onValue, required, ctx, errs, name }: { id: string; schema: UiSchema; value: unknown; onValue: (v: unknown) => void; required: boolean; ctx: Ctx; errs: FieldError[]; name: string }) {
  const options = (schema.enum ?? []) as (EnumOption | string | number)[];
  const radios = options.length <= 4 && options.some((o) => typeof o === "object" && o.help);
  const db = describedBy(id, !!schema.help, errs.length > 0);
  if (radios) {
    return (
      <fieldset className="sf-group" aria-describedby={db} disabled={ctx.disabled || schema.readOnly}>
        <legend>{schema.title || name}{required ? <span className="sf-req"> (required)</span> : null}</legend>
        {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
        {options.map((o, i) => (
          <label key={String(optionValue(o))} className="sf-radio">
            <input type="radio" name={id} id={i === 0 ? id : undefined} checked={value === optionValue(o)} onChange={() => onValue(optionValue(o))} aria-invalid={errs.length ? true : undefined} />
            <span><strong>{optionLabel(o)}</strong>{typeof o === "object" && o.help ? <span className="s"> {o.help}</span> : null}</span>
          </label>
        ))}
        <Errors id={id} errs={errs} />
      </fieldset>
    );
  }
  return (
    <div className="sf-field">
      <Label id={id} schema={schema} required={required} name={name} />
      {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
      <select id={id} value={isBlank(value) ? "" : String(value)} disabled={ctx.disabled || schema.readOnly} aria-invalid={errs.length ? true : undefined} aria-describedby={db}
        onChange={(e) => { const o = options.find((x) => String(optionValue(x)) === e.target.value); onValue(o === undefined ? undefined : optionValue(o)); }}>
        <option value="">{required ? "Choose…" : "Leave empty"}</option>
        {options.map((o) => <option key={String(optionValue(o))} value={String(optionValue(o))}>{optionLabel(o)}</option>)}
      </select>
      <Errors id={id} errs={errs} />
    </div>
  );
}

function CheckGroup({ id, schema, value, onValue, ctx, errs, name, required }: { id: string; schema: UiSchema; value: unknown; onValue: (v: unknown) => void; ctx: Ctx; errs: FieldError[]; name: string; required: boolean }) {
  const item = (Array.isArray(schema.items) ? schema.items[0] : schema.items) as UiSchema;
  const options = (item.enum ?? []) as (EnumOption | string)[];
  const picked = Array.isArray(value) ? (value as string[]) : [];
  const db = describedBy(id, !!schema.help, errs.length > 0 || !!schema.alwaysNeedsYou?.length);
  const toggle = (v: string) => onValue(picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]);
  return (
    <fieldset className="sf-group" aria-describedby={db} disabled={ctx.disabled} id={id}>
      <legend>{schema.title || name}{required ? <span className="sf-req"> (required)</span> : null}</legend>
      {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
      {options.map((o) => (
        <label key={String(optionValue(o))} className="sf-check">
          <input type="checkbox" checked={picked.includes(String(optionValue(o)))} onChange={() => toggle(String(optionValue(o)))} aria-invalid={errs.length ? true : undefined} />
          <span>{optionLabel(o)}{typeof o === "object" && o.help ? <span className="s"> {o.help}</span> : null}</span>
        </label>
      ))}
      {schema.alwaysNeedsYou && schema.alwaysNeedsYou.length > 0 && (
        <p id={`${id}-err`} className="s sf-never">Always needs you, so it cannot be chosen here: {schema.alwaysNeedsYou.map((n) => n.label.toLowerCase()).join(", ")}.</p>
      )}
      {errs.length > 0 && <div className="sf-err" role="alert">{errs.map((e, i) => <p key={i}>{e.message}</p>)}</div>}
    </fieldset>
  );
}

function localDatetime(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Node({ schema, value, onChange, path, name, required, parent, ctx }: {
  schema: UiSchema; value: unknown; onChange: (v: unknown) => void; path: string; name: string; required: boolean; parent?: unknown; ctx: Ctx;
}): ReactNode {
  const id = idOf(ctx.prefix, path || "/root");
  const here = ctx.errors.filter((e) => e.path === (path || "/"));
  const t = schema.type ?? "string";
  const db = describedBy(id, !!schema.help, here.length > 0);
  const disabled = ctx.disabled || !!schema.readOnly;

  if (t === "object" && schema.keys) return <MapNode schema={schema} value={value} onChange={onChange} path={path} name={name} ctx={ctx} />;
  if (t === "object") {
    const props = Object.entries(schema.properties ?? {});
    const obj = (value && typeof value === "object" ? value : {}) as J;
    const inline = new Set(schema.layout?.inline ?? []);
    const field = (k: string, s: UiSchema) => (!path && ctx.hide.includes(k) ? null : (
      <Node key={k} schema={s} value={obj[k]} name={k} path={`${path}/${k}`} required={(schema.required ?? []).includes(k)} parent={obj} ctx={ctx}
        onChange={(v) => { const next = { ...obj }; if (isBlank(v) || (Array.isArray(v) && v.length === 0 && s.optional)) delete next[k]; else next[k] = v; onChange(next); }} />
    ));
    const body = (<>
      {schema.help && path && <p className="s">{schema.help}</p>}
      {props.filter(([k]) => !inline.has(k)).map(([k, s]) => field(k, s))}
      {inline.size > 0 && <div className="sf-inline">{props.filter(([k]) => inline.has(k)).map(([k, s]) => field(k, s))}</div>}
    </>);
    return path ? <fieldset className="sf-group" disabled={disabled}><legend>{schema.title || name}</legend>{body}<Errors id={id} errs={here} /></fieldset> : <>{body}<Errors id={id} errs={here} /></>;
  }
  if (t === "array") {
    const item = (Array.isArray(schema.items) ? schema.items[0] : schema.items) as UiSchema;
    if (item?.enum) return <CheckGroup id={id} schema={schema} value={value} onValue={onChange} ctx={ctx} errs={ctx.errors.filter((e) => e.path === path || e.path.startsWith(path + "/"))} name={name} required={required} />;
    const list = Array.isArray(value) ? value : [];
    const noun = (schema.title || name).toLowerCase();
    return (
      <fieldset className="sf-group" disabled={disabled} aria-describedby={db}>
        <legend>{schema.title || name}{required ? <span className="sf-req"> (required)</span> : null}</legend>
        {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
        {list.map((x, i) => (
          <div className="sf-item" key={i}>
            <Node schema={item} value={x} path={`${path}/${i}`} name={`${i + 1}`} required parent={list} ctx={ctx} onChange={(v) => onChange(list.map((y, j) => (j === i ? v : y)))} />
            <button type="button" className="btn sm" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label={`Remove ${noun} ${i + 1}`}>Remove</button>
          </div>
        ))}
        {(schema.maxItems === undefined || list.length < schema.maxItems) && (
          <button type="button" className="btn sm" onClick={() => onChange([...list, blankItem(item)])}>Add {list.length ? "another" : "one"}</button>
        )}
        <Errors id={id} errs={here} />
      </fieldset>
    );
  }
  if (t === "tuple") {
    const items = (Array.isArray(schema.items) ? schema.items : []) as UiSchema[];
    const list = Array.isArray(value) ? value : [];
    return (
      <div className="sf-pair" role="group" aria-label={schema.title || name} aria-describedby={db}>
        {items.map((s, i) => (
          <Node key={i} schema={{ ...s, title: schema.labels?.[i] ?? s.title }} value={list[i]} path={`${path}/${i}`} name={schema.labels?.[i] ?? `${i + 1}`} required parent={list} ctx={ctx}
            onChange={(v) => { const next = [...list]; next[i] = v; onChange(next); }} />
        ))}
        <Errors id={id} errs={here} />
      </div>
    );
  }
  if (t === "boolean") {
    return (
      <div className="sf-field">
        <label className="sf-check"><input id={id} type="checkbox" checked={value === true} disabled={disabled} aria-describedby={db} onChange={(e) => onChange(e.target.checked)} /> <span>{schema.title || name}</span></label>
        {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
        <Errors id={id} errs={here} />
      </div>
    );
  }
  if (schema.enum && t !== "string_list") return <Choice id={id} schema={schema} value={value} onValue={onChange} required={required} ctx={{ ...ctx, disabled }} errs={here} name={name} />;

  const money = typeof schema.unit === "object" && schema.unit !== null && "currency_from" in schema.unit;
  const currency = money ? String(get(parent, (schema.unit as { currency_from: string }).currency_from) ?? "USD") : "";
  const unit = money ? `in ${currency}${exponentOf(currency) ? "" : " (whole units)"}` : typeof schema.unit === "string" ? schema.unit : "";
  let control: ReactNode;
  if (t === "integer" || t === "number") {
    const parse = money ? (x: string) => (x.trim() === "" ? undefined : minorFrom(x, currency)) : (x: string) => (x.trim() === "" ? undefined : /^-?\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : x);
    const format = money ? (v: unknown) => (typeof v === "number" ? majorText(v, currency) : textOf(v)) : textOf;
    control = <TextControl id={id} value={value} parse={parse} format={format} onValue={onChange} describedby={db} invalid={here.length > 0} disabled={disabled} inputMode={t === "integer" && !money ? "numeric" : "decimal"} placeholder={schema.placeholder} />;
  } else if (t === "string_list") {
    control = <>
      <TextControl id={id} value={value} parse={(x) => x.split(",").map((y) => y.trim()).filter(Boolean)} format={textOf} onValue={onChange} describedby={db} invalid={here.length > 0} disabled={disabled} placeholder={schema.placeholder ?? "Separate with commas"} list={schema.suggestions ? `${id}-list` : undefined} />
      {schema.suggestions && <datalist id={`${id}-list`}>{schema.suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
    </>;
  } else if (t === "scalar_or_list") {
    const op = get(parent, "op");
    control = <TextControl id={id} value={value} parse={(x) => (x.trim() === "" ? undefined : parseTyped(x, typeof op === "string" ? op : undefined))} format={textOf} onValue={onChange} describedby={db} invalid={here.length > 0} disabled={disabled} placeholder={schema.placeholder} />;
  } else if (schema.format === "hhmm") {
    control = <TextControl id={id} type="time" value={value} parse={(x) => x} format={textOf} onValue={onChange} describedby={db} invalid={here.length > 0} disabled={disabled} />;
  } else if (schema.format === "iso_datetime") {
    control = <TextControl id={id} type="datetime-local" value={value} parse={(x) => (x ? new Date(x).toISOString() : "")} format={localDatetime} onValue={onChange} describedby={db} invalid={here.length > 0} disabled={disabled} />;
  } else {
    control = <TextControl id={id} value={value} parse={(x) => x} format={textOf} onValue={onChange} describedby={db} invalid={here.length > 0} disabled={disabled} placeholder={schema.placeholder} multiline={schema.multiline} readOnly={schema.readOnly} />;
  }
  return (
    <div className="sf-field">
      <Label id={id} schema={schema} required={required} name={name} />
      {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
      <div className="sf-input">{control}{unit && <span className="sf-unit">{unit}</span>}</div>
      <Errors id={id} errs={here} />
    </div>
  );
}

function blankItem(item: UiSchema): unknown {
  const v = blankValue(item);
  if (v !== undefined) return v;
  if ((item.type ?? "string") === "tuple") return ((Array.isArray(item.items) ? item.items : []) as UiSchema[]).map(() => "");
  return "";
}

/** an object keyed by a choice (the days of a week): one group per key present, an Add for the keys left, a Remove on each */
function MapNode({ schema, value, onChange, path, name, ctx }: { schema: UiSchema; value: unknown; onChange: (v: unknown) => void; path: string; name: string; ctx: Ctx }) {
  const id = idOf(ctx.prefix, path || "/root");
  const obj = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as J;
  const keys = (schema.keys?.enum ?? []) as (EnumOption | string)[];
  const present = keys.filter((k) => String(optionValue(k)) in obj);
  const left = keys.filter((k) => !(String(optionValue(k)) in obj));
  const [next, setNext] = useState("");
  const here = ctx.errors.filter((e) => e.path === (path || "/"));
  const title = schema.title || name;
  const valueSchema = schema.values ?? {};
  const add = () => {
    const k = left.find((o) => String(optionValue(o)) === next) ?? left[0];
    if (!k) return;
    onChange({ ...obj, [String(optionValue(k))]: [blankItem(((Array.isArray(valueSchema.items) ? valueSchema.items[0] : valueSchema.items) ?? {}) as UiSchema)] }); setNext("");
  };
  return (
    <fieldset className="sf-group" disabled={ctx.disabled} aria-describedby={describedBy(id, !!schema.help, here.length > 0)}>
      <legend>{title}</legend>
      {schema.help && <p id={`${id}-help`} className="s">{schema.help}</p>}
      {present.map((k) => {
        const key = String(optionValue(k));
        return (
          <div className="sf-item" key={key}>
            <Node schema={{ ...valueSchema, title: optionLabel(k) }} value={obj[key]} path={`${path}/${key}`} name={optionLabel(k)} required parent={obj} ctx={ctx}
              onChange={(v) => onChange({ ...obj, [key]: v })} />
            <button type="button" className="btn sm" aria-label={`Remove ${optionLabel(k)}`} onClick={() => { const n = { ...obj }; delete n[key]; onChange(n); }}>Remove</button>
          </div>
        );
      })}
      {left.length > 0 && (
        <div className="sf-add">
          <label htmlFor={`${id}-add`} className="sr-only">Choose one to add to {title.toLowerCase()}</label>
          <select id={`${id}-add`} value={next || String(optionValue(left[0]))} onChange={(e) => setNext(e.target.value)}>
            {left.map((o) => <option key={String(optionValue(o))} value={String(optionValue(o))}>{optionLabel(o)}</option>)}
          </select>
          <button type="button" className="btn sm" onClick={add}>Add</button>
        </div>
      )}
      <Errors id={id} errs={here} />
    </fieldset>
  );
}

/** What needs another look, as a list the person can jump from. It takes focus when it appears so a screen reader says it first. */
export function ErrorSummary({ errors, prefix, label = "Some answers need another look" }: { errors: FieldError[]; prefix: string; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const key = errors.map((e) => e.path + e.message).join("|");
  useEffect(() => { if (errors.length) ref.current?.focus(); }, [key]);      // eslint-disable-line react-hooks/exhaustive-deps
  if (errors.length === 0) return null;
  return (
    <div ref={ref} tabIndex={-1} className="sf-summary" role="alert" aria-label={label}>
      <p><strong>{label}:</strong></p>
      <ul>{errors.map((e, i) => <li key={i}><a href={`#${idOf(prefix, e.path)}`} onClick={(ev) => { const el = document.getElementById(idOf(prefix, e.path)); if (el) { ev.preventDefault(); el.focus(); } }}>{e.message}</a></li>)}</ul>
    </div>
  );
}

/** `hide` names top-level fields that keep their value but are not shown (a field the screen already says in its own words). */
export function SchemaForm({ schema, value, onChange, errors = [], prefix, disabled = false, hide = [] }: { schema: UiSchema; value: unknown; onChange: (v: unknown) => void; errors?: FieldError[]; prefix?: string; disabled?: boolean; hide?: string[] }) {
  const own = useId().replace(/:/g, "");
  const p = prefix ?? `sf${own}`;
  return <div className="sf" data-schema-form><Node schema={schema} value={value} onChange={onChange} path="" name="" required parent={undefined} ctx={{ prefix: p, errors, disabled, hide }} /></div>;
}
export { idOf as fieldId };
