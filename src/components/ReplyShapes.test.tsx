// @ts-ignore  (no Node typings in this project; Vitest runs in Node: a hash independent of the screen's)
import { createHash } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerFacts, DocumentAnswer } from "./ContractFacts";
import { extrasOf } from "./Sidekick";
import { applyRecords, decidedAtWords, factsOf, readableRecords } from "../data/contractFacts";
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
import rawWithheldNp from "../test/reply_shapes/sidekick_reply_withheld_not_processed.json?raw";
import rawWithheldTo from "../test/reply_shapes/sidekick_reply_withheld_timeout.json?raw";

// agentic-os's golden replies (tests/fixtures/reply_shapes/ at the commit in MANIFEST.json), generated from the real routes at the final
// contract heads, vendored byte for byte. Every test here reads them exactly as they are; a change on either side (a re-vendored file, a
// member added or dropped, a client call that no longer matches a route, a rule that no longer agrees) fails here.
afterEach(cleanup);
type O = Record<string, unknown>;
const RAW: Record<string, string> = { "agent_search.json": rawSearch, "card.json": rawCard, "decision.json": rawDecision, "export.json": rawExport,
  "records.json": rawRecords, "sidekick_reply.json": rawReply, "sidekick_reply_withheld_not_processed.json": rawWithheldNp,
  "sidekick_reply_withheld_timeout.json": rawWithheldTo };
const keys = (o: unknown) => Object.keys(o as O).sort();
const NO_VALUE = "No current value is given";
const card = (ref: string) => Array.from(document.querySelectorAll<HTMLElement>("[data-testid=fact]")).find((n) => n.dataset.factRef === ref)!;
const cellOf = (ref: string) => card(ref).querySelector("[data-testid=current-value]")!.textContent;
const decisions = (r: unknown) => ((r as O).resolution as { decisions: O[] }).decisions;
const refOf = (r: unknown, status: string) => String(decisions(r).find((d) => d.status === status)!.fact_ref);

describe("the vendored copies", () => {
  it("are the files the manifest pins (agentic-os commit and sha256)", () => {
    expect(manifest.source).toBe("redevops-io/agentic-os");
    expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
    const files = Object.keys(manifest.sha256).sort();
    expect(files).toEqual(["agent_search.json", "card.json", "decision.json", "export.json", "records.json", "sidekick_reply.json",
      "sidekick_reply_withheld_not_processed.json", "sidekick_reply_withheld_timeout.json"]);
    for (const f of files) {
      expect(RAW[f].length, f).toBeGreaterThan(100);                                   // the file's text, not an empty import
      expect(createHash("sha256").update(RAW[f], "utf8").digest("hex"), f).toBe((manifest.sha256 as Record<string, string>)[f]);
    }
  });
  it("carry no placeholder: every id and time is a real one", () => {
    for (const f of Object.keys(RAW)) expect(RAW[f], f).not.toContain("<volatile>");
  });
});

describe("the shapes, member by member", () => {
  it("a Sidekick reply carries the envelope and the verdict, and no older member", () => {
    expect(keys(replyFx)).toEqual(["actions", "app_state", "citations", "contract_facts", "extractive", "grounded", "model_selected", "notes", "provenance", "resolution",
      "text", "topic", "verdict"]);
    expect(keys(replyFx.resolution)).toEqual(["context", "contract_version", "decisions", "schema"]);
    expect(keys(replyFx.verdict)).toEqual(["facts", "withheld_all"]);
    expect(extrasOf(replyFx as never)?.doc).toBe(replyFx);                              // Sidekick draws it as a document answer
  });
  it("an agent search and an export carry the same envelope and verdict", () => {
    expect(keys(searchFx)).toEqual(["contract_facts", "facts", "passages", "resolution", "verdict"]);
    expect(keys(exportFx)).toEqual(["citations", "contract_facts", "facts", "question", "resolution", "schema", "verdict"]);
    expect(exportFx.schema).toBe("agentic-os.answer-export/v1");
  });
  it("the card names its answer and carries what the review shows", () => {
    for (const k of ["can_decide", "candidate_ref", "checks", "digest", "fact_ref", "file", "model", "resolution_version", "sentence", "slot", "slot_ref", "value", "verifier"])
      expect(cardFx, k).toHaveProperty(k);
    expect(cardFx.schema).toBe("aos.fact-candidate-card/v1");
    expect(cardFx.fact_ref).toBe(cardFx.slot_ref);
  });
  it("a decision answers {record}; records answer {records}, each bound to the current version", () => {
    expect(keys(decisionFx)).toEqual(["record"]);
    expect(decisionFx.record.schema).toBe("agentic-os.fact-decision-record/v1");
    expect(keys(recordsFx)).toEqual(["records"]);
    for (const r of recordsFx.records as O[]) {
      expect(r).toHaveProperty("resolution_version");
      expect(r).toHaveProperty("decided_at_resolution_version");
      expect(r).toHaveProperty("relation");
      expect(r.fact_ref).toBe(r.slot_ref);
    }
  });
});

