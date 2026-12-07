// @ts-ignore  (no Node typings in this project; Vitest runs in Node: a hash independent of the screen's)
import { createHash } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerFacts, DocumentAnswer } from "./ContractFacts";
import { extrasOf } from "./Sidekick";
import { decidedAtWords, factsOf, readableRecords } from "../data/contractFacts";
import { canonicalJson } from "../data/sha256";
import { makeFactConfirmationApi, type FactConfirmationApi } from "../data/factConfirmation";
import manifest from "../test/reply_shapes/MANIFEST.json";
import replyFx from "../test/reply_shapes/sidekick_reply.json";
import searchFx from "../test/reply_shapes/agent_search.json";
import cardFx from "../test/reply_shapes/card.json";
import decisionFx from "../test/reply_shapes/decision.json";
import recordsFx from "../test/reply_shapes/records.json";
import exportFx from "../test/reply_shapes/export.json";
import rawReply from "../test/reply_shapes/sidekick_reply.json?raw";
import rawSearch from "../test/reply_shapes/agent_search.json?raw";
import rawCard from "../test/reply_shapes/card.json?raw";
import rawDecision from "../test/reply_shapes/decision.json?raw";
import rawRecords from "../test/reply_shapes/records.json?raw";
import rawExport from "../test/reply_shapes/export.json?raw";

// agentic-os's golden replies (tests/fixtures/reply_shapes/ at the commit in MANIFEST.json), generated from the real routes, vendored
// byte for byte. Every test here reads them as they are; a change on either side (a re-vendored file, a member added or dropped, a client
// call that no longer matches a route) fails here.
afterEach(cleanup);
type O = Record<string, unknown>;
const RAW: Record<string, string> = { "agent_search.json": rawSearch, "card.json": rawCard, "decision.json": rawDecision, "export.json": rawExport,
  "records.json": rawRecords, "sidekick_reply.json": rawReply };
const clone = <T,>(x: T): T => structuredClone(x);
const keys = (o: unknown) => Object.keys(o as O).sort();
const cells = () => screen.queryAllByTestId("current-value").map((n) => n.textContent).join("|");
const NO_VALUE = "No current value is given";
/** "<volatile>" stands for a value the server makes up per run (an id, a time): a concrete one of the same kind, nothing else changed */
const concrete = <T,>(r: T, at = "2026-12-06T10:00:00Z"): T => JSON.parse(JSON.stringify(r), (k, v) => (v !== "<volatile>" ? v : k === "at" ? at : k === "id" ? "fc-golden-1" : v));

describe("the vendored copies", () => {
  it("are the files the manifest pins (agentic-os commit and sha256)", () => {
    expect(manifest.source).toBe("redevops-io/agentic-os");
    expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
    const files = Object.keys(manifest.sha256).sort();
    expect(files).toEqual(["agent_search.json", "card.json", "decision.json", "export.json", "records.json", "sidekick_reply.json"]);
    for (const f of files) {
      expect(RAW[f].length, f).toBeGreaterThan(100);                                   // the file's text, not an empty import
      expect(createHash("sha256").update(RAW[f], "utf8").digest("hex"), f).toBe((manifest.sha256 as Record<string, string>)[f]);
    }
  });
});

describe("the shapes, member by member", () => {
  it("a Sidekick reply carries the envelope and the verdict, and no older member", () => {
    expect(keys(replyFx)).toEqual(["actions", "app_state", "citations", "contract_facts", "extractive", "grounded", "model_selected", "notes", "provenance", "resolution",
      "text", "topic", "verdict"]);
    expect(Object.prototype.hasOwnProperty.call(replyFx, "resolved_context")).toBe(false);
    expect(keys(replyFx.resolution)).toEqual(["context", "contract_version", "decisions", "schema"]);
    expect(keys(replyFx.verdict)).toEqual(["facts", "withheld_all"]);
    expect(extrasOf(replyFx as never)?.doc).toBe(replyFx);                              // Sidekick draws it as a document answer
  });
  it("an agent search and an export carry the same envelope and verdict", () => {
    expect(keys(searchFx)).toEqual(["contract_facts", "facts", "passages", "resolution", "verdict"]);
    expect(keys(exportFx)).toEqual(["citations", "contract_facts", "facts", "question", "resolution", "schema", "verdict"]);
    expect(exportFx.schema).toBe("agentic-os.answer-export/v1");
  });
  it("the card names its answer and carries everything the review shows", () => {
    expect(keys(cardFx)).toEqual(["as_of", "binding", "can_decide", "candidate_ref", "checks", "content_hash", "digest", "document_version", "documents", "effective_from",
      "fact_ref", "file", "item", "model", "relation", "resolution_version", "schema", "sentence", "slot", "slot_ref", "slot_wire", "snapshot_id", "source", "span",
      "value", "value_wire", "verification", "verifier"]);
    expect(cardFx.schema).toBe("aos.fact-candidate-card/v1");
  });
  it("a decision answers {record}; records answer {records}, each bound to the current version and saying the one it was decided at", () => {
    expect(keys(decisionFx)).toEqual(["record"]);
    expect(decisionFx.record.schema).toBe("agentic-os.fact-decision-record/v1");
    expect(keys(recordsFx)).toEqual(["records"]);
    for (const r of recordsFx.records) {
      expect(r).toHaveProperty("resolution_version");
      expect(r).toHaveProperty("decided_at_resolution_version");
      expect(r).toHaveProperty("relation");
      expect(r.fact_ref).toBe(r.slot_ref);
    }
  });
});

