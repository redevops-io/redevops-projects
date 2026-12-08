import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { factsOf } from "../data/contractFacts";
import { matchLifecycle, parseDate, statedEffect } from "../data/lifecycle";
import { rawStatesValue, signWord, statedSign } from "../data/freeText";
import { REF, answer, decideFor, ev, fact } from "../test/factFixtures";

// What runtime-contracts #55 (9edda41) reads from a fact's sentences, mirrored as defence in depth: a relative delta's raw states its sign,
// which agrees with its text; a date a sentence states for itself binds the item; lifecycle steps are read by whole-sentence templates.
// Each rule withholds the figure when broken; the server's verdict (presentable here) is never enough on its own.
afterEach(cleanup);
type O = Record<string, unknown>;
const slot = { family: "fam:0123456789abcdef", key: "support period", label: "Support Period" };
const dur = (amount: string, raw: string) => ({ kind: "duration", amount, unit: "month", raw });
const CHG = REF("A1_Variation.txt", "9#c1");
function supportPeriod(o: { raw?: string; amount?: string; text?: string; eff?: string; signed?: string; chain?: O[]; extra?: O[] } = {}) {
  const f = fact("in_force", {
    value: dur("36", "36 months"),
    basis: [{ kind: "relative_change" }],
    evidence: [
      ev("B0_MSA.txt", "6.1#a1", { role: "superseded", status: "superseded", value: dur("24", "24 months"), superseded_by: CHG, text: { start: 1, end: 20, text: "Support lasts 24 months." } }),
      ev("A1_Variation.txt", "9#c1", { role: "controlling", status: "in_force", kind: "change", value: dur(o.amount ?? "12", o.raw ?? "plus 12 months"),
        text: { start: 1, end: 60, text: o.text ?? "The support period is extended by 12 months." }, ...(o.eff ? { effective_from: o.eff } : {}), ...(o.signed ? { signed: o.signed } : {}) }),
      ...(o.extra ?? []),
    ],
    chain: o.chain ?? [{ change: CHG, op: "relative", condition_state: "n/a", verification: "verified_rule", ...(o.eff ? { effective_from: o.eff } : {}) }],
  }, slot);
  return factsOf(answer([[f, decideFor(f)]]))[0];
}

describe("relative changes: the raw form states its sign, and it agrees with the text", () => {
  it("signed in words and agreeing: the figure is shown", () => {
    expect(supportPeriod().current?.value).toBe("36 months");
  });
  it("an unsigned raw on a relative step: withheld", () => {
    expect(supportPeriod({ raw: "12 months" }).current).toBeNull();
  });
  it("a sign that disagrees with the text's direction: withheld", () => {
    expect(supportPeriod({ text: "The support period is shortened by 12 months." }).current).toBeNull();
    expect(supportPeriod({ raw: "minus 12 months", amount: "-12" }).current).toBeNull();
  });
  it("both directions, an option, or the figure twice: withheld", () => {
    expect(supportPeriod({ text: "The support period is extended by 12 months, a reduction of the fee." }).current).toBeNull();
    expect(supportPeriod({ text: "The support period is extended by 12 months or 6 months, at the Customer's option." }).current).toBeNull();
    expect(supportPeriod({ text: "Extended by 12 months; 12 months is the extension." }).current).toBeNull();
  });
  it("a minus sign or an adjustment suffix states the sign too", () => {
    expect(statedSign("-12 months")).toEqual({ stated: true, sign: -1 });
    expect(statedSign("10% adjustment (decreased)")).toEqual({ stated: true, sign: -1 });
    expect(signWord("10% adjustment (increased)")).toBe("adjustment (increased)");
    expect(rawStatesValue(dur("-12", "minus 12 months"))).toBe(true);
    expect(rawStatesValue(dur("12", "minus 12 months"))).toBe(false);
    expect(rawStatesValue(dur("-12", "12 months"))).toBe(false);
  });
  it("sign words on a fact's own value, or on an item a set step applies: withheld", () => {
    const f = supportPeriod({ chain: [{ change: CHG, op: "set", condition_state: "n/a", verification: "verified_rule" }] });
    expect(f.current).toBeNull();
  });
});

