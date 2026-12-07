// Loader of the shared fact-resolution conformance pack (runtime-contracts golden/conformance; fixtures.json and generated.json in this
// folder are exported there with `python -m golden.conformance.export --ui <dir>` and checked against MANIFEST.json).
//
// A pack is { schema: "aos.conformance.fixture-pack/v1", bases: { <name>: <aos.resolution-response/v1> }, cases: [...] }. A case is
// { id, category, description, base, patch, options, expected, requires? }: the answer is bases[base] with patch applied, operations in
// order: replace (set an existing member), remove, add (set a dict member, or insert into a list at the index; -1 appends). A path is a
// list of keys and indexes. `requires: "source"` cases need the document text (Context Runtime's source verifier) and are skipped here.
//
// loadCases(json) gives every case in the shape src/test/conformance.test.tsx renders:
// { name, reply: { text, resolution, verdict }, options, expect: { withheld_all, facts: { <fact_ref>: { presentable, value? } }, unbound },
//   verdict }
// where value is the figure's display text (the value wire's raw), compared exactly, and verdict is the reference validator's own verdict
// (runtime-contracts present(), as agentic-os attaches it to a reply), also attached to reply.verdict.

import { slotKey } from "../../data/contractFacts";

type O = Record<string, unknown>;
type Op = { op: "replace" | "remove" | "add"; path: (string | number)[]; value?: unknown };
export type PackCase = {
  name: string;
  category: string;
  reply: O;
  options: O;
  expect: { withheld_all: string | null; facts: Record<string, { presentable: boolean; value?: string }>; unbound: O[] };
  /** runtime-contracts present()'s own verdict at the pack's contract head: { withheld_all, facts: { <fact_ref>: { presentable, reasons, resolution_version } } } */
  verdict: O | null;
};

const PACK_SCHEMA = "aos.conformance.fixture-pack/v1";
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The answer `base` with `ops` applied (a new object; `base` is not changed). */
export function applyPatch(base: unknown, ops: Op[]): unknown {
  let doc = clone(base);
  for (const op of ops) {
    if (op.path.length === 0) {
      if (op.op !== "replace") throw new Error("only replace applies to the root");
      doc = clone(op.value);
      continue;
    }
    let parent: unknown = doc;
    for (const k of op.path.slice(0, -1)) parent = (parent as Record<string | number, unknown>)[k];
    const last = op.path[op.path.length - 1];
    if (Array.isArray(parent)) {
      const i = Number(last);
      if (op.op === "replace") parent[i] = clone(op.value);
      else if (op.op === "remove") parent.splice(i, 1);
      else parent.splice(i === -1 ? parent.length : i, 0, clone(op.value));
    } else if (isObj(parent)) {
      const k = String(last);
      if (op.op === "replace") {
        if (!Object.prototype.hasOwnProperty.call(parent, k)) throw new Error(`replace of a missing member ${JSON.stringify(op.path)}`);
        parent[k] = clone(op.value);
      } else if (op.op === "remove") delete parent[k];
      else parent[k] = clone(op.value);
    } else throw new Error(`no container at ${JSON.stringify(op.path)}`);
  }
  return doc;
}

/** The fact ref of a slot wire, as runtime-contracts computes it (NFC, case-folded, quotes dropped, spaces collapsed). */
export function slotRef(slot: unknown): string | null {
  if (!isObj(slot) || typeof slot.family !== "string" || typeof slot.key !== "string") return null;
  return `${slot.family}#slot:${slotKey(slot.key)}`;           // case-folded as runtime-contracts folds ("Straße" = "strasse")
}

/** Every case of a pack JSON (any other JSON, such as MANIFEST.json, gives no case). */
export function loadCases(json?: unknown): PackCase[] {
  if (!isObj(json) || json.schema !== PACK_SCHEMA || !isObj(json.bases) || !Array.isArray(json.cases)) return [];
  const bases = json.bases;
  const out: PackCase[] = [];
  for (const c of json.cases as O[]) {
    if (c.requires === "source") continue;
    const response = applyPatch(bases[String(c.base)], c.patch as Op[]);
    const exp = c.expected as O;
    const facts: PackCase["expect"]["facts"] = {};
    if (exp.withheld_all == null) {
      for (const [ref, f] of Object.entries(exp.facts as Record<string, O>)) {
        const v = f.value as O | null;
        facts[ref] = f.presentable_current === true && isObj(v) ? { presentable: true, value: String(v.raw) } : { presentable: false };
      }
    } else {                                                        // the whole answer is withheld: every identifiable fact is listed as not presentable
      const ctx = isObj(response) && isObj(response.context) ? response.context : null;
      for (const f of (ctx && Array.isArray(ctx.facts) ? ctx.facts : []) as unknown[]) {
        const ref = isObj(f) ? slotRef(f.slot) : null;
        if (ref) facts[ref] = { presentable: false };
      }
    }
    const verdict = isObj(c.verdict) ? (c.verdict as O) : null;
    const reply: O = { text: "From your documents.", resolution: response };
    if (verdict) reply.verdict = clone(verdict);
    out.push({ name: String(c.id), category: String(c.category), reply, options: (c.options as O) ?? {},
      expect: { withheld_all: (exp.withheld_all as string | null) ?? null, facts, unbound: (exp.unbound as O[]) ?? [] }, verdict });
  }
  return out;
}