// The golden replies were decided by agentic-os's runtime-contracts pin (#55 at 45522fe1). Three rules of #55 since then (which this client
// mirrors) are not met by them, so the client withholds the figure. These tests say exactly that; when agentic-os re-exports with the
// current #55, the first one fails, and the second becomes the plain "the real reply shows its figure" test.
/** resolved.digit_free (#55 4045852): "q" is written "qq", each digit d "q" + "abcdefghij"[d] */
const digitFree = (t: string) => [...t].map((ch) => (ch === "q" ? "qq" : /[0-9]/.test(ch) ? `q${"abcdefghij"[Number(ch)]}` : ch)).join("");
const rvOf = (d: O) => createHash("sha256").update(canonicalJson({ contract_version: d.contract_version, fact_ref: d.fact_ref, as_of: d.as_of, snapshot_id: d.snapshot_id,
  inputs: d.inputs })!, "utf8").digest("hex") as string;
/** every resolution version of the golden replies, and the one the same decision has once its versions are spelled digit-free */
const RV_NOW = new Map<string, string>();
for (const r of [replyFx, searchFx, exportFx]) for (const d of clone(r.resolution.decisions) as O[]) {
  const inputs = d.inputs as O;
  for (const k of ["extractor_version", "linker_version"]) inputs[k] = digitFree(String(inputs[k]));
  RV_NOW.set(String(d.resolution_version), rvOf(d));
}
/** the same answer under its current resolution version (in the reply, its verdict and lines, and in the card, decision and records) */
const sameReadingNow = <T,>(x: T): T => { let t = JSON.stringify(x); for (const [a, b] of RV_NOW) t = t.split(a).join(b); return JSON.parse(t); };
const RULES_SINCE_PIN = {
  /** a candidate's value comes only from an admissible item (#55 decision.py: an unverified item is cited without its value) */
  candidateValueOnlyWhenAdmissible: (r: O) => { for (const d of (r.resolution as { decisions: O[] }).decisions) for (const c of d.candidates as O[]) if (d.presentable_current !== true) delete c.value; },
  /** evidence locators are strict free text (#55 f13ee4fb): no number characters */
  digitFreeLocators: (r: O) => { for (const f of ((r.resolution as O).context as { facts: { evidence: { span: { locator: string } }[] }[] }).facts) for (const e of f.evidence) e.span.locator = e.span.locator.replace(/[0-9]/g, "").replace(/#c-$/, "#clause"); },
  /** extractor and linker versions are digit-free (#55 4045852, N4); the resolution version is over them, so it is the new one */
  digitFreeVersions: (r: O) => { for (const d of (r.resolution as { decisions: O[] }).decisions) { const i = d.inputs as O; for (const k of ["extractor_version", "linker_version"]) i[k] = digitFree(String(i[k])); } },
};
const underCurrentRules = (r: unknown) => {
  const c = clone(r) as O;
  RULES_SINCE_PIN.candidateValueOnlyWhenAdmissible(c); RULES_SINCE_PIN.digitFreeLocators(c); RULES_SINCE_PIN.digitFreeVersions(c);
  return sameReadingNow(c);
};
const cardNow = sameReadingNow(cardFx);

describe("the real Sidekick reply", () => {
  it("as exported at the pinned commit: its figure is withheld as unreadable (it does not meet the current #55 rules); nothing offered", async () => {
    const [v] = factsOf(replyFx);
    expect(v.unreadable).toBe(true);
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => []) };
    render(<AnswerFacts reply={replyFx} api={api as never} />);
    await act(async () => { await Promise.resolve(); });
    expect(cells()).toBe(NO_VALUE);
    expect(screen.queryAllByRole("button", { name: /Review to confirm or reject/ })).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/15,000/);
  });
  it("decided under the current rules: its figure is shown (unresolved, no current value) and its model proposal gets a Review button", async () => {
    const reply = underCurrentRules(replyFx);
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => []) };
    render(<DocumentAnswer reply={reply} api={api as never} citations={replyFx.citations as never} />);
    const btn = await screen.findByRole("button", { name: /Review to confirm or reject: the proposal for Monthly Fee/ });
    expect(btn).toBeTruthy();
    expect(screen.getByTestId("fact").getAttribute("aria-label")).toBe("Monthly Fee: Unresolved");
    expect(cells()).toBe(NO_VALUE);
    expect(api.records).toHaveBeenCalledWith([cardFx.fact_ref]);
    // the server's own sentences (contract_facts, citation notes) are never drawn
    expect(document.body.textContent).not.toMatch(/a candidate, not a current value/);
  });
  it("each of the three rules alone keeps it withheld: with the versions as exported (digits), the figure could not be read", () => {
    const twoRules = clone(replyFx) as O;
    RULES_SINCE_PIN.candidateValueOnlyWhenAdmissible(twoRules); RULES_SINCE_PIN.digitFreeLocators(twoRules);
    expect(String(((twoRules.resolution as { decisions: O[] }).decisions[0].inputs as O).extractor_version)).toMatch(/[0-9]/);
    const [v] = factsOf(twoRules);
    expect(v.unreadable).toBe(true);
    expect(v.withheldBecause.join(" ")).toMatch(/malformed/);
    expect(digitFree("context-runtime 0.6.0")).toBe("context-runtime qa.qg.qa");
    expect(digitFree("qwen q1")).toBe("qqwen qqqb");
  });
  it("an agent search of the same answer gives the same views; its `facts` sentences are never drawn", () => {
    expect(JSON.stringify(factsOf(underCurrentRules(searchFx)))).toBe(JSON.stringify(factsOf(underCurrentRules(replyFx))));
    render(<AnswerFacts reply={underCurrentRules(searchFx)} />);
    expect(document.body.textContent).not.toMatch(/Candidates, not current values/);
  });
  it("the export (after a confirmation) is withheld: the confirmation's binding does not match the evidence as exported", () => {
    // its extractor ids were replaced by "<volatile>", and the binding is a hash over them: the export can only be checked with the real ids
    const [v] = factsOf(underCurrentRules(exportFx));
    expect(v.current).toBeNull();
    expect(v.withheldBecause.join(" ")).toMatch(/confirmation/);
  });
});

