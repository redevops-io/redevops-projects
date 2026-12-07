import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BY_STATUS, CONFIRMED, REF, RV, SLOT_REF, answer } from "./factFixtures";
import { drawAnswer } from "./answerHelpers";

// Cross-consumer conformance (owner directive 2026-12-06): every case is rendered as a full answer (figures + quoted lines, records
// applied), and a figure shows a current value IF AND ONLY IF an independent reading of the authoritative decision permits it.
//
// The oracle below is written from the FactDecision shape (2026-12-06) and runtime-contracts #55 `check_decision` /
// `presentable_value(decision, fact)`, and imports nothing from the adapter (no constants, no helpers).
//
// 1. The shared fixture pack: `src/test/conformance/pack.ts` (`loadCases(json)`) arrives in a PR stacked on this one. Cases have
//    the shape { name, reply, records?, expect?: { facts: { <fact_ref>: { presentable, value? } } } }; when present it is loaded below.
// 2. Seeded mutations of envelopes, decisions, entries, context facts, records and quoted lines.
afterEach(cleanup);

type O = Record<string, unknown>;
const own = (o: unknown, k: string): unknown => (typeof o === "object" && o !== null && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k) ? (o as O)[k] : undefined);
const plain = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);
function key(v: unknown, d = 0): string | null {                                   // canonical JSON, depth-bounded
  if (d > 32) return null;
  if (v === null || typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  if (Array.isArray(v)) { const p = v.map((x) => key(x, d + 1)); return p.includes(null) ? null : `[${p.join(",")}]`; }
  if (plain(v)) { const p = Object.keys(v).sort().map((k) => { const x = key(v[k], d + 1); return x === null ? null : JSON.stringify(k) + ":" + x; }); return p.includes(null) ? null : `{${p.join(",")}}`; }
  return null;
}
const STATUS = ["in_force", "deleted", "superseded", "conditional", "conflicted", "unresolved", "incomplete", "not_stated"];

/** The value a figure may show, per the shape doc and check_decision, or null. */
function oracle(reply: unknown, records: unknown[]): Map<string, string> {
  const out = new Map<string, string>();
  const env = own(reply, "resolution");
  if (own(env, "schema") !== "aos.resolution-response/v1" || own(env, "contract_version") !== "aos.resolution-contract/1") return out;
  const ctx = own(env, "context"), decs = list(own(env, "decisions"));
  if (!plain(ctx) || !decs || (Object.prototype.hasOwnProperty.call(ctx, "analysis") && !Array.isArray(own(ctx, "analysis")))) return out;
  const facts = list(own(ctx, "facts")) ?? [];
  const slotOf = (f: unknown) => `${own(own(f, "slot"), "family")}#slot:${own(own(f, "slot"), "key")}`;
  for (const d of decs) {
    if (!plain(d)) continue;
    const ref = own(d, "fact_ref"), rv = own(d, "resolution_version");
    if (typeof ref !== "string" || !ref || typeof rv !== "string" || !/^[0-9a-f]{64}$/.test(rv)) continue;
    if (own(d, "schema") !== "aos.fact-decision/v1" || own(d, "contract_version") !== "aos.resolution-contract/1") continue;
    if (decs.filter((x) => own(x, "fact_ref") === ref).length !== 1) continue;
    const fs = facts.filter((f) => plain(f) && plain(own(f, "slot")) && typeof own(own(f, "slot"), "family") === "string" && typeof own(own(f, "slot"), "key") === "string" && slotOf(f) === ref);
    if (fs.length !== 1) continue;
    const f = fs[0] as O;
    const st = own(d, "status");
    const lists = ["reasons", "citations", "candidates", "history", "confirmations"].map((k) => list(own(d, k)));
    if (typeof st !== "string" || !STATUS.includes(st) || lists.includes(null) || !plain(own(d, "inputs"))) continue;
    if (own(d, "presentable_current") !== true || own(d, "analysis_complete") !== true || !["in_force", "deleted"].includes(st)) continue;
    if (own(d, "as_of") !== own(f, "as_of") || own(d, "snapshot_id") !== own(f, "snapshot_id") || own(f, "status") !== st) continue;
    const a = own(f, "analysis");
    const docs = list(own(a, "documents"));
    const aComplete = plain(a) && own(a, "complete") === true && Array.isArray(own(a, "reasons")) && (own(a, "reasons") as unknown[]).length === 0 && !!docs && docs.length > 0
      && docs.every((x) => plain(x) && own(x, "complete") === true && Array.isArray(own(x, "reasons")) && (own(x, "reasons") as unknown[]).length === 0);
    if (!aComplete) continue;
    const unc = own(f, "uncertainty");
    if (Array.isArray(unc) && unc.length) continue;
    if ((lists[0] as unknown[]).length) continue;                                           // reasons: none for a presentable figure
    const fv = own(f, "value"), raw = own(fv, "raw");
    if (!plain(fv) || typeof raw !== "string" || !raw.trim() || key(own(d, "value")) === null || key(own(d, "value")) !== key(fv)) continue;
    const ev = (list(own(f, "evidence")) ?? []).filter(plain) as O[];
    const bound = (e: unknown, kind: string) => plain(e) && own(e, "fact_ref") === ref && own(e, "resolution_version") === rv && own(e, "kind") === kind && typeof own(e, "ref") === "string" && own(e, "ref") !== "";
    let ok = true;
    for (const c of (lists[1] as unknown[]).filter((e) => bound(e, "citation"))) { const first = ev.find((x) => own(x, "ref") === own(c, "ref")); if (!first || own(c, "label") !== own(first, "status")) ok = false; }
    for (const [i, kind] of [[2, "candidate"], [3, "history"]] as const) for (const c of (lists[i] as unknown[]).filter((e) => bound(e, kind))) {
      const items = ev.filter((x) => own(x, "ref") === own(c, "ref"));
      const ck = key(own(c, "value") ?? null);
      if (!items.length || ck === null || !items.some((x) => key(own(x, "value") ?? null) === ck)) ok = false;
      if (kind === "history" && (own(c, "label") !== "not_currently_applicable" || items.some((x) => own(x, "role") === "controlling"))) ok = false;
    }
    const inputs = own(d, "inputs");
    const inConf = (list(own(inputs, "confirmations")) ?? []).filter((x) => typeof x === "string") as string[];
    const bindings = new Set(ev.map((x) => own(own(x, "confirmation"), "binding")).filter((b) => typeof b === "string") as string[]);
    if (bindings.size !== new Set(inConf).size || [...bindings].some((b) => !inConf.includes(b))) ok = false;
    const inDocs = new Set((list(own(inputs, "documents")) ?? []).filter((x) => typeof x === "string") as string[]);
    if (ev.some((x) => !inDocs.has(String(own(x, "source_version")))) || (docs ?? []).some((x) => !inDocs.has(String(own(x, "source_version"))))) ok = false;
    if (own(inputs, "verifier_version") !== own(a, "verifier_version")) ok = false;
    const ctrl = ev.filter((x) => own(x, "role") === "controlling");
    if (!ctrl.length) ok = false;
    for (const x of ctrl) if (own(own(x, "extractor"), "kind") === "model") {
      const c = own(x, "confirmation");
      if (own(x, "verification") !== "verified_human" || !plain(c) || !inConf.includes(String(own(c, "binding"))) || typeof own(c, "person") !== "string" || !own(c, "person")
        || typeof own(c, "at") !== "string" || !own(c, "at")) ok = false;
    }
    if (records.some((r) => own(r, "slot_ref") === ref && own(r, "state") === "invalidated" && ctrl.some((x) => own(x, "ref") === own(r, "candidate_ref")))) ok = false;
    if (ok) out.set(ref, raw);
  }
  return out;
}

/** Render, then compare what is shown with what the oracle permits, both ways; and check every quoted line's real label and words. */
function check(reply: O, records: unknown[] = []) {
  const r = drawAnswer(reply, { records: records as never });
  const want = oracle(reply, records);
  const got = new Map<string, string>();
  for (const s of Array.from(r.container.querySelectorAll<HTMLElement>("[data-testid=fact]"))) {
    const b = s.querySelector("[data-testid=current-value] b");
    if (b) { expect(got.has(s.dataset.factRef ?? "")).toBe(false); got.set(s.dataset.factRef ?? "", b.textContent ?? ""); }
  }
  expect([...got.entries()].sort()).toEqual([...want.entries()].sort());          // shown IFF permitted, and the permitted value
  for (const li of Array.from(r.container.querySelectorAll(".sk-linestatus li"))) {
    const status = li.getAttribute("data-status") ?? "";
    const text = li.textContent ?? "";
    expect(text).not.toContain("SERVER NOTE");
    if (status === "in_force" || status === "deleted") {
      const v = [...want.values()].find((x) => text.endsWith(`: ${x}`));
      expect(v).toBeTruthy();                                                       // a value line only for a permitted figure, with its value
      expect(text).toMatch(/^(In force|Deleted) /);
    } else {
      expect(text).not.toMatch(/^In force|^Deleted/);
      expect(text).not.toContain(" as of ");                                       // only a current line states "as of"
    }
  }
  r.unmount();
  return want.size;
}

// ── 1. the shared pack ─────────────────────────────────────────────────────────────────────────────────────────────────────
const packModules = import.meta.glob("./conformance/pack.ts", { eager: true }) as Record<string, { loadCases?: (j?: unknown) => { name: string; reply: O; records?: unknown[]; expect?: { facts?: Record<string, { presentable?: boolean; value?: string }> } }[] }>;
const packJson = import.meta.glob("./conformance/*.json", { eager: true, import: "default" }) as Record<string, unknown>;
const cases = Object.values(packModules).flatMap((m) => (m.loadCases ? Object.values(packJson).flatMap((j) => m.loadCases!(j)) : []));
describe("the shared conformance fixture pack", () => {
  it("is loaded when present (it arrives in a PR stacked on this one)", () => expect(Array.isArray(cases)).toBe(true));
  type Case = (typeof cases)[number];
  const rows: [string, Case | null][] = cases.length ? cases.map((c) => [c.name, c]) : [["(none yet)", null]];
  it.each(rows)("%s", (_n, c) => {
    if (!c) return;
    check(c.reply, c.records ?? []);
    const facts = c.expect?.facts ?? {};
    const want = oracle(c.reply, c.records ?? []);
    for (const [ref, e] of Object.entries(facts)) expect(want.has(ref)).toBe(e.presentable === true);   // the pack's verdict and the oracle agree
  });
});

// ── 2. mutations ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const JUNK: unknown[] = [null, 0, 1, true, false, "", "x", "in_force", "deleted", "conditional", [], {}, ["truncated"], ["proposed_only"], { raw: "USD 1" }, { kind: "money", raw: 16400 },
  { kind: "money", raw: "USD 99" }, "2".repeat(64), RV, SLOT_REF, "aos.resolution-contract/2", "aos.fact-decision/v1", "aos.resolution-contract/1", "1999-01-01",
  "rcv1:" + "0".repeat(64), "verified_human", "proposed", "model", { kind: "model", id: "q", version: "1" }, { binding: "b".repeat(64) },
  { binding: "b".repeat(64), person: "p", at: "2026-12-06T10:00:00Z" }, "not_currently_applicable", "candidate", "controlling", "superseded", undefined];
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];
function set(o: O, k: string, v: unknown) { if (v === undefined) delete o[k]; else o[k] = clone(v); }

