import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerFacts } from "./ContractFacts";
import { factsOf, nextStep } from "../data/contractFacts";
import { freeTextProblem } from "../data/freeText";
import { BY_STATUS, CONFIRMED, answer } from "../test/factFixtures";

// Release (owner directive 2026-12-08): a figure that is withheld says, in plain words, whether this kind of document or change is not
// supported yet or something needs checking, and points to the evidence and, where one applies, the confirmation. The withholding and the
// verdict gate are unchanged: these words never carry a value.
afterEach(cleanup);
type Pair = [unknown, unknown];
const step = () => screen.queryByTestId("fact-next");

describe("what to do about a figure with no current value", () => {
  it("a figure with a value, or one replaced or not stated, has no such line", () => {
    for (const p of [BY_STATUS.in_force, BY_STATUS.deleted, CONFIRMED, BY_STATUS.superseded, BY_STATUS.not_stated] as Pair[]) {
      render(<AnswerFacts reply={answer([p])} />);
      expect(step()).toBeNull();
      cleanup();
    }
  });
  it("a model's proposal with Review offered: needs checking, and points to Review", async () => {
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(async () => []) };
    render(<AnswerFacts reply={answer([BY_STATUS.unresolved as Pair])} api={api as never} />);
    await screen.findByRole("button", { name: /Review to confirm or reject/ });
    expect(step()!.dataset.kind).toBe("check");
    expect(step()!.textContent).toMatch(/Review to confirm or reject/);
  });
  it("the same proposal where this person cannot review: says who can decide", () => {
    render(<AnswerFacts reply={answer([BY_STATUS.unresolved as Pair])} />);
    expect(step()!.textContent).toMatch(/^Needs checking: a model's proposal waits for a person to confirm it; someone who may confirm figures/);
  });
  it("conflicting or conditional changes: needs checking, with the evidence", () => {
    render(<AnswerFacts reply={answer([BY_STATUS.conflicted as Pair])} />);
    expect(step()!.textContent).toMatch(/^Needs checking: your documents change this figure differently.*The evidence is listed with this figure/);
    cleanup();
    render(<AnswerFacts reply={answer([BY_STATUS.conditional as Pair])} />);
    expect(step()!.textContent).toMatch(/^Needs checking: the figure depends on a condition/);
  });
  it("an answer in a version this app cannot read, or an older form: not supported yet", () => {
    render(<AnswerFacts reply={answer([BY_STATUS.in_force as Pair], {}, { contract_version: "aos.resolution-contract/2" })} />);
    expect(step()!.dataset.kind).toBe("unsupported");
    expect(step()!.textContent).toMatch(/^Not supported yet: the app does not give a figure for this kind of document or change\./);
    cleanup();
    const r = answer([BY_STATUS.in_force as Pair]) as Record<string, unknown>;
    render(<AnswerFacts reply={{ ...r, resolved_context: null }} />);
    expect(step()!.dataset.kind).toBe("unsupported");
  });
  it("no verdict, or a decision that does not check out: needs checking; still no value", () => {
    render(<AnswerFacts reply={answer([BY_STATUS.in_force as Pair], {}, {}, { verdict: false })} />);
    expect(step()!.textContent).toMatch(/^Needs checking: the app could not confirm this figure/);
    expect(screen.getByTestId("current-value").textContent).toBe("No current value is given");
  });
  it("records not read yet: no line until they are; records that failed: says so", async () => {
    let fail: (e: Error) => void = () => {};
    const api = { card: vi.fn(), decide: vi.fn(), records: vi.fn(() => new Promise<never>((_r, rej) => { fail = rej; })) };
    render(<AnswerFacts reply={answer([BY_STATUS.unresolved as Pair])} api={api as never} />);
    expect(step()).toBeNull();
    await act(async () => { fail(new Error("offline")); });
    expect(step()!.textContent).toMatch(/what was confirmed earlier could not be read/);
  });
  it("every line is words only: it states no figure, for every status", () => {
    for (const p of Object.values(BY_STATUS) as Pair[]) for (const v of factsOf(answer([p]))) for (const canReview of [true, false]) {
      const s = nextStep(v, { canReview });
      if (s) expect(freeTextProblem(s.text.replace(/"Review to confirm or reject"/, ""))).toBe("");
    }
  });
});
