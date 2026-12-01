import axe from "axe-core";
import { expect } from "vitest";

/** WCAG 2.x A/AA checks on a rendered subtree. Colour contrast needs real layout and real colours: it is checked in the browser run (e2e/pending-decisions.mjs). */
export async function expectNoViolations(root: Element) {
  const result = await axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] },
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  const found = result.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")})`);
  expect(found).toEqual([]);
}