describe("mutation: a value is shown if and only if the decision permits it", () => {
  const bases = [BY_STATUS.in_force, BY_STATUS.deleted, CONFIRMED, BY_STATUS.unresolved, BY_STATUS.incomplete, BY_STATUS.conflicted, BY_STATUS.superseded];
  it("3,000 seeded mutations over envelopes, decisions, entries, context facts, records and quoted lines", () => {
    const r = rng(20261207);
    let permitted = 0, withheldCount = 0;
    for (let i = 0; i < 3000; i++) {
      const [f0, d0] = clone(pick(r, bases));
      const evs = Array.isArray(f0.evidence) ? (f0.evidence as O[]) : [];
      const lineRef = evs.length ? String(pick(r, evs).ref) : REF("A1_Amendment.txt", "1#c1");
      const reply = answer([[f0, d0]], { citations: [{ n: 1, locator: "a.txt:1", passage: "p", added_by_app: true,
        line_status: [{ line: "", statuses: [{ slot: "Monthly Fee", status: "in_force", note: "SERVER NOTE", ref: lineRef, fact_ref: SLOT_REF, resolution_version: RV }] }] }] }) as O;
      const env = reply.resolution as O;
      const records: unknown[] = [];
      for (let m = 0, n = 1 + Math.floor(r() * 3); m < n; m++) {
        const w = r();
        const d = (Array.isArray(env.decisions) ? (env.decisions as unknown[])[0] : undefined) as O | undefined;
        const f = (plain(env.context) && Array.isArray((env.context as O).facts) ? ((env.context as O).facts as unknown[])[0] : undefined) as O | undefined;
        if (w < 0.25 && plain(d)) set(d, pick(r, ["schema", "contract_version", "fact_ref", "resolution_version", "status", "analysis_complete", "presentable_current", "reasons",
          "citations", "candidates", "history", "confirmations", "value", "inputs", "as_of", "snapshot_id"]), pick(r, JUNK));
        else if (w < 0.4 && plain(d)) {                                                     // an entry: unbind, relabel, revalue, break
          const l = d[pick(r, ["citations", "candidates", "history", "confirmations"])];
          if (Array.isArray(l) && l.length && plain(l[0])) set(l[0] as O, pick(r, ["fact_ref", "resolution_version", "label", "kind", "ref", "value"]), pick(r, JUNK));
        } else if (w < 0.6 && plain(f)) {                                                   // the context fact
          const k = pick(r, ["status", "value", "analysis", "uncertainty", "as_of", "snapshot_id", "evidence", "slot"]);
          if (k === "value" && plain(f.value) && r() < 0.5) set(f.value as O, "raw", pick(r, JUNK));
          else if (k === "analysis" && plain(f.analysis) && r() < 0.6) set(f.analysis as O, pick(r, ["complete", "reasons", "documents", "verifier_version"]), pick(r, JUNK));
          else if (k === "evidence" && Array.isArray(f.evidence) && f.evidence.length && plain(f.evidence[0]))
            set(f.evidence[0] as O, pick(r, ["role", "status", "extractor", "verification", "confirmation", "value", "source_version", "ref"]), pick(r, JUNK));
          else set(f, k, pick(r, JUNK));
        } else if (w < 0.7) {                                                               // a record
          records.push({ slot_ref: r() < 0.8 ? SLOT_REF : "x", candidate_ref: evs.length ? String(pick(r, evs).ref) : "y", decision: "confirm", person: "p",
            at: "2026-12-06T00:00:00Z", state: r() < 0.5 ? "invalidated" : "active", resolution_version: r() < 0.5 ? RV : "2".repeat(64), reason: "document_changed" });
        } else if (w < 0.8) {                                                               // the quoted line
          const s = ((reply.citations as O[])[0].line_status as O[])[0].statuses as O[];
          set(s[0], pick(r, ["ref", "fact_ref", "resolution_version", "status"]), pick(r, JUNK));
        } else if (w < 0.88 && Array.isArray(env.decisions) && d) (env.decisions as unknown[]).push(clone(d));
        else if (w < 0.95) set(env, pick(r, ["schema", "contract_version", "decisions", "context"]), pick(r, JUNK));
        else if (plain(env.context)) set(env.context as O, "analysis", pick(r, JUNK));
      }
      if (check(reply, records)) permitted++; else withheldCount++;
    }
    expect(permitted).toBeGreaterThan(100);                                                 // both directions are exercised
    expect(withheldCount).toBeGreaterThan(100);
  });
});
