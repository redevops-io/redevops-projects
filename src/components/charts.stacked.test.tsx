import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Stacked } from "./charts";

// A tone from outside data that the app does not know gets no inline background, so the stylesheet's fallback (readable text on
// --panel-2) applies instead of a token colour on nothing (styles.contrast.test.ts checks that pair's contrast).
afterEach(cleanup);
it("a segment of an unknown tone carries no inline background or colour of its own", () => {
  const series = [{ id: "a", label: "Known", tone: "ok", values: [3] }, { id: "b", label: "Odd", tone: "purple", values: [2] }] as never;
  const { container } = render(<Stacked x={["Q1"]} series={series} />);
  const [known, odd] = Array.from(container.querySelectorAll<HTMLElement>(".seg"));
  expect(known.style.background).not.toBe("");
  expect(odd.style.background).toBe("");
  expect(odd.style.color).toBe("");
  expect(odd.className).toBe("seg purple");
});
