import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocumentAnswer } from "./ContractFacts";
import { factsOf, nextStep, serverWithheldOf, unreadFilesOf } from "../data/contractFacts";
import notProcessed from "../test/reply_shapes/sidekick_reply_withheld_not_processed.json";
import timeout from "../test/reply_shapes/sidekick_reply_withheld_timeout.json";
import replyFx from "../test/reply_shapes/sidekick_reply.json";

// The replies agentic-os really returns when it withholds every figure before checking any (tests/test_reply_golden_fixtures.py): no
// envelope at all (resolution is null). v0.5.9 checked the envelope first and drew "its record is malformed" for them. The screen now says
// the server's reason and what to do, in the server's own words (contract_facts_withheld.words and .recovery).
afterEach(cleanup);
type O = Record<string, unknown>;
const held = (r: unknown) => (r as { contract_facts_withheld: { reason: string; words: string; recovery: string } }).contract_facts_withheld;

describe("an answer withheld before any figure is checked says the server's reason and what to do", () => {
  for (const [name, reply] of [["a changed document (not_processed)", notProcessed], ["a reading that took too long (timeout)", timeout]] as const) {
    it(`${name}: the card and the answer give the reason and the recovery, never "malformed"`, () => {
      const w = held(reply);
      expect((reply as O).resolution).toBeNull();
      const views = factsOf(reply);
      expect(views.length).toBeGreaterThan(0);
      for (const v of views) {
        expect(v.current).toBeNull();
        expect(v.withheldClass).toBe(w.reason);
        expect(v.withheldBecause).toEqual([w.words]);
        expect(nextStep(v, { canReview: false })?.text).toBe(w.recovery);
      }
      render(<DocumentAnswer reply={reply} citations={[]} text={(reply as O).text as string} />);
      const note = screen.getByTestId("answer-withheld-reason");
      expect(note.dataset.reason).toBe(w.reason);
      expect(note.textContent).toContain(w.words);
      expect(note.textContent).toContain(w.recovery);
      const body = document.body.textContent ?? "";
      expect(body).toContain(`Withheld: ${w.words}`.slice(0, 20));
      expect(body).not.toContain("its record is malformed");
      expect(body).not.toContain("The written answer is not shown");
      for (const dd of screen.queryAllByTestId("current-value")) expect(dd.textContent).toBe("No current value is given");
    });
  }

  it("the recovery for a changed document says it is read again by itself; for a timeout, to ask again", () => {
    expect(held(notProcessed).recovery).toMatch(/reads the changed document again by itself/);
    expect(held(timeout).recovery).toBe("Ask again.");
  });

  it("words or a recovery that state a number are not drawn: the reason's known words stand in, and no recovery is invented", () => {
    const r = { ...(timeout as O), contract_facts_withheld: { ...held(timeout), words: "it took 30 seconds", recovery: "Ask again in 5 minutes." } };
    const w = serverWithheldOf(r)!;
    expect(w.words).toBe("reading the facts of your documents took too long");
    expect(w.recovery).toBe("");
    expect(document.body.textContent ?? "").not.toMatch(/\d/);
  });

  it("only the server's own reasons count: an unknown reason, or none, is not one of them, and a malformed record still says malformed", () => {
    expect(serverWithheldOf({ ...(timeout as O), contract_facts_withheld: { reason: "whatever" }, verdict: { withheld_all: "whatever", facts: {} },
      contract_facts: { unavailable: "" } })).toBeNull();
    expect(serverWithheldOf(replyFx)).toBeNull();
    const broken = { ...(replyFx as O), resolution: "not an envelope" };
    const views = factsOf(broken);
    expect(views.every((v) => v.withheldClass === "malformed" && v.current === null)).toBe(true);
    render(<DocumentAnswer reply={broken} citations={[]} />);
    expect(document.body.textContent).toContain("its record is malformed");
  });

  it("the verdict or contract_facts.unavailable alone name the reason when the withheld member is missing", () => {
    const r = { ...(timeout as O) } as O;
    delete r.contract_facts_withheld;
    const w = serverWithheldOf(r)!;
    expect(w.reason).toBe("timeout");
    expect(w.words).toBe("reading the facts of your documents took too long");
    expect(factsOf(r).every((v) => v.withheldClass === "timeout" && v.current === null)).toBe(true);
  });
});

describe("the unread-files box: singular or plural, as listed (backlog item 20)", () => {
  const entry = (folder: string, file: string) => ({ folder, file, why: "no_text_layer", why_words: "it is scanned (no text layer)" });
  const notIndexed = (unread: O[], extra: O = {}): O => ({ ...(replyFx as O), citations: [], resolution: null, verdict: { withheld_all: "not_indexed", facts: {} },
    contract_facts_withheld: { reason: "not_indexed", before_any_model_call: true, words: "a registered folder has not been read completely", unread, ...extra } });
  const box = () => screen.getByTestId("answer-unread").textContent ?? "";

  it("one folder, one file", () => {
    render(<DocumentAnswer reply={notIndexed([entry("contracts", "Scan.pdf")])} citations={[]} />);
    expect(box()).toContain("Nothing from this folder is quoted: a file in it was not read.");
    expect(box()).toContain("Fix the file or remove it from the folder, then ask again.");
  });
  it("one folder, two files", () => {
    render(<DocumentAnswer reply={notIndexed([entry("contracts", "Scan.pdf"), entry("contracts", "Big.pdf")])} citations={[]} />);
    expect(box()).toContain("Nothing from this folder is quoted: files in it were not read.");
    expect(box()).toContain("Fix those files or remove them from the folder, then ask again.");
  });
  it("two folders", () => {
    render(<DocumentAnswer reply={notIndexed([entry("contracts", "Scan.pdf"), entry("leases", "Old.pdf")])} citations={[]} />);
    expect(box()).toContain("Nothing from these folders is quoted: files in them were not read.");
    expect(box()).toContain("Fix those files or remove them from their folders, then ask again.");
    expect(box()).not.toContain("this folder");
  });
  it("the server's own recovery sentence is used when it sends one", () => {
    const rec = "A file that was not read could change a figure (it could be an amendment), so nothing from those folders is quoted until those files are fixed or removed from their folders; then ask again.";
    render(<DocumentAnswer reply={notIndexed([entry("contracts", "Scan.pdf"), entry("leases", "Old.pdf")], { recovery: rec })} citations={[]} />);
    expect(box()).toContain(rec);
  });
  it("passages quoted from folders read in full (contract_facts_partial): the files are listed and no figure is given", () => {
    const partial: O = { ...(replyFx as O), verdict: { withheld_all: "not_indexed", facts: {} },
      contract_facts_partial: { reason: "not_indexed", unread: [entry("leases", "Old.pdf")], quoted: ["contracts"], recovery: "" } };
    expect(unreadFilesOf(partial)).toHaveLength(1);
    render(<DocumentAnswer reply={partial} citations={[]} />);
    expect(box()).toContain("Not read in leases: Old.pdf");
    expect(screen.getByTestId("answer-withheld-reason").textContent).toContain("No contract figure is given, because a registered folder has not been read completely.");
    expect(factsOf(partial).every((v) => v.current === null)).toBe(true);
  });
});
