// The Deployment health card may say "clean" only when an inspection really ran and answered. Every other state says that nothing was checked.
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MockDataClient } from "../data/client";
import { DEPLOYMENT_INSPECTION } from "../data/mock";
import type { DeploymentInspection } from "../data/types";
import { Inspection } from "./Inspection";

const CLEAN = "No findings — deployment posture is clean.";
const empty = { findings: [], findings_by_severity: {}, finding_count: 0, proposed_actions: [], governed_action: null, kpis: [] };
const payload = (over: Record<string, unknown>) => ({ ...DEPLOYMENT_INSPECTION, ...over }) as unknown as DeploymentInspection;

class C extends MockDataClient {
  constructor(private v: unknown) { super(); }
  async getDeploymentInspection() { return this.v as DeploymentInspection; }
}
const show = async (v: unknown) => {
  render(<Inspection client={new C(v)} go={() => {}} />);
  await waitFor(() => expect(screen.getByText("Findings")).toBeTruthy());
};
const notChecked = (reason?: string) => reason
  ? `Nothing was checked: the inspection is not available (${reason}).`
  : "Nothing was checked: the inspection is not available.";

describe("Connections > Deployment health: what it claims", () => {
  it("live, reached, no findings: says clean", async () => {
    await show(payload({ ...empty, connected: true, boundary: { inspection: "live", remediation: "unavailable" } }));
    expect(screen.getByText(CLEAN)).toBeTruthy();
    expect(screen.getByText("0 total")).toBeTruthy();
    expect(screen.queryByText(/Nothing was checked/)).toBeNull();
  });

  it("live, reached, findings: lists them and never says clean", async () => {
    await show(payload({}));
    expect(screen.queryByText(CLEAN)).toBeNull();
    expect(screen.queryByText(/Nothing was checked/)).toBeNull();
    expect(screen.getByText(`${DEPLOYMENT_INSPECTION.finding_count} total`)).toBeTruthy();
  });

  it("unavailable and not reachable (what an empty install returns): says nothing was checked, not clean", async () => {
    await show(payload({ ...empty, connected: false, boundary: { inspection: "unavailable", remediation: "unavailable" } }));
    expect(screen.getByText(notChecked("the deployment is unreachable"))).toBeTruthy();
    expect(screen.queryByText(CLEAN)).toBeNull();
    expect(screen.getByText("Unavailable: the check did not complete")).toBeTruthy();
    expect(screen.getByText("not checked")).toBeTruthy();
    expect(screen.queryByText("0 total")).toBeNull();
  });

  it("nothing is named for inspection (an empty install): not checked, and never called unreachable", async () => {
    await show(payload({ ...empty, connected: false, target: "", finding_count: null, boundary: { inspection: "unavailable", remediation: "none" } }));
    expect(screen.getByText("Not checked")).toBeTruthy();
    expect(screen.getByText(notChecked("no deployment is named for inspection"))).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/unreachable|simulated|checked, OK/i);
  });

  it("unavailable but marked connected: still nothing checked", async () => {
    await show(payload({ ...empty, connected: true, boundary: { inspection: "unavailable", remediation: "unavailable" } }));
    expect(screen.getByText(notChecked())).toBeTruthy();
    expect(screen.queryByText(CLEAN)).toBeNull();
  });

  it("live, but the deployment could not be reached: nothing checked", async () => {
    await show(payload({ ...empty, connected: false, boundary: { inspection: "live", remediation: "unavailable" } }));
    expect(screen.getByText(notChecked("the deployment is unreachable"))).toBeTruthy();
    expect(screen.queryByText(CLEAN)).toBeNull();
  });

  it("stale: nothing checked, with the reason the payload gives", async () => {
    await show(payload({ ...empty, connected: true, boundary: { inspection: "stale (last read 3 days ago)", remediation: "unavailable" } }));
    expect(screen.getByText(notChecked("last read 3 days ago"))).toBeTruthy();
    expect(screen.queryByText(CLEAN)).toBeNull();
  });

  it("a reason field in the payload is shown", async () => {
    await show(payload({ ...empty, connected: false, reason: "no cluster credentials", boundary: { inspection: "unavailable", remediation: "unavailable" } }));
    expect(screen.getByText(notChecked("no cluster credentials"))).toBeTruthy();
  });

  it("unknown state word: nothing checked", async () => {
    await show(payload({ ...empty, connected: true, boundary: { inspection: "pending", remediation: "unavailable" } }));
    expect(screen.getByText(notChecked("pending"))).toBeTruthy();
    expect(screen.queryByText(CLEAN)).toBeNull();
  });

  it("missing boundary, count and lists: draws, claims nothing, does not crash", async () => {
    await show({ mission: "Deployment Inspection", target: "", connected: true });
    expect(screen.getByText(notChecked())).toBeTruthy();
    expect(screen.queryByText(CLEAN)).toBeNull();
  });

  it("live and reached but no finding count: does not say clean", async () => {
    await show({ ...payload({ ...empty, connected: true, boundary: { inspection: "live", remediation: "x" } }), finding_count: undefined });
    expect(screen.queryByText(CLEAN)).toBeNull();
    expect(screen.getByText("The inspection did not say how many findings there were.")).toBeTruthy();
  });

  it("the demo's sample snapshot keeps its wording, beside the fixture chip", async () => {
    await show(payload({ ...empty, connected: true, boundary: { inspection: "sample (offline fixture snapshot — no deployment was read)", remediation: "x" } }));
    expect(screen.getByText(CLEAN)).toBeTruthy();
    expect(screen.getByText("fixture")).toBeTruthy();
  });
});
