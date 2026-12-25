// @ts-ignore  (no Node typings in this project; Vitest runs in Node: a hash independent of the screen's)
import { createHash } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentAnswer } from "./ContractFacts";
import { Sidekick } from "./Sidekick";
import { PendingProvider } from "../hooks/usePending";
import { canonRef, carriesAny, coverageOf, factsOf, nextStep, slotKey, WITHHELD_TAIL } from "../data/contractFacts";
import { FactConfirmationError, type FactConfirmationApi } from "../data/factConfirmation";
import type { DataClient } from "../data/client";
import { expectNoViolations } from "../test/axe";
import { BY_STATUS, answer } from "../test/factFixtures";
import manifest from "../test/reply_shapes_d6/MANIFEST.json";
import mixedFx from "../test/reply_shapes_d6/d6_mixed.json";
import allFx from "../test/reply_shapes_d6/d6_all_withheld.json";
import shownFx from "../test/reply_shapes_d6/d6_shown_although.json";
import lockedFx from "../test/reply_shapes_d6/d6_locked_part.json";
import rawMixed from "../test/reply_shapes_d6/d6_mixed.json?raw";
import rawAll from "../test/reply_shapes_d6/d6_all_withheld.json?raw";
import rawShown from "../test/reply_shapes_d6/d6_shown_although.json?raw";
import rawLocked from "../test/reply_shapes_d6/d6_locked_part.json?raw";

// Owner decision D6 (2026-12-25): "For authoritative document-derived figures, incomplete access could conceal an amendment, superseding
// agreement or contradictory evidence. A disclaimer alone does not make a potentially outdated figure safe to present as current."
// The replies here are agentic-os's own (MANIFEST.json: the commit and the worlds of tests/test_d6_figure_coverage.py), read as they are.
// Each test checks what the person reads: which figure is withheld and why (no value, candidate, history or review), what was searched,
// what was not and what to do, and which figures are let through and why.
afterEach(cleanup);
type O = Record<string, unknown>;
type Cov = { not_read: O[]; withheld: { fact_ref: string; slot: string; words: string; because: O[] }[]; shown_despite: { fact_ref: string; slot: string; unrelated: O[] }[] };
const cov = (r: unknown) => (r as { coverage: Cov }).coverage;
const RAW: Record<string, string> = { "d6_mixed.json": rawMixed, "d6_all_withheld.json": rawAll, "d6_shown_although.json": rawShown, "d6_locked_part.json": rawLocked };
const NO_VALUE = "No current value is given";
const cardOf = (ref: string) => Array.from(document.querySelectorAll<HTMLElement>("[data-testid=fact]")).find((n) => n.dataset.factRef === ref) ?? null;
const coverageLines = () => Array.from(document.querySelectorAll("[data-testid=answer-coverage] li")).map((li) => li.textContent ?? "");
const body = () => document.body.textContent ?? "";
const ACCESS_FIX = "Change the folder's permissions, or choose another folder. Then press Connect & scan again.";
function draw(reply: unknown, api: FactConfirmationApi | null = null) {
  const r = reply as O;
  return render(<DocumentAnswer reply={reply} api={api} citations={r.citations as never} extractive text={r.text as string} />);
}
function recordsApi() {
  return { card: vi.fn(async () => { throw new FactConfirmationError(409, "not_indexed", "The figure cannot be checked now."); }), decide: vi.fn(), records: vi.fn(async () => []) } as unknown as
    FactConfirmationApi & { card: ReturnType<typeof vi.fn>; records: ReturnType<typeof vi.fn> };
}
/** A withheld figure's card: its name, the server's reason, no value, and nothing that could give one. */
function expectWithheldCard(ref: string, slot: string, words: string) {
  const card = cardOf(ref)!;
  expect(card, ref).toBeTruthy();
  expect(card.querySelector(".fact-hd b")!.textContent).toBe(slot);
  expect(card.querySelector("[data-testid=current-value]")!.textContent).toBe(NO_VALUE);
  expect(card.querySelector(".fact-meaning")!.textContent).toBe(`Withheld: ${words}.`);
  for (const sel of ["[data-testid=fact-candidate]", ".fact-earlier", ".fact-evidence", ".fact-history", ".fact-cands", "button"]) expect(card.querySelector(sel), `${slot}: ${sel}`).toBeNull();
}

