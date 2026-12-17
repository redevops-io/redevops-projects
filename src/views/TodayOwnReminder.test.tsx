import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Today, localWhen } from "./Today";
import { MockDataClient, TodayApiError, clockOfThisComputer } from "../data/client";
import { parseDue } from "../data/mockToday";

// The installed app's Today: capture works, the full item detail does not (it answers 501), as on the desktop build.
class Desktop extends MockDataClient {
  getTodayItem = vi.fn(async () => { throw new TodayApiError(501, "unsupported", "detail is not offered here"); });
  async getToday(p: string) {
    const f = await super.getToday(p);
    return { ...f, supports: { capture: true, detail: false } };
  }
}

afterEach(cleanup);

// the test runner's own environment (Node): assigning TZ there changes the zone Date and Intl use from then on
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

describe("a reminder the person set, on the installed app", () => {
  const before = env.TZ;
  afterEach(() => { env.TZ = before; });

  it("is theirs, not a connected product's, is not simulated, and is marked done right there", async () => {
    env.TZ = "America/New_York";                 // a computer that is not on UTC: its reminder is shown in its own zone
    const c = new Desktop();
    const dismiss = vi.spyOn(c, "dismissToday");
    await c.capture("main", "remind me tomorrow to call the bank");
    render(<Today client={c} go={vi.fn()} />);
    fireEvent.click((await screen.findAllByText(/call the bank/i))[0]);
    const pane = await screen.findByTestId("own-reminder");
    expect(pane.textContent).toMatch(/You asked to be reminded, for /);
    expect(pane.textContent).not.toMatch(/connected product|simulated/i);
    expect(pane.textContent).not.toMatch(/UTC/);
    expect(pane.textContent).toMatch(/E[SD]T|GMT-[45]/);
    expect(pane.textContent).toMatch(/call the bank/);
    expect(pane.textContent).not.toMatch(/\bmorrow/);
    fireEvent.click(within(pane).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(dismiss).toHaveBeenCalled());
    expect(await within(pane).findByText("Marked done.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Select/ })).toBeNull();      // a batch is refused here, so it is not offered
  });
});

// Each case runs in the named zone: the reminder is due at the person's 09:00 on the next day, including across a clock change.
const ZONES: [string, string, string][] = [
  // zone, "now" in UTC, the expected due time in UTC for "tomorrow"
  ["America/New_York", "2026-03-07T17:00:00Z", "2026-03-08T13:00:00.000Z"],   // the clocks go forward that night: 09:00 EDT
  ["Europe/London", "2026-10-24T12:00:00Z", "2026-10-25T09:00:00.000Z"],      // the clocks go back that night: 09:00 GMT
  ["Asia/Kolkata", "2026-12-17T06:00:00Z", "2026-12-18T03:30:00.000Z"],       // a half-hour zone
  ["Pacific/Auckland", "2026-12-17T06:00:00Z", "2026-12-17T20:00:00.000Z"],   // ahead of UTC: 09:00 NZDT on the 18th is the 17th in UTC
  ["UTC", "2026-12-17T06:00:00Z", "2026-12-18T09:00:00.000Z"],
];

describe("reminders are read and shown in the computer's own time zone", () => {
  const before = env.TZ;
  afterEach(() => { env.TZ = before; });

  for (const [zone, now, expected] of ZONES) {
    it(`"tomorrow" in ${zone} is 09:00 there, and is shown as such`, () => {
      env.TZ = zone;
      const due = parseDue("remind me tomorrow", Date.parse(now) / 1000)!;
      expect(new Date(due * 1000).toISOString()).toBe(expected);
      expect(new Date(due * 1000).getHours()).toBe(9);
      expect(localWhen(due)).toMatch(/09:00|9:00/);
      const clock = clockOfThisComputer();
      expect(zone === "Asia/Kolkata" ? ["Asia/Kolkata", "Asia/Calcutta"] : [zone]).toContain(clock.tz);   // ICU may answer the older alias
      expect(clock.tz_offset_minutes).toBe(-new Date().getTimezoneOffset());
    });
  }
});
