import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocumentAnswer } from "./ContractFacts";
import { CLASS_WORDS, factsOf, unreadFilesOf } from "../data/contractFacts";
import replyFx from "../test/reply_shapes/sidekick_reply.json";

// agentic-os withholds the whole answer before any figure is checked (knowledge/facts.py FactsUnavailable); the screen says the same reason,
// never "its record is malformed", and names the files that were not read (reply.contract_facts_withheld.unread).
afterEach(cleanup);
type O = Record<string, unknown>;
const unread = [{ folder: "contracts (this session only)", file: "Z9_Scan.pdf", why: "no_text_layer", why_words: "it is scanned (no text layer)" }];
const withheldAll = (reason: string, extra: O = {}): O => ({ ...(replyFx as O), citations: [], verdict: { withheld_all: reason, facts: {} },
  contract_facts_withheld: { reason, before_any_model_call: true, ...extra } });

describe("a whole answer withheld before any check says why", () => {
  for (const [reason, words] of Object.entries({ not_indexed: "a registered folder has not been read completely", not_processed: "being read again",
    timeout: "took too long", snapshot_changed: "changed twice", error: "could not be resolved", not_installed: "not installed" })) {
    it(`${reason}: the figures are withheld with the server's reason, not "malformed"`, () => {
      const views = factsOf(withheldAll(reason));
      expect(views.length).toBeGreaterThan(0);
      for (const v of views) { expect(v.current).toBeNull(); expect(JSON.stringify(v)).toContain(reason); }
      expect(CLASS_WORDS[reason]).toContain(words);
    });
  }
  it("not_indexed: the screen names the folder, the file, why it was not read, and how to recover", () => {
    render(<DocumentAnswer reply={withheldAll("not_indexed", { unread })} citations={[]} />);
    const note = screen.getByTestId("answer-unread").textContent ?? "";
    expect(note).toContain("Not read in contracts (this session only): Z9_Scan.pdf (it is scanned (no text layer)).");
    expect(note).toContain("Fix the file or remove it from the folder");
    expect(document.body.textContent).toContain("a registered folder has not been read completely");
    expect(document.body.textContent).not.toContain("its record is malformed");
  });
  it("no unread list unless the reason is not_indexed, and malformed entries are dropped", () => {
    expect(unreadFilesOf(withheldAll("timeout", { unread }))).toEqual([]);
    expect(unreadFilesOf(withheldAll("not_indexed", { unread: [{ folder: "x" }, "junk", ...unread] }))).toEqual(
      [{ folder: "contracts (this session only)", file: "Z9_Scan.pdf", why: "no_text_layer", words: "it is scanned (no text layer)" }]);
    render(<DocumentAnswer reply={withheldAll("timeout")} citations={[]} />);
    expect(screen.queryByTestId("answer-unread")).toBeNull();
  });
});
