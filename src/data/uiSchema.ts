// `aos.ui-schema/v1`: the form schemas the installed app sends (docs/integrations/UI_CONTRACTS.md in agentic-os, section 3). A form is built from one of
// these, not from a screen written for one workflow. `checkSchema` is the check a form runs before it submits; it mirrors the app's own checker, which stays the
// authority (the app's refusal is shown in the same place). Nothing here names a workflow, a provider or a key.

export interface EnumOption { value: string | number; label: string; help?: string }
export interface UiSchema {
  type?: "string" | "integer" | "number" | "boolean" | "object" | "array" | "string_list" | "scalar_or_list" | "tuple";
  title?: string; help?: string; placeholder?: string; default?: unknown; unit?: string | { currency_from: string };
  minimum?: number; maximum?: number; step?: number; minLength?: number; maxLength?: number; pattern?: string; format?: string; multiline?: boolean;
  enum?: (EnumOption | string | number)[];
  properties?: Record<string, UiSchema>; required?: string[]; layout?: { group?: string; inline?: string[] };
  items?: UiSchema | UiSchema[]; minItems?: number; maxItems?: number; itemLabel?: string; uniqueBy?: string;
  keys?: { enum: (EnumOption | string)[] }; values?: UiSchema; labels?: string[]; ordered?: boolean;
  messages?: Record<string, string>; "x-parse"?: string;
  readOnly?: boolean; optional?: boolean; suggestions?: string[]; allow?: string[];
  alwaysNeedsYou?: { id: string; label: string }[]; credentialWrite?: boolean;
}
export interface FieldError { path: string; code: string; message: string }

const DEFAULT_MESSAGES: Record<string, string> = {
  required: "This is needed.", type: "This is not the right kind of value.", min: "This must be at least {minimum}.", max: "This must be at most {maximum}.",
  minLength: "This is too short (at least {minLength} characters).", maxLength: "This is too long ({maxLength} characters at most).",
  pattern: "This is not in the expected form.", format: "This is not in the expected form.", enum: "Choose one of the listed values.",
  minItems: "Add at least {minItems}.", maxItems: "No more than {maxItems} are allowed.", unique: "Each one must be different.", unknown_field: "This is not something that can be set here.",
  order: "The first must come before the second.",
};

function words(schema: UiSchema, code: string): string {
  const own = schema.messages?.[code];
  const base = own ?? ((code === "type" && schema.type === "integer") ? "Enter a whole number." : (code === "type" && schema.type === "number") ? "Enter a number." : DEFAULT_MESSAGES[code] ?? "This is not valid.");
  return base.replace(/\{(\w+)\}/g, (_, k: string) => { const v = (schema as unknown as Record<string, unknown>)[k]; return typeof v === "string" || typeof v === "number" ? String(v) : `{${k}}`; });
}

export const optionValue = (o: EnumOption | string | number): string | number => (typeof o === "object" ? o.value : o);
export const optionLabel = (o: EnumOption | string | number): string => (typeof o === "object" ? o.label : String(o));

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
function zoneOk(name: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: name }); return true; } catch { return false; }
}

/** Validate `value` against a schema node. Returns `[{path, code, message}]`; empty means valid. Paths are JSON Pointers into the value. */
export function checkSchema(schema: UiSchema, value: unknown, path = ""): FieldError[] {
  const errs: FieldError[] = [];
  const bad = (code: string, node: UiSchema, at: string): void => { errs.push({ path: at || "/", code, message: words(node, code) }); };
  const walk = (node: UiSchema, v: unknown, at: string): void => {
    const t = node.type ?? "string";
    if (node.enum && t !== "string_list") {
      if (!node.enum.map(optionValue).includes(v as string | number)) return bad("enum", node, at);
    }
    if (t === "string") {
      if (typeof v !== "string") return bad("type", node, at);
      if (v.length < (node.minLength ?? 0) || (node.minLength && !v.trim())) return bad("minLength", node, at);
      if (node.maxLength !== undefined && v.length > node.maxLength) return bad("maxLength", node, at);
      if (node.pattern && !new RegExp(`^(?:${node.pattern})$`).test(v)) return bad("pattern", node, at);
      if (node.format === "hhmm" && !HHMM.test(v)) return bad("format", node, at);
      if (node.format === "timezone" && !(zoneOk(v) || (node.allow ?? []).includes(v))) return bad("format", node, at);
      if (node.format === "currency" && !/^[A-Z]{3}$/.test(v)) return bad("format", node, at);
      if (node.format === "iso_datetime" && !ISO_DT.test(v)) return bad("format", node, at);
    } else if (t === "integer" || t === "number") {
      if (typeof v !== "number" || !Number.isFinite(v) || (t === "integer" && !Number.isInteger(v))) return bad("type", node, at);
      if (node.minimum !== undefined && v < node.minimum) return bad("min", node, at);
      if (node.maximum !== undefined && v > node.maximum) return bad("max", node, at);
    } else if (t === "boolean") {
      if (typeof v !== "boolean") return bad("type", node, at);
    } else if (t === "scalar_or_list") {
      const scalar = (x: unknown) => ["string", "number", "boolean"].includes(typeof x);
      if (!(scalar(v) || (Array.isArray(v) && v.every(scalar)))) return bad("type", node, at);
    } else if (t === "string_list") {
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.trim() !== "")) return bad("type", node, at);
      if (node.minItems !== undefined && v.length < node.minItems) return bad("minItems", node, at);
      if (node.maxItems !== undefined && v.length > node.maxItems) return bad("maxItems", node, at);
      if (new Set(v).size !== v.length) return bad("unique", node, at);
    } else if (t === "array") {
      if (!Array.isArray(v)) return bad("type", node, at);
      if (node.minItems !== undefined && v.length < node.minItems) return bad("minItems", node, at);
      if (node.maxItems !== undefined && v.length > node.maxItems) return bad("maxItems", node, at);
      const item = (Array.isArray(node.items) ? node.items[0] : node.items) ?? {};
      v.forEach((x, i) => walk(item, x, `${at}/${i}`));
      if (node.uniqueBy) {
        const ks = v.map((x) => String((x as Record<string, unknown>)?.[node.uniqueBy!] ?? x));
        if (new Set(ks).size !== ks.length) bad("unique", node, at);
      }
    } else if (t === "tuple") {
      const items = Array.isArray(node.items) ? node.items : [];
      if (!Array.isArray(v) || v.length !== items.length) return bad("type", node, at);
      items.forEach((sub, i) => walk(sub, v[i], `${at}/${i}`));
      if (node.ordered && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "string" && !(v[0] < v[1])) bad("order", node, at);
    } else if (t === "object") {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("type", node, at);
      const o = v as Record<string, unknown>;
      if (node.keys) {
        const allowed = node.keys.enum.map(optionValue);
        if (Object.keys(o).length === 0 && node.minItems) return bad("minItems", node, at);
        for (const [k, x] of Object.entries(o)) {
          if (!allowed.includes(k)) errs.push({ path: `${at}/${k}`, code: "enum", message: words(node, "enum") });
          else walk(node.values ?? {}, x, `${at}/${k}`);
        }
        return;
      }
      const props = node.properties ?? {};
      for (const name of node.required ?? []) {
        if (!(name in o) || o[name] === null || o[name] === undefined || o[name] === "") errs.push({ path: `${at}/${name}`, code: "required", message: words(props[name] ?? {}, "required") });
      }
      for (const [name, x] of Object.entries(o)) {
        if (!(name in props)) errs.push({ path: `${at}/${name}`, code: "unknown_field", message: DEFAULT_MESSAGES.unknown_field });
        else if (x !== null && x !== undefined && !(x === "" && !(node.required ?? []).includes(name))) walk(props[name], x, `${at}/${name}`);
      }
    }
  };
  walk(schema, value, path);
  return errs;
}

