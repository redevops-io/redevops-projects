import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Today } from "./Today";
import { MockDataClient } from "../data/client";

afterEach(cleanup);

// Clicks a row the moment it is put on screen: after the feed's render is committed, before React runs that render's effects.
// A person (or a test's findBy*) can click in that window; how often a test did depended on the runner's load (~1 in 30 on CI).
// React leaves that window open only when its scheduler yields between the commit and the effects, which it does after ~5 ms of
// work. Today's first render in a fresh module graph (vitest isolates each file) takes longer, so this must stay the only test in this
// file: a warm render here finishes the effects first, and the test would then pass without the fix.
function clickRowWhenShown(container: HTMLElement, title: RegExp): Promise<void> {
  return new Promise((resolve, reject) => {
    const mo = new MutationObserver(() => {
      const row = [...container.querySelectorAll<HTMLButtonElement>("button.trow")].find((b) => title.test(b.textContent ?? ""));
      if (row) { mo.disconnect(); clearTimeout(t); fireEvent.click(row); resolve(); }
    });
    const t = setTimeout(() => { mo.disconnect(); reject(new Error(`no row ${title} was shown`)); }, 4000);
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
