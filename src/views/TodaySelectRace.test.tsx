import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Today } from "./Today";
import { MockDataClient } from "../data/client";

afterEach(cleanup);

// Clicks a row the moment it is put on screen: after the feed's render is committed, before React runs that render's effects.
// A person (or a test's findBy*) can click in that window; how often a test did depended on the runner's load (~1 in 30 on CI).
function clickRowWhenShown(container: HTMLElement, title: RegExp): Promise<void> {
  return new Promise((resolve) => {
    const mo = new MutationObserver(() => {
      const row = [...container.querySelectorAll<HTMLButtonElement>("button.trow")].find((b) => title.test(b.textContent ?? ""));
      if (row) { mo.disconnect(); fireEvent.click(row); resolve(); }
    });
    mo.observe(container, { childList: true, subtree: true });
  });
}

describe("an item clicked as soon as Today is shown", () => {
  it("stays selected: the default first item does not replace it", async () => {
    const c = new MockDataClient();
    const { container } = render(<Today client={c} go={() => {}} />);
    await clickRowWhenShown(container, /Quote hasn't been answered/);
    expect((await screen.findByRole("heading", { level: 2 })).textContent).toMatch(/Quote hasn't been answered/);
    expect(screen.getByRole("button", { current: true }).textContent).toMatch(/Quote hasn't been answered/);
  });
});