describe("the real Sidekick reply", () => {
  it("shows its in-force figure, and withholds the one a model proposed, offering Review", async () => {
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => []) };
    render(<DocumentAnswer reply={replyFx} api={api as never} citations={replyFx.citations as never} />);
    expect(await screen.findByRole("button", { name: /Review to confirm or reject/ })).toBeTruthy();
    const shown = refOf(replyFx, "in_force"), proposed = refOf(replyFx, "unresolved");
    expect(cellOf(shown)).not.toBe(NO_VALUE);
    expect(cellOf(proposed)).toBe(NO_VALUE);
    expect(card(proposed).querySelector("[data-testid=fact-next]")!.textContent).toMatch(/^Needs checking: a model proposed a change/);
    expect(api.records).toHaveBeenCalled();
  });
  it("the server's own sentences are never drawn", () => {
    render(<DocumentAnswer reply={replyFx} citations={replyFx.citations as never} />);
    for (const s of replyFx.citations as O[]) for (const l of (s.line_status as O[] | undefined) ?? []) for (const x of (l.statuses as O[]) ?? [])
      if (typeof x.note === "string" && x.note) expect(document.body.textContent).not.toContain(x.note);
  });
  it("an agent search of the same answer gives the same views; its `facts` sentences are never drawn", () => {
    expect(JSON.stringify(factsOf(searchFx))).toBe(JSON.stringify(factsOf(replyFx)));
    render(<AnswerFacts reply={searchFx} />);
    for (const s of searchFx.facts as string[]) expect(document.body.textContent).not.toContain(s);
  });
  it("the export, after the confirmation, shows the confirmed figure with who confirmed it", () => {
    render(<AnswerFacts reply={exportFx} />);
    const confirmed = decisions(exportFx).find((d) => (d.confirmations as unknown[]).length > 0)!;
    expect(cellOf(String(confirmed.fact_ref))).not.toBe(NO_VALUE);
    expect(card(String(confirmed.fact_ref)).textContent).toMatch(/Confirmed by .* from a model proposal\./);
  });
});