describe("the card, decision and records flows against the exact shapes", () => {
  function routes() {
    const calls: { url: string; body?: O }[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as O : undefined;
      calls.push({ url, body });
      const u = new URL(url, "http://app");
      const out = u.pathname === "/api/knowledge/fact-candidate" ? cardNow : u.pathname === "/api/knowledge/fact-candidate/decision" ? sameReadingNow(concrete(decisionFx))
        : u.pathname === "/api/knowledge/fact-confirmations" ? { records: [] } : null;
      return new Response(JSON.stringify(out), { status: out ? 200 : 404 });
    });
    return { api: makeFactConfirmationApi("/", "main", fetcher as never) as FactConfirmationApi, calls };
  }
  it("Review reads the golden card for this answer, shows its evidence, and the decision posts what the route takes", async () => {
    const { api, calls } = routes();
    render(<AnswerFacts reply={underCurrentRules(replyFx)} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    expect((await screen.findByTestId("review-sentence")).textContent).toBe(cardFx.sentence);
    const card = new URL(calls.find((c) => c.url.startsWith("/api/knowledge/fact-candidate?"))!.url, "http://app").searchParams;
    expect(Object.fromEntries(card)).toEqual({ project: "main", slot: cardFx.slot_ref, candidate: cardFx.candidate_ref, fact_ref: cardFx.fact_ref,
      resolution_version: cardNow.resolution_version });
    const confirm = screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await screen.findByTestId("decision-result");
    const post = calls.find((c) => c.url === "/api/knowledge/fact-candidate/decision")!.body;
    expect(post).toEqual({ project: "main", slot: cardFx.slot_ref, candidate: cardFx.candidate_ref, decision: "confirm", digest: cardFx.digest,
      fact_ref: cardFx.fact_ref, resolution_version: cardNow.resolution_version, as_of: cardFx.as_of });
    // the golden record (concrete id and time) is drawn as the confirmation of this proposal; Review is not offered again
    await waitFor(() => expect(document.body.textContent).toMatch(/Confirmed by you on 2026-12-06 from a model proposal\. Ask again/));
    expect(screen.queryAllByRole("button", { name: /Review to confirm or reject/ })).toHaveLength(0);
  });
  it("a golden record carries the CURRENT version: it is not bound to the older answer it was decided on, and says its decided-at version", async () => {
    const rs = sameReadingNow(concrete(recordsFx.records));
    expect(readableRecords(rs)).toHaveLength(1);
    expect(decidedAtWords(rs[0] as never)).toBe(`Decided at an earlier reading of the documents (version ${rs[0].decided_at_resolution_version.slice(0, 12)}); bound to this reading now.`);
    render(<AnswerFacts reply={underCurrentRules(replyFx)} api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => rs) } as never} />);
    expect(await screen.findByRole("button", { name: /Review to confirm or reject/ })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Confirmed by you|Decided at an earlier reading/);
  });
  it("a golden record as exported (\"<volatile>\" time) is not drawn", () => {
    expect(readableRecords(recordsFx.records)).toHaveLength(0);
    expect(readableRecords([decisionFx.record])).toHaveLength(0);
  });
});