/** A value the schema's own defaults make: what a new, empty form starts from. Required text starts empty; nothing is invented. */
export function blankValue(schema: UiSchema): unknown {
  const t = schema.type ?? "string";
  if (schema.default !== undefined && schema.default !== null) return schema.default;
  if (t === "object") {
    if (schema.keys) return {};
    const out: Record<string, unknown> = {};
    for (const [k, s] of Object.entries(schema.properties ?? {})) {
      if (s.optional) continue;
      const v = blankValue(s);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (t === "array" || t === "string_list") return [];
  if (t === "boolean") return false;
  return undefined;
}

/** What a text box holds for a value (a list reads as comma-separated text). */
export function textOf(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}
/** What a text box means: numbers and true/false are recognised; for "is one of" the text is a list. Anything else stays text. */
export function parseTyped(text: string, op?: string): string | number | boolean | (string | number)[] {
  const one = (s: string): string | number | boolean => {
    const t = s.trim();
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (t === "true") return true;
    if (t === "false") return false;
    return t;
  };
  if (op === "in") return text.split(",").map((x) => x.trim()).filter(Boolean).map((x) => { const r = one(x); return typeof r === "boolean" ? String(r) : r; });
  return one(text);
}

const EXPONENT: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, UGX: 0, KWD: 3, BHD: 3, JOD: 3, OMR: 3, TND: 3 };
export const exponentOf = (currency: string) => EXPONENT[currency] ?? 2;
/** 250 USD cents -> "2.50" */
export function majorText(minor: number | undefined | null, currency: string): string {
  if (minor === undefined || minor === null || !Number.isFinite(minor)) return "";
  const e = exponentOf(currency);
  return e === 0 ? String(minor) : (minor / 10 ** e).toFixed(e);
}
/** "2.50" -> 250. Anything that is not an amount stays text so the form can say so. */
export function minorFrom(text: string, currency: string): number | string {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) return text;
  const e = exponentOf(currency);
  const [whole, frac = ""] = t.split(".");
  if (frac.length > e) return text;
  return Number(whole) * 10 ** e + Number((frac + "0".repeat(e)).slice(0, e) || 0);
}
export function money(minor: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / 10 ** exponentOf(currency)); } catch { return `${majorText(minor, currency)} ${currency}`; }
}

/** One line for an entry from its schema's summary template ("{label}: {when.field} {when.op} {when.value}"). Missing parts read as empty. */
export function summarize(template: string, value: unknown, ops?: Record<string, string>): string {
  const get = (path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), value);
  return template.replace(/\{([\w.]+)\}/g, (_, p: string) => {
    const v = get(p);
    if (p.endsWith(".op") && ops && typeof v === "string") return ops[v] ?? v;
    return Array.isArray(v) ? v.join(", ") : v === undefined || v === null ? "" : String(v);
  }).replace(/\s+/g, " ").trim();
}

/** What a new form starts from: the schema's defaults, and a suggested end date (30 days out) where the form asks for one, so nothing is allowed forever by leaving it empty. */
export function startValue(schema: UiSchema, days = 30): Record<string, unknown> {
  const v = (blankValue(schema) ?? {}) as Record<string, unknown>;
  if (schema.properties?.expires_at && v.expires_at === undefined) v.expires_at = new Date(Date.now() + days * 86_400_000).toISOString();
  return v;
}
