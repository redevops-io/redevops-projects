/// <reference types="vite/client" />
import css from "../styles.css?raw";
import { cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { Stacked } from "./charts";

// A tone from outside data that the app does not know gets no inline background, so the stylesheet's fallback applies: readable text
// on its own fill, with an outline that marks the shape. The real stylesheet is loaded, and the computed style of the rendered segment
// is checked, so restoring the old rule (token text on no fill, no outline) fails here.
const style = document.createElement("style");
beforeAll(() => { style.textContent = css; document.head.appendChild(style); });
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

it("a focused segment button keeps the accent focus ring, whatever its tone (WCAG 2.4.7)", () => {
  expect(css.length).toBeGreaterThan(10000);
  const series = [{ id: "a", label: "Known", tone: "ok", values: [3], drills: ["k1"] }, { id: "b", label: "Odd", tone: "purple", values: [2], drills: ["k2"] },
    { id: "c", label: "Muted", tone: "mut", values: [1], drills: ["k3"] }] as never;
  const { container } = render(<Stacked x={["Q1"]} series={series} onDrill={() => {}} />);
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>("button.seg"));
  expect(buttons).toHaveLength(3);
  for (const b of buttons) {
    b.focus();
    expect(document.activeElement).toBe(b);
    expect(b.matches(":focus-visible") || b.matches(":focus")).toBe(true);
    // the last rule that sets an outline on this button when focused (jsdom does not cascade :focus-visible itself)
    const applies = (sel: string) => sel.split(",").some((one) => { const plainSel = one.trim().replace(/:focus-visible/g, ""); try { return !!plainSel && b.matches(plainSel); } catch { return false; } });
    const ringRule = Array.from(style.sheet!.cssRules).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText.includes(":focus-visible")
      && applies(r.selectorText) && !!r.style.getPropertyValue("outline")).pop();
    expect(ringRule?.style.getPropertyValue("outline")).toBe("2px solid var(--accent)");
  }
});

it("a muted segment is outlined, so its shape is visible", () => {
  const { container } = render(<Stacked x={["Q1"]} series={[{ id: "c", label: "Muted", tone: "mut", values: [1] }] as never} />);
  expect(getComputedStyle(container.querySelector(".seg")!).getPropertyValue("outline")).toBe("1px solid var(--muted)");
});