describe("a date a sentence states for itself binds the item's effective date", () => {
  it("stated and equal: shown; stated and different, or two dates: withheld", () => {
    expect(supportPeriod({ text: "With effect from 1 February 2023 the support period is extended by 12 months.", eff: "2023-02-01" }).current?.value).toBe("36 months");
    expect(supportPeriod({ text: "With effect from 1 March 2023 the support period is extended by 12 months.", eff: "2023-02-01" }).current).toBeNull();
    expect(supportPeriod({ text: "As of 1 March 2023 and with effect from 1 April 2023 it is extended by 12 months.", eff: "2023-03-01" }).current).toBeNull();
  });
  it("with immediate effect: the effective date is the signing date", () => {
    expect(supportPeriod({ text: "With immediate effect the support period is extended by 12 months.", eff: "2023-02-01", signed: "2023-02-01" }).current?.value).toBe("36 months");
    expect(supportPeriod({ text: "With immediate effect the support period is extended by 12 months.", eff: "2023-03-01", signed: "2023-02-01" }).current).toBeNull();
  });
  it("reads dates as #55 does", () => {
    expect(parseDate("1st June 2023")).toBe("2023-06-01");
    expect(parseDate("June 1, 2023")).toBe("2023-06-01");
    expect(parseDate("31 June 2023")).toBe("");
    expect(statedEffect("as from 2023-06-01")).toBe("2023-06-01");
    expect(statedEffect("forthwith")).toBe("immediate");
    expect(statedEffect("as of 31 June 2023")).toBe("conflict");
  });
});

describe("lifecycle steps are read only from a whole-sentence template", () => {
  it("templates match in full, and nothing else does", () => {
    expect(matchLifecycle("The First Variation is hereby revoked with effect from 1 March 2024.")).toEqual({ template: "revocation", effective: "2024-03-01" });
    expect(matchLifecycle("3.2 This Amendment expires on 31 December 2024.")).toEqual({ template: "expiry", effective: "2024-12-31" });
    expect(matchLifecycle("Paragraph 4 of the First Variation is withdrawn with effect from 1 May 2024.")).toEqual({ template: "void", effective: "2024-05-01" });
    expect(matchLifecycle("The revocation of the First Variation is hereby withdrawn.")?.template).toBe("void_revocation");
    expect(matchLifecycle("The First Variation is not revoked with effect from 1 March 2024.")).toBeNull();
    expect(matchLifecycle("[DRAFT] The First Variation is hereby revoked with effect from 1 March 2024.")).toBeNull();
    expect(matchLifecycle("The First Vаriation is hereby revoked with effect from 1 March 2024.")).toBeNull();   // a Cyrillic "а"
  });
  const REV = REF("A2_Revocation.txt", "1#c1");
  const revoked = (text: string, eff = "2024-03-01") => supportPeriod({
    extra: [ev("A2_Revocation.txt", "1#c1", { role: "context", status: "not_stated", kind: "change", effective_from: eff, text: { start: 1, end: 80, text } })],
    chain: [{ change: CHG, op: "relative", condition_state: "n/a", verification: "verified_rule" }, { change: REV, op: "revoke", condition_state: "n/a", verification: "verified_rule", effective_from: eff, target: "x" }] });
  it("control: the same fact with a revocation sentence that matches its template, dated as its step, passes these checks", () => {
    // (what a revocation does to the value is the server's to compute; this screen only refuses wording it cannot read)
    expect(revoked("The First Variation is hereby revoked with effect from 1 March 2024.").current?.value).toBe("36 months");
  });
  it("a revocation whose sentence matches no template, or states another date: withheld", () => {
    expect(revoked("The Variation shall no longer apply.").current).toBeNull();
    expect(revoked("The First Variation is hereby revoked with effect from 1 April 2024.").current).toBeNull();
  });
  it("an undated revocation: withheld", () => {
    const f = supportPeriod({ extra: [ev("A2_Revocation.txt", "1#c1", { role: "context", status: "not_stated", kind: "change", text: { start: 1, end: 80, text: "The First Variation is hereby revoked." } })],
      chain: [{ change: CHG, op: "relative", condition_state: "n/a", verification: "verified_rule" }, { change: REV, op: "revoke", condition_state: "n/a", verification: "verified_rule" }] });
    expect(f.current).toBeNull();
  });
});
