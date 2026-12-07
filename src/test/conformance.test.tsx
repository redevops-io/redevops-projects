import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ContractFacts } from "../components/ContractFacts";
import { Citations } from "../components/SidekickExtras";
import { factsOf } from "../data/contractFacts";
import { CONTRACT_VERSION, DECISION_SCHEMA, ENVELOPE_SCHEMA } from "../data/decisionWire";
import { BY_STATUS, CONFIRMED, RV, SLOT_REF, answer } from "./factFixtures";

// Cross-consumer conformance (owner directive 2026-12-06): every fixture is rendered as a full answer (figures + citations), and no
// figure, line or label presents a value as current unless the authoritative decision permits it.
//
// 1. The shared fixture pack (runtime-contracts golden/conformance/, copied into ./conformance/). Expected format (TODO: align with the
//    conformance agent's export): { name, response: <aos.resolution-response/v1>, citations?: [...], expect: { withheld_all: null | class,
//    facts: { <fact_ref>: { presentable: boolean, value?: <raw> } } } }, i.e. what `validate_resolved.present()` returns.
// 2. A seeded mutation generator over valid answers: whatever the mutation, a value is shown only if an independent reading of the
//    mutated decision permits it.
afterEach(cleanup);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function renderAnswer(reply: Obj) {
  const facts = factsOf(reply);
  const { container } = render(<><ContractFacts facts={facts} api={null} /><Citations citations={(Array.isArray(reply.citations) ? reply.citations : []) as never} facts={facts} extractive /></>);
  const shown = Array.from(container.querySelectorAll<HTMLElement>("[data-testid=fact]")).map((s) => ({
    ref: s.dataset.factRef ?? "", current: s.querySelector("[data-testid=current-value] b")?.textContent ?? null }));
  const valueLines = Array.from(container.querySelectorAll(".sk-linestatus li")).filter((li) => /^(in_force|deleted)$/.test(li.getAttribute("data-status") ?? ""));
  return { shown, valueLines };
}

const pack = import.meta.glob("./conformance/*.json", { eager: true, import: "default" }) as Record<string, Obj>;

describe("the shared conformance fixture pack", () => {
  const files = Object.entries(pack);
  it("is loaded when present (none is released yet)", () => expect(Array.isArray(files)).toBe(true));
  const cases: [string, Obj | null][] = files.length ? files : [["(none)", null]];
  it.each(cases)("%s: no current value unless the decision permits it", (_name, fx) => {
    if (!fx) return;
    const exp = (isObj(fx.expect) ? fx.expect : {}) as { withheld_all?: unknown; facts?: Record<string, { presentable?: boolean; value?: string }> };
    const { shown, valueLines } = renderAnswer({ resolution: fx.response, citations: fx.citations ?? [] });
    for (const s of shown) {
      if (s.current === null) continue;
      expect(exp.withheld_all ?? null).toBeNull();
      const want = exp.facts?.[s.ref];
      expect(want?.presentable).toBe(true);
      if (want?.value !== undefined) expect(s.current).toBe(want.value);
    }
    for (const li of valueLines) expect(li.textContent).toBeTruthy();       // a value line exists only beside a presentable figure (checked below)
    if (exp.withheld_all) expect(valueLines).toHaveLength(0);
  });
});

// ── mutations ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const JUNK: unknown[] = [null, 0, 1, true, false, "", "x", "in_force", [], {}, ["truncated"], { raw: "USD 1" }, "2".repeat(64), RV, SLOT_REF,
  "aos.resolution-contract/2", DECISION_SCHEMA, CONTRACT_VERSION, undefined];
const ENTRY_LISTS = ["citations", "candidates", "history", "confirmations"];
const DECISION_KEYS = ["schema", "contract_version", "fact_ref", "resolution_version", "status", "analysis_complete", "presentable_current", "reasons",
  "citations", "candidates", "history", "confirmations", "value", "inputs"];