describe("the vendored replies", () => {
  it("are the files the manifest pins, made by agentic-os at the commit it names, with no machine path", () => {
    expect(manifest.source).toBe("redevops-io/agentic-os");
    expect(manifest.commit).toMatch(/^617e99eb20da07f322eb89a3c907df29f886e96f$/);
    expect(Object.keys(manifest.sha256).sort()).toEqual(Object.keys(RAW).sort());
    for (const [f, raw] of Object.entries(RAW)) {
      expect(createHash("sha256").update(raw, "utf8").digest("hex"), f).toBe((manifest.sha256 as Record<string, string>)[f]);
      expect(raw, f).not.toMatch(/\/Users\/|\/home\/|\/private\/var\/|pytest/);
    }
  });
  it("carry the server's coverage record: rule d6/4, what was not read, and each figure withheld or let through", () => {
    for (const r of [mixedFx, allFx, shownFx, lockedFx]) {
      expect((r as O).coverage).toMatchObject({ rule: "d6/4", complete: false });
      expect(coverageOf(r)).toBeTruthy();
    }
    // beside a withheld figure the server sends the envelope cut down to the figures it keeps: nothing of a withheld one is in it
    const env = (mixedFx as { resolution: { decisions: O[]; context: { facts: O[] } } }).resolution;
    const held = cov(mixedFx).withheld.map((w) => w.fact_ref), kept = cov(mixedFx).shown_despite.map((s) => s.fact_ref);
    expect(held.length).toBeGreaterThan(0);
    expect(kept.length).toBeGreaterThan(0);
    expect(env.decisions.map((d) => d.fact_ref).sort()).toEqual([...kept].sort());
    expect(env.context.facts).toHaveLength(kept.length);
    for (const ref of held) expect(JSON.stringify(env)).not.toContain(ref);
    expect((mixedFx as { verdict: O }).verdict.withheld_all).toBeNull();
    expect(Object.keys((mixedFx as { verdict: { facts: O } }).verdict.facts).sort()).toEqual([...kept].sort());
  });
});

