import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { drawAnswer } from "./answerHelpers";
import { loadCases, type PackCase } from "./conformance/pack";
import fixtures from "./conformance/fixtures.json";
import generated from "./conformance/generated.json";
import manifest from "./conformance/MANIFEST.json";
import fixturesText from "./conformance/fixtures.json?raw";
import generatedText from "./conformance/generated.json?raw";
import checkText from "./conformance/check.py?raw";

// The shared fact-resolution conformance pack, rendered as full answers with the reference validator's verdict attached (as agentic-os
// attaches present()'s verdict to a reply): a figure shows a current value for exactly the facts the pack marks presentable, with exactly
// the pack's display text, and nothing current anywhere else. Without a verdict nothing is shown. (src/test/conformance.test.tsx also
// runs every case against its own independent oracle.)
afterEach(cleanup);

const FIX = loadCases(fixtures);
const GEN = loadCases(generated);

function shown(c: PackCase): Map<string, string> {
  const r = drawAnswer(c.reply);
  const got = new Map<string, string>();
  for (const s of Array.from(r.container.querySelectorAll<HTMLElement>("[data-testid=fact]"))) {
    const b = s.querySelector("[data-testid=current-value] b");
    if (b) got.set(s.dataset.factRef ?? "", b.textContent ?? "");
  }
  r.unmount();
  return got;
}

function want(c: PackCase): Map<string, string> {
  return new Map(Object.entries(c.expect.facts).filter(([, f]) => f.presentable).map(([ref, f]) => [ref, f.value ?? ""]));
}

describe("the vendored pack", () => {
  it("matches its manifest", async () => {
    const text: Record<string, string> = { "fixtures.json": fixturesText, "generated.json": generatedText, "check.py": checkText };
    for (const [name, sha] of Object.entries((manifest as { files: Record<string, string> }).files)) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text[name]));
      const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      expect([name, hex]).toEqual([name, sha]);
    }
  });
  it("loads every case and patches it into a full answer", () => {
    expect(FIX.length).toBeGreaterThan(100);
    expect(GEN.length).toBe((generated as { count: number }).count);
    for (const c of FIX) expect((c.reply.resolution as Record<string, unknown>) !== undefined).toBe(true);
  });
});

describe("positive floor: the valid figures are shown, exactly", () => {
  const rows = FIX.filter((c) => c.category === "positive").map((c) => [c.name, c] as const);
  it.each(rows)("%s", (_n, c) => {
    expect([...shown(c).entries()].sort()).toEqual([...want(c).entries()].sort());
  });
});

describe("without the server's verdict nothing is shown", () => {
  const rows = FIX.filter((c) => c.category === "positive").map((c) => [c.name, c] as const);
  it.each(rows)("%s", (_n, c) => {
    const { verdict: _v, ...reply } = c.reply;
    expect(shown({ ...c, reply }).size).toBe(0);
  });
});

describe("the reference verdict agrees with the rule", () => {
  it("on every curated case", () => {
    for (const c of FIX) {
      const v = c.verdict as { withheld_all: string | null; facts: Record<string, { presentable: boolean }> } | null;
      expect(v).not.toBeNull();
      for (const [ref, e] of Object.entries(c.expect.facts)) expect([c.name, ref, v!.withheld_all === null && v!.facts[ref]?.presentable === true]).toEqual([c.name, ref, e.presentable]);
    }
  });
});

describe("no figure the pack withholds is shown", () => {
  const rows = FIX.filter((c) => c.category !== "positive").map((c) => [c.name, c] as const);
  it.each(rows)("%s", (_n, c) => {
    const allowed = want(c);
    for (const [ref, v] of shown(c)) expect([ref, v]).toEqual([ref, allowed.get(ref)]);
  });
});