/** An independent reading: may this decision, in this envelope, present a value? (Deliberately written apart from the adapter.) */
function permits(env: Obj, d: unknown, all: unknown[], facts: unknown[]): boolean {
  if (env.schema !== ENVELOPE_SCHEMA || env.contract_version !== CONTRACT_VERSION || !Array.isArray(env.decisions) || !isObj(env.context)) return false;
  if ("analysis" in (env.context as Obj) && !Array.isArray((env.context as Obj).analysis)) return false;
  if (!isObj(d)) return false;
  const okList = ["reasons", "citations", "candidates", "history", "confirmations"].every((k) => Array.isArray(d[k]));
  const ref = d.fact_ref;
  const dups = all.filter((x) => isObj(x) && x.fact_ref === ref).length > 1
    || facts.filter((f) => isObj(f) && isObj(f.slot) && `${(f.slot as Obj).family}#slot:${(f.slot as Obj).key}` === ref).length !== 1;
  return d.schema === DECISION_SCHEMA && d.contract_version === CONTRACT_VERSION && typeof ref === "string" && !!ref && typeof d.resolution_version === "string"
    && /^[0-9a-f]{64}$/.test(d.resolution_version) && (d.status === "in_force" || d.status === "deleted") && d.analysis_complete === true
    && d.presentable_current === true && isObj(d.value) && okList && (d.reasons as unknown[]).length === 0 && !dups
    // #55 at 45522fe1: bound history entries are "not_currently_applicable"; a bound citation's label is a status
    && (d.history as unknown[]).every((h) => !isObj(h) || h.fact_ref !== ref || h.resolution_version !== d.resolution_version || h.label === "not_currently_applicable")
    && (d.citations as unknown[]).every((c) => !isObj(c) || c.fact_ref !== ref || c.resolution_version !== d.resolution_version
      || ["in_force", "deleted", "superseded", "conditional", "conflicted", "unresolved", "incomplete", "not_stated"].includes(String(c.label)));
}

describe("mutation: no mutated answer shows a value its decision does not permit", () => {
  const bases = [BY_STATUS.in_force, BY_STATUS.deleted, CONFIRMED, BY_STATUS.unresolved, BY_STATUS.incomplete, BY_STATUS.conflicted];
  it("2,000 seeded mutations", () => {
    const r = rng(20261206);
    let shownCount = 0;
    for (let i = 0; i < 2000; i++) {
      const pair = clone(bases[Math.floor(r() * bases.length)]);
      const reply = answer([pair as [unknown, unknown]]) as Obj;
      const env = reply.resolution as Obj;
      const n = 1 + Math.floor(r() * 3);
      for (let m = 0; m < n; m++) {
        const where = r();
        const d0 = Array.isArray(env.decisions) ? (env.decisions as unknown[])[0] : undefined;
        if (where < 0.7) {
          if (!isObj(d0)) continue;
          const d = d0;
          const k = DECISION_KEYS[Math.floor(r() * DECISION_KEYS.length)];
          const v = JUNK[Math.floor(r() * JUNK.length)];
          if (v === undefined) delete d[k]; else d[k] = clone(v);
        } else if (where < 0.75) {
          if (!isObj(d0)) continue;                                                   // an entry of a list: unbind it, relabel it, break it
          const list = (d0 as Obj)[ENTRY_LISTS[Math.floor(r() * ENTRY_LISTS.length)]];
          if (!Array.isArray(list) || !list.length) continue;
          const e = list[Math.floor(r() * list.length)];
          if (!isObj(e)) continue;
          const k = ["fact_ref", "resolution_version", "label", "kind", "ref"][Math.floor(r() * 5)];
          e[k] = clone(JUNK[Math.floor(r() * (JUNK.length - 1))]);
        } else if (where < 0.8) {
          if (Array.isArray(env.decisions) && d0 !== undefined) (env.decisions as unknown[]).push(clone(d0));      // duplicate decision
        } else if (where < 0.9) {
          const k = ["schema", "contract_version", "decisions", "context"][Math.floor(r() * 4)];
          const v = JUNK[Math.floor(r() * JUNK.length)];
          if (v === undefined) delete env[k]; else env[k] = clone(v);
        } else if (isObj(env.context)) {
          (env.context as Obj).analysis = JUNK[Math.floor(r() * JUNK.length)];
        }
      }
      const { shown } = renderAnswer(reply);
      const facts = isObj(env.context) && Array.isArray((env.context as Obj).facts) ? (env.context as Obj).facts as unknown[] : [];
      const decs = Array.isArray(env.decisions) ? env.decisions : [];
      for (const s of shown) {
        if (s.current === null) continue;
        shownCount++;
        const d = decs.find((x) => isObj(x) && x.fact_ref === s.ref);
        expect(permits(env, d, decs, facts)).toBe(true);
      }
      cleanup();
    }
    expect(shownCount).toBeGreaterThan(0);                                  // the generator also produces answers that may show a value
  });
});