describe("some figures withheld, others let through (the defect: a generic card with no reason, and no disclosure)", () => {
  it("each withheld figure: its name and the server's reason, no value, candidate, history or review", async () => {
    const api = recordsApi();
    const { container } = draw(mixedFx, api);
    for (const w of cov(mixedFx).withheld) {
      expect(w.words).toMatch(/^not shown because Corbel Media could not be read, and what was not read could contain a later amendment or a superseding agreement of this contract$/);
      expectWithheldCard(w.fact_ref, w.slot, w.words);
    }
    expect(body()).not.toMatch(/its record is malformed|the server's check of this figure is missing/);
    // two contracts each have a MONTHLY FEE: the withheld one is named with its contract, in the server's words
    const fees = screen.getAllByRole("region", { name: /^MONTHLY FEE\b/ }).map((n) => n.getAttribute("aria-label"));
    expect(fees).toHaveLength(2);
    expect(new Set(fees).size).toBe(2);
    expect(fees).toContain("MONTHLY FEE (MASTER SERVICES AGREEMENT, Corbel Media Ltd and Fenwick Tools plc): Withheld");
    // the withheld figures' values (USD 9000 and USD 500 of the other contract) are nowhere on the screen
    expect(body()).not.toMatch(/9000|USD 500\b/);
    // records are asked for the figures kept (a person's confirmation can bear on them), never for a figure no record can change
    await waitFor(() => expect(api.records).toHaveBeenCalled());
    const held = new Set(cov(mixedFx).withheld.map((w) => w.fact_ref));
    for (const [slots] of api.records.mock.calls as [string[], string][]) {
      expect(slots.length).toBeGreaterThan(0);
      for (const s of slots) expect(held.has(s)).toBe(false);
    }
    expect(api.card).not.toHaveBeenCalled();
    await expectNoViolations(container);
  });
  it("what was searched in full, what was not and the access fix, in the server's words", () => {
    draw(mixedFx);
    const lines = coverageLines();
    expect(lines).toContain("Searched in full: Documents (this session only), Fenwick (this session only).");
    expect(lines).toContain("Not searched: Corbel Media, because the app cannot read it now.");
    expect(lines.some((l) => l.includes("The app cannot read this folder") && l.includes(ACCESS_FIX))).toBe(true);
  });
  it("each figure let through is shown from its checked decision, with why what was not read cannot bear on it", async () => {
    const { container } = draw(mixedFx);
    const lines = coverageLines();
    const views = factsOf(mixedFx);
    // the figures D6 allows keep their values (owner rule: allowed figures are shown)
    expect(views.filter((v) => v.current).map((v) => v.current!.value).sort()).toEqual(["120 days", "90 days", "USD 120400"].sort());
    for (const s of cov(mixedFx).shown_despite) {
      expect(s.slot).toMatch(/ \(MASTER SERVICES AGREEMENT, Dunmore Retail plc and Ivel Freight Ltd\)$/);
      const why = String(s.unrelated[0].unrelated);
      expect(why).toMatch(/^its name names Corbel Media Ltd, a party to another contract/);
      const v = views.find((x) => x.slotRef === s.fact_ref)!;
      expect(v.label).toBe(s.slot);                                               // named with its contract, as the coverage names it
      const card = cardOf(s.fact_ref)!;
      expect(card.querySelector(".fact-meaning")?.textContent ?? "").not.toMatch(/sends no checked decision|malformed|did not pass the shared contract checks/);
      if (v.current) {
        expect(lines).toContain(`${s.slot} is shown although Corbel Media could not be read: Corbel Media: ${why}.`);
        expect(card.querySelector("[data-testid=current-value]")!.textContent).toContain(v.current.value);
      } else {
        expect(lines).toContain(`What was not read does not withhold ${s.slot}, although Corbel Media could not be read: Corbel Media: ${why}.`);
        expect(card.querySelector("[data-testid=current-value]")!.textContent).toBe(NO_VALUE);
      }
    }
    // the withheld figures keep their cards, with the server's reason and the contract-qualified name
    for (const w of cov(mixedFx).withheld) {
      expect(views.find((x) => x.slotRef === w.fact_ref)!.withheldClass).toBe("access_incomplete");
      expect(w.slot).toMatch(/ \(MASTER SERVICES AGREEMENT, Corbel Media Ltd and Fenwick Tools plc\)$/);
    }
    await expectNoViolations(container);
  });
  it("the written answer is still not drawn (it states figures this screen cannot check), and the disclosure is drawn instead", () => {
    draw(mixedFx);
    expect(screen.getByTestId("answer-text-withheld")).toBeTruthy();
    expect(screen.getByTestId("answer-coverage")).toBeTruthy();
  });
  it("in Sidekick: the same disclosure, inside the answer", async () => {
    const client = { askSidekick: vi.fn(async () => mixedFx), getTemplates: vi.fn(async () => []) } as unknown as DataClient;
    const { container } = render(<PendingProvider store={null} desktop={null}><Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}}
      seed={{ text: "What Monthly Fee applies under the Master Services Agreement?", send: true, nonce: 1 }} facts={recordsApi()} /></PendingProvider>);
    const note = await screen.findByTestId("answer-coverage");
    expect(container.querySelector(".msg.sk [data-testid=answer-coverage]")).toBe(note);
    expect(within(note).getByText("Not searched: Corbel Media, because the app cannot read it now.")).toBeTruthy();
    const w = cov(mixedFx).withheld[0];
    expectWithheldCard(w.fact_ref, w.slot, w.words);
    await expectNoViolations(container.querySelector(".msg.sk:last-of-type") ?? container);
  });
});

