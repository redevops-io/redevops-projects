// @ts-ignore  (no Node typings in this project; Vitest runs in Node)
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { Stacked } from "./charts";

// A tone from outside data that the app does not know gets no inline background, so the stylesheet's fallback applies: readable text
// on its own fill, with an outline that marks the shape. The real stylesheet is loaded, and the computed style of the rendered segment
// is checked, so restoring the old rule (token text on no fill, no outline) fails here.
const style = document.createElement("style");
beforeAll(() => { style.textContent = readFileSync("src/styles.css", "utf8"); document.head.appendChild(style); });
afterAll(() => style.remove());
afterEach(cleanup);

it("a segment of an unknown tone is drawn with the fallback fill, text and outline", () => {
  const series = [{ id: "a", label: "Known", tone: "ok", values: [3] }, { id: "b", label: "Odd", tone: "purple", values: [2] }] as never;
  const { container } = render(<Stacked x={["Q1"]} series={series} />);
  const [known, odd] = Array.from(container.querySelectorAll<HTMLElement>(".seg"));
  expect(odd.style.background).toBe("");                          // no inline fill: the stylesheet decides
  const cs = getComputedStyle(odd);
  expect(cs.color).toBe("var(--ink)");
  expect(cs.getPropertyValue("background")).toBe("var(--panel-2)");
  expect(cs.getPropertyValue("outline")).toBe("1px solid var(--muted)");
  expect(getComputedStyle(known).color).toBe("var(--on-ok)");     // a known tone keeps its own text, fill and no outline
  expect(getComputedStyle(known).getPropertyValue("outline")).toBe("none");
  expect(known.style.background).not.toBe("");
});