describe("the card, decision and records flows against the exact shapes", () => {
  function routes(records: unknown[] = []) {
    const calls: { url: string; body?: O }[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as O : undefined;
      calls.push({ url, body });
      const u = new URL(url, "http://app");
      const out = u.pathname === "/api/knowledge/fact-candidate" ? cardFx : u.pathname === "/api/knowledge/fact-candidate/decision" ? decisionFx
        : u.pathname === "/api/knowledge/fact-confirmations" ? { records } : null;
      return new Response(JSON.stringify(out), { status: out ? 200 : 404 });
    });
    return { api: makeFactConfirmationApi("/", "main", fetcher as never) as FactConfirmationApi, calls };
  }
  it("Review reads the golden card for this answer, shows its evidence, and the decision posts what the route takes", async () => {
    const { api, calls } = routes();
    render(<AnswerFacts reply={replyFx} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    expect((await screen.findByTestId("review-sentence")).textContent).toBe(cardFx.sentence);
    const q = new URL(calls.find((c) => c.url.startsWith("/api/knowledge/fact-candidate?"))!.url, "http://app").searchParams;
    expect(Object.fromEntries(q)).toEqual({ project: "main", slot: cardFx.slot_ref, candidate: cardFx.candidate_ref, fact_ref: cardFx.fact_ref,
      resolution_version: cardFx.resolution_version, as_of: cardFx.as_of });
    const confirm = screen.getByRole("button", { name: "Confirm this proposal" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await screen.findByTestId("decision-result");
    expect(calls.find((c) => c.url === "/api/knowledge/fact-candidate/decision")!.body).toEqual({ project: "main", slot: cardFx.slot_ref, candidate: cardFx.candidate_ref,
      decision: "confirm", digest: cardFx.digest, fact_ref: cardFx.fact_ref, resolution_version: cardFx.resolution_version, as_of: cardFx.as_of });
    // the golden record is drawn as the confirmation of this proposal; Review is not offered again
    await waitFor(() => expect(card(cardFx.fact_ref).textContent).toMatch(/Confirmed by you on \d{4}-\d{2}-\d{2} from a model proposal\. Ask again/));
    expect(screen.queryAllByRole("button", { name: /Review to confirm or reject/ })).toHaveLength(0);
  });
  it("the golden records are readable, and bound only to the reading they name (the export's), with their decided-at version as history", async () => {
    const rs = recordsFx.records as O[];
    expect(readableRecords(rs)).toHaveLength(rs.length);
    const r0 = rs[0];
    expect(decidedAtWords(r0 as never)).toMatch(/^Decided at an earlier reading of the documents/);
    // the reply was the reading before the confirmation: the record names the later one, so nothing of it is drawn there
    render(<AnswerFacts reply={replyFx} api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => rs) } as never} />);
    expect(await screen.findByRole("button", { name: /Review to confirm or reject/ })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Decided at an earlier reading/);
    cleanup();
    // the export is that reading: the record is bound, and its decided-at version is said
    render(<AnswerFacts reply={exportFx} api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => rs) } as never} />);
    expect((await screen.findByTestId("decided-at")).textContent).toMatch(/^Decided at an earlier reading of the documents/);
    expect(cellOf(String(r0.fact_ref))).not.toBe(NO_VALUE);
  });
  it("a record reaches the item a confirmation made of its proposal only through that confirmation's own binding", () => {
    const r0 = (recordsFx.records as O[])[0];
    const view = factsOf(exportFx).find((v) => v.slotRef === r0.fact_ref)!;
    expect(view.basisRefs).not.toContain(r0.candidate_ref);                            // the proposal is not itself the basis: the item made of it is
    expect(applyRecords(view, [r0]).records).toHaveLength(1);
    expect(applyRecords(view, [{ ...r0, binding: "0".repeat(64) }]).records).toHaveLength(0);
    expect(applyRecords(view, [{ ...r0, relation: { ...(r0.relation as O), change: `${r0.candidate_ref}x` } }]).records).toHaveLength(0);
    // the same confirmation, invalidated, withholds the figure it made
    const gone = applyRecords(view, [{ ...r0, state: "invalidated" }]);
    expect(gone.current).toBeNull();
    expect(gone.withheldClass).toBe("stale_confirmation");
    expect(applyRecords(view, [{ ...r0, state: "invalidated", binding: "0".repeat(64) }]).current).not.toBeNull();
  });
  it("the export's figures are not changed by its records being read", async () => {
    const before = factsOf(exportFx).map((v) => v.current?.value ?? null);
    render(<AnswerFacts reply={exportFx} api={{ card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => recordsFx.records) } as never} />);
    await act(async () => { await Promise.resolve(); });
    await waitFor(() => expect(screen.queryAllByText(/still reading/)).toHaveLength(0));
    expect(decisions(exportFx).map((d) => { const v = cellOf(String(d.fact_ref)); return v === NO_VALUE ? null : v; })
      .map((t) => (t ? t.replace(/ \(from .*\)$/, "") : null))).toEqual(before);
  });
});