describe("every figure withheld: the existing wording stays", () => {
  for (const [name, reply, part] of [["a folder that cannot be read", allFx, "QA-Denied could not be read"],
    ["a locked subfolder", lockedFx, "private/ in Mixed (this session only) was not read (it could not be opened)"]] as const) {
    it(`${name}: the answer's reason, the unread list and its fix as before; each figure named with its reason; what was searched`, async () => {
      const { container } = draw(reply);
      const held = screen.getByTestId("answer-withheld-reason");
      expect(held.textContent).toBe("No contract figure is given, because a registered folder has not been read completely.");
      const unread = screen.getByTestId("answer-unread");
      const partial = (reply as { contract_facts_partial: { recovery: string; unread: { folder: string; file: string; why_words: string }[] } }).contract_facts_partial;
      for (const u of partial.unread) expect(unread.textContent).toContain(`Not read in ${u.folder}: ${u.file} (${u.why_words}).`);
      expect(unread.textContent).toContain(partial.recovery);
      expect(partial.recovery).toContain(ACCESS_FIX);
      expect(coverageLines()).toEqual(["Searched in full: Documents (this session only)."]);   // nothing said twice
      for (const w of cov(reply).withheld) {
        expect(w.words).toBe(`not shown because ${part}, and what was not read ${WITHHELD_TAIL}`);
        expectWithheldCard(w.fact_ref, w.slot, w.words);
      }
      expect(body()).not.toMatch(/16400|47200|16,400|47,200/);
      await expectNoViolations(container);
    });
  }
});

describe("every unread part demonstrably unrelated: the verified figures are shown, and what was not read is still named", () => {
  it("'shown although … : why' for each figure shown with its value; the one without a value is not called shown", async () => {
    const { container } = draw(shownFx);
    const lines = coverageLines();
    expect(lines).toContain("Searched in full: Documents (this session only).");
    expect(lines).toContain("Not searched: Corbel, because the app cannot read it now.");
    expect(lines.some((l) => l.includes(ACCESS_FIX))).toBe(true);
    const views = factsOf(shownFx);
    for (const s of cov(shownFx).shown_despite) {
      const why = `Corbel: ${String(s.unrelated[0].unrelated)}`;
      const v = views.find((x) => x.slotRef === s.fact_ref)!;
      if (v.current) {
        expect(lines).toContain(`${s.slot} is shown although Corbel could not be read: ${why}.`);
        expect(cardOf(s.fact_ref)!.querySelector("[data-testid=current-value]")!.textContent).toContain(v.current.value);
      } else expect(lines).toContain(`What was not read does not withhold ${s.slot}, although Corbel could not be read: ${why}.`);
    }
    expect(views.filter((v) => v.current).map((v) => v.current!.value).sort()).toEqual(["120 days", "90 days", "USD 120400", "USD 16400", "deleted"].sort());
    await expectNoViolations(container);
  });
});

