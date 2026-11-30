import axe from "axe-core";

// The accessibility check every integration screen runs in each state (axe-core, the rules the repository's acceptance runs use). Colour contrast needs real
// rendering, which jsdom does not have; the browser run checks it.
export async function violations(root: Element = document.body): Promise<string[]> {
  const r = await axe.run(root, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } }, resultTypes: ["violations"] });
  return r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")})`);
}