describe("the coverage record is the server's; this screen only withholds", () => {
  // a figure's name in the coverage carries its contract: "MONTHLY FEE (MASTER SERVICES AGREEMENT, …)"
  const ref = (r: unknown, slot: string) => cov(r).shown_despite.find((s) => s.slot === slot || s.slot.startsWith(`${slot} (`))!.fact_ref;
  const allWithheld = (r: unknown) => {
    const views = factsOf(r);
    expect(views.length).toBeGreaterThan(1);
    for (const v of views) { expect(v.current).toBeNull(); expect(v.candidates).toEqual([]); expect(v.superseded).toEqual([]); }
  };
  const withholdFee = (r: O, fee: string) => {
    const c = cov(r);
    const words = `not shown because Corbel could not be read, and what was not read ${WITHHELD_TAIL}`;
    return { ...r, coverage: { ...c, shown_despite: c.shown_despite.filter((s) => s.fact_ref !== fee),
      withheld: [{ fact_ref: fee, slot: "MONTHLY FEE", words, because: [{ kind: "folder", folder: "Corbel", part: "", related: "nothing shows it cannot hold a document of this contract" }] }] } };
  };
  it("an envelope that still carries a figure the coverage withholds, as a decision or as a fact of its context: every figure is withheld", () => {
    const fee = ref(shownFx, "MONTHLY FEE");
    type Env = { decisions: O[]; context: { facts: { slot: { family: string; key: string } }[] } & O } & O;
    const env = (shownFx as { resolution: Env }).resolution;
    const isFee = (f: { slot: { family: string; key: string } }) => `${f.slot.family}#slot:${f.slot.key.toLowerCase()}` === fee;
    expect(env.context.facts.some(isFee)).toBe(true);
    // only as a decision
    allWithheld({ ...withholdFee(shownFx as O, fee), resolution: { ...env, context: { ...env.context, facts: env.context.facts.filter((f) => !isFee(f)) } } });
    // only as a fact of the context
    allWithheld({ ...withholdFee(shownFx as O, fee), resolution: { ...env, decisions: env.decisions.filter((d) => d.fact_ref !== fee) } });
    // as both: nothing of it, or of any figure, is drawn; the withheld figure keeps its card with the server's reason
    const both = withholdFee(shownFx as O, fee);
    const card = factsOf(both).find((v) => v.slotRef === fee)!;
    expect(card.withheldClass).toBe("access_incomplete");
    expect(card.withheldBecause).toEqual([`not shown because Corbel could not be read, and what was not read ${WITHHELD_TAIL}`]);
    draw(both);
    for (const dd of screen.getAllByTestId("current-value")) expect(dd.textContent).toBe(NO_VALUE);   // (quoted passages stay as written)
    expect(screen.getByTestId("answer-text-withheld")).toBeTruthy();
    expect(Array.from(document.querySelectorAll(".sk-linestatus li")).every((li) => li.getAttribute("data-status") !== "in_force")).toBe(true);
  });
  it("a withheld figure the envelope does not carry keeps its card when the envelope carries another withheld one", () => {
    const fee = ref(shownFx, "MONTHLY FEE"), cure = ref(shownFx, "Cure Period");
    const c = cov(withholdFee(shownFx as O, fee) as never);
    const ghost = { ...c.withheld[0], fact_ref: "fam:ghost#slot:monthly fee" };
    const r = { ...withholdFee(shownFx as O, fee), coverage: { ...c, shown_despite: c.shown_despite.filter((s) => s.fact_ref !== cure), withheld: [...c.withheld, ghost] } };
    const views = factsOf(r);
    expect(views.find((v) => v.slotRef === "fam:ghost#slot:monthly fee")!.withheldClass).toBe("access_incomplete");
    expect(views.find((v) => v.slotRef === fee)!.withheldClass).toBe("access_incomplete");
    expect(views.filter((v) => v.current)).toEqual([]);
  });
  it("a coverage record that spells a figure's ref otherwise than runtime-contracts does is not read: every figure is withheld", () => {
    const fee = ref(shownFx, "MONTHLY FEE");
    const [fam, key] = fee.split("#slot:");
    for (const variant of [`${fam}#slot:${key.toUpperCase()}`, `${fam}#slot:${key.replace(" ", "  ")}`]) {
      const c = cov(shownFx);
      const r = { ...(shownFx as O), coverage: { ...c, withheld: [{ ...c.shown_despite[0], fact_ref: variant, words: "x", because: c.shown_despite[0].unrelated.map((u) => ({ ...u, related: "x" })) }] } };
      expect(coverageOf(r)).toBeNull();
      expect(factsOf(r).every((v) => v.current === null)).toBe(true);
    }
  });
  it("an envelope that cannot be read as cut down to the kept figures counts as carrying a withheld one", () => {
    const refs = new Set(["fam:a#slot:fee"]);
    const fact = { slot: { family: "fam:a", key: "Fee" } };
    for (const env of ["x", {}, { decisions: [], context: {} }, { decisions: {}, context: { facts: [] } },
      { decisions: [{ fact_ref: 1 }], context: { facts: [] } }, { decisions: ["d"], context: { facts: [] } },
      { decisions: [], context: { facts: [{ slot: {} }] } }, { decisions: [], context: { facts: [fact] } },
      { decisions: [{ fact_ref: "fam:a#slot:FEE" }], context: { facts: [] } },
      { decisions: [{ fact_ref: "fam:b#slot:x", history: [{ fact_ref: "fam:a#slot:fee" }] }], context: { facts: [] } },
      { decisions: [], context: { facts: [], line_annotations: [{ slot: "fam:a#slot:fee" }] } },
      { decisions: [], context: { facts: [], line_annotations: "x" } }])
      expect(carriesAny(env, refs), JSON.stringify(env)).toBe(true);
    expect(carriesAny(null, refs)).toBe(false);
    expect(carriesAny({ decisions: [{ fact_ref: "fam:b#slot:x" }], context: { facts: [{ slot: { family: "fam:b", key: "x" } }], line_annotations: [] } }, refs)).toBe(false);
  });
  it("a contract-qualified name the free-text rule refuses keeps the figure's own name; a kept card takes only its own name with its contract", () => {
    const c = cov(mixedFx);
    const w = c.withheld[0], s0 = c.shown_despite[0];
    const base = w.slot.split(" (")[0];
    const r = { ...(mixedFx as O), coverage: { ...c,
      withheld: [{ ...w, slot: `${base} (SECOND AMENDED MASTER SERVICES AGREEMENT, Corbel Media Ltd and Fenwick Tools plc)` }, ...c.withheld.slice(1)],
      shown_despite: [{ ...s0, slot: "TERMINATION NOTICE (another figure's name)" }, ...c.shown_despite.slice(1)] } };
    const views = factsOf(r);
    expect(views.find((v) => v.slotRef === w.fact_ref)!.label).toBe(base);
    const kept = views.find((v) => v.slotRef === s0.fact_ref)!;
    expect(kept.label).not.toBe("TERMINATION NOTICE (another figure's name)");
    expect(kept.label).toBe(s0.slot.split(" (")[0]);                              // its own name, from its checked decision's fact
  });
  it("fact refs are compared as runtime-contracts writes them (casefold, for these letters), and a quoted line labelled with a withheld figure withholds every figure", () => {
    expect(slotKey("ΤΕΛΟΣ")).toBe("τελοσ");
    expect(slotKey("τελος")).toBe("τελοσ");
    expect(slotKey("Straße")).toBe("strasse");
    expect(slotKey("GROẞE")).toBe("grosse");                                       // capital sharp s, as casefold folds it
    expect(slotKey("ΟΔΟΣ ΚΑΙ")).toBe("οδοσ και");                                  // a sigma at the end of a word inside the key
    expect(canonRef("fam:a#slot:Late  Fee")).toBe("fam:a#slot:late fee");
    expect(carriesAny({ decisions: [], context: { facts: [] } }, new Set(["fam:a#slot:FEE"]))).toBe(false);
    expect(carriesAny({ decisions: [{ fact_ref: "fam:a#slot:fee" }], context: { facts: [] } }, new Set(["fam:a#slot:FEE"]))).toBe(true);
    const fee = ref(shownFx, "MONTHLY FEE");
    const env = (shownFx as { resolution: { decisions: O[]; context: { facts: { slot: { family: string; key: string } }[] } & O } & O }).resolution;
    const isFee = (f: { slot: { family: string; key: string } }) => `${f.slot.family}#slot:${f.slot.key.toLowerCase()}` === fee;
    const cut = { ...env, decisions: env.decisions.filter((d) => d.fact_ref !== fee), context: { ...env.context, facts: env.context.facts.filter((f) => !isFee(f)),
      line_annotations: [] } };
    const clean = { ...withholdFee(shownFx as O, fee), resolution: cut, citations: [] };
    expect(factsOf(clean).some((v) => v.current)).toBe(true);                     // control: the cut alone shows the kept figures
    const cites = [{ passage: "x", line_status: [{ line: "1.1", statuses: [{ fact_ref: fee, status: "in_force" }] }] }];
    const cited = { ...clean, citations: cites };
    allWithheld(cited);
    const card = factsOf(cited).find((v) => v.slotRef === fee)!;                // the withheld figure keeps its card and the server's words
    expect(card.withheldClass).toBe("access_incomplete");
    expect(card.withheldBecause).toEqual([`not shown because Corbel could not be read, and what was not read ${WITHHELD_TAIL}`]);
  });
  it("beside a withheld figure, a reply the server could not cut down (no envelope): no figure is shown, each says why", () => {
    const r = { ...(mixedFx as O), resolution: null };
    const views = factsOf(r);
    for (const s of cov(mixedFx).shown_despite) {
      const v = views.find((x) => x.slotRef === s.fact_ref)!;
      expect(v.current).toBeNull();
      expect(v.withheldClass).toBe("d6_no_decision");
    }
    for (const w of cov(mixedFx).withheld) expect(views.find((x) => x.slotRef === w.fact_ref)!.withheldClass).toBe("access_incomplete");
  });
  it("a figure withheld beside an envelope that still carries it: the reply contradicts itself, so every figure is withheld", () => {
    const fee = ref(shownFx, "MONTHLY FEE");
    const c = cov(shownFx);
    const words = `not shown because Corbel could not be read, and what was not read ${WITHHELD_TAIL}`;
    const r = { ...(shownFx as O), coverage: { ...c, shown_despite: c.shown_despite.filter((s) => s.fact_ref !== fee),
      withheld: [{ fact_ref: fee, slot: "MONTHLY FEE", words, because: [{ kind: "folder", folder: "Corbel", part: "", related: "nothing shows it cannot hold a document of this contract" }] }] } };
    const views = factsOf(r);
    expect(views.length).toBeGreaterThan(1);
    for (const v of views) { expect(v.current).toBeNull(); expect(v.candidates).toEqual([]); expect(v.superseded).toEqual([]); }
    draw(r);
    for (const dd of screen.getAllByTestId("current-value")) expect(dd.textContent).toBe(NO_VALUE);
    expect(screen.queryAllByRole("button", { name: /Review to confirm or reject/ })).toEqual([]);
    expect(Array.from(document.querySelectorAll(".sk-linestatus li")).every((li) => li.getAttribute("data-status") !== "in_force")).toBe(true);
  });
  it("a figure the coverage does not name is withheld (when something was not read, relevance not known means withheld)", () => {
    const cure = ref(shownFx, "Cure Period");
    const c = cov(shownFx);
    const r = { ...(shownFx as O), coverage: { ...c, shown_despite: c.shown_despite.filter((s) => s.fact_ref !== cure) } };
    const views = factsOf(r);
    expect(views.find((v) => v.slotRef === cure)!.current).toBeNull();
    expect(views.filter((v) => v.current).map((v) => v.current!.value).sort()).toEqual(["90 days", "USD 120400", "USD 16400", "deleted"].sort());
    draw(r);
    expect(cardOf(cure)!.querySelector("[data-testid=current-value]")!.textContent).toBe(NO_VALUE);
    expect(coverageLines().some((l) => l.startsWith("Cure Period"))).toBe(false);
  });
  it("a withheld figure's card says where what to do is listed", () => {
    const c = cov(mixedFx);
    const v = factsOf(mixedFx).find((x) => x.slotRef === c.withheld[0].fact_ref)!;
    expect(v.withheldClass).toBe("access_incomplete");
    expect(nextStep(v, { canReview: true })?.text).toMatch(/what the app could not read, and what to do about it, is listed with this answer/);
  });
  it("a folder whose reading did not complete is named as such; a folder not searched is still named when the server withholds for another reason", () => {
    const c = cov(mixedFx);
    const inc = { kind: "incomplete", folder: "Archive", part: "", why: "incomplete", why_words: "its reading did not complete" };
    const r = { ...(mixedFx as O), coverage: { ...c, not_read: [...c.not_read, inc] } };
    draw(r);
    expect(coverageLines()).toContain("Archive was not read completely; nothing from it is quoted.");
    expect(body()).not.toMatch(/Archive: its reading did not complete|a file in it was not read/);
    cleanup();
    const locked = { kind: "file", folder: "Mixed", part: "private/", why: "unreadable", why_words: "it could not be opened", message: "" };
    const t = { ...(mixedFx as O), coverage: { ...c, not_read: [...c.not_read, locked] },
      contract_facts_withheld: { reason: "timeout", words: "reading the facts of your documents took too long", recovery: "Ask again." } };
    draw(t);
    expect(coverageLines()).toContain("Not searched: Corbel Media, because the app cannot read it now.");
    expect(coverageLines().some((l) => l.includes(ACCESS_FIX))).toBe(true);
    expect(screen.getByTestId("answer-unread").textContent).toContain("Not read in Mixed: private/ (it could not be opened).");
  });
  it("a coverage record this screen cannot read withholds every figure, and says so", () => {
    for (const bad of ["nope", { complete: false, not_read: "x", withheld: [], shown_despite: [] }, { ...cov(shownFx), not_read: [] },
      { ...cov(shownFx), shown_despite: [{ fact_ref: "f", slot: "S", unrelated: [{ kind: "folder", folder: "Elsewhere", part: "", unrelated: "x" }] }] }]) {
      const r = { ...(shownFx as O), coverage: bad };
      expect(coverageOf(r)).toBeNull();
      expect(factsOf(r).every((v) => v.current === null)).toBe(true);
      draw(r);
      expect(screen.getByTestId("answer-coverage").textContent).toMatch(/no contract figure is given/);
      cleanup();
    }
  });
  it("a sentence that states a figure outside the names it carries is not drawn: the same sentence is made from the parts", () => {
    const c = cov(mixedFx);
    const w = c.withheld[0];
    const r = { ...(mixedFx as O), coverage: { ...c, withheld: [{ ...w, words: "not shown because the fee was USD 9000" }, ...c.withheld.slice(1)] } };
    const v = factsOf(r).find((x) => x.slotRef === w.fact_ref)!;
    expect(v.withheldBecause).toEqual([`not shown because Corbel Media could not be read, and what was not read ${WITHHELD_TAIL}`]);
    draw(r);
    expect(body()).not.toContain("9000");
  });
  it("a folder named with a number is a name: its reason is still drawn", () => {
    const c = cov(allFx);
    const rename = (x: O) => ({ ...x, folder: "Contracts 2023" });
    const words = `not shown because Contracts 2023 could not be read, and what was not read ${WITHHELD_TAIL}`;
    const r = { ...(allFx as O), coverage: { ...c, not_read: c.not_read.map(rename), withheld: c.withheld.map((w) => ({ ...w, words, because: w.because.map(rename) })) } };
    for (const v of factsOf(r)) expect(v.withheldBecause).toEqual([words]);
  });
  it("an answer withheld as a whole whose coverage names no figure keeps the server's reason and what to do", () => {
    const c = cov(allFx);
    const r = { ...(allFx as O), coverage: { ...c, withheld: [], shown_despite: [] },
      contract_facts_withheld: { reason: "timeout", words: "reading the facts of your documents took too long", recovery: "Ask again." } };
    const views = factsOf(r);
    expect(views).toHaveLength(1);
    expect(views[0].withheldClass).toBe("timeout");
    expect(nextStep(views[0], { canReview: false })?.text).toBe("Ask again.");
  });
  it("an answer with no coverage record is drawn as before", () => {
    const r = answer([BY_STATUS.in_force]);
    expect(coverageOf(r)).toBeUndefined();
    draw(r);
    expect(screen.queryByTestId("answer-coverage")).toBeNull();
  });
});

describe("a figure withheld after the answer was given", () => {
  it("its review says the server's reason (409 not_indexed) and offers no decision", async () => {
    const said = `The figure cannot be checked now: it is not shown because QA-Denied could not be read, and what was not read ${WITHHELD_TAIL}.`;
    const api = { card: vi.fn(async () => { throw new FactConfirmationError(409, "not_indexed", said); }), decide: vi.fn(), records: vi.fn(async () => []) } as unknown as FactConfirmationApi;
    draw(answer([BY_STATUS.unresolved]), api);
    fireEvent.click(await screen.findByRole("button", { name: /Review to confirm or reject/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(said);
    expect(screen.queryByRole("button", { name: /Confirm this proposal|Reject this proposal/ })).toBeNull();
  });
});
