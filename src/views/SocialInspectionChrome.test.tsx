import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MockDataClient } from "../data/client";
import { SOCIAL_INTELLIGENCE, DEPLOYMENT_INSPECTION } from "../data/mock";
import { SocialIntel } from "./SocialIntel";
import { Inspection } from "./Inspection";

const realSocial = { ...SOCIAL_INTELLIGENCE, sources: [], observations: 0, market_signals: 0, proposed_actions: [] as string[],
  opportunities: { total: 0, problem_signals: 0, solution_seeking: 0, commercial_intent_evidence: 0, unknown_commercial_intent: 0 },
  data_source: "none (no social provider is connected)" };

class SocialClient extends MockDataClient {
  constructor(private v: typeof SOCIAL_INTELLIGENCE) { super(); }
  async getSocialIntelligence() { return this.v; }
}
class InspectionClient extends MockDataClient {
  constructor(private v: typeof DEPLOYMENT_INSPECTION) { super(); }
  async getDeploymentInspection() { return this.v; }
}

describe("Work > Social on a deployment with no social provider", () => {
  it("draws no action buttons and says not connected, not live", async () => {
    render(<SocialIntel client={new SocialClient(realSocial)} go={() => {}} ask={() => {}} />);
    await waitFor(() => expect(screen.getByText("Social Intelligence")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Draft response" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create mission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Track topic" })).toBeNull();
    expect(screen.queryByText("Next")).toBeNull();
    expect(screen.getByText("not connected")).toBeTruthy();
    expect(screen.queryByText("live")).toBeNull();
    expect(screen.queryByText("demo corpus")).toBeNull();
  });
});

describe("Work > Social with proposed actions", () => {
  it("renders the buttons from the response, and only those", async () => {
    const ask = vi.fn();
    render(<SocialIntel client={new SocialClient({ ...realSocial, proposed_actions: ["Track topic", "Escalate to a human"], data_source: "live" })} go={() => {}} ask={ask} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Track topic" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Draft response" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Escalate to a human" }));
    expect(ask).toHaveBeenCalledWith("Escalate to a human");
    expect(screen.getByText("live")).toBeTruthy();
  });

  it("the sample / demo corpus is unchanged: three buttons, demo corpus chip", async () => {
    const ask = vi.fn();
    render(<SocialIntel client={new MockDataClient()} go={() => {}} ask={ask} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Draft response" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Create mission" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Track topic" }));
    expect(ask).toHaveBeenCalledWith("Track the recurring topic across sources");
    expect(screen.getByText("demo corpus")).toBeTruthy();
    expect(screen.getByText(/Suggested: Draft response · Create content mission · Track topic/)).toBeTruthy();
  });
});

describe("Connections > Deployment health", () => {
  const withBoundary = (inspection: string) => ({ ...DEPLOYMENT_INSPECTION, boundary: { inspection, remediation: "unavailable" } });

  it("says not connected when the inspection is unavailable, never fixture", async () => {
    render(<Inspection client={new InspectionClient(withBoundary("unavailable"))} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("not connected")).toBeTruthy());
    expect(screen.queryByText("fixture")).toBeNull();
    expect(screen.queryByText("live infra · read-only")).toBeNull();
  });

  it("keeps fixture for a sample snapshot", async () => {
    render(<Inspection client={new InspectionClient(withBoundary("sample (offline fixture snapshot — no deployment was read)"))} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("fixture")).toBeTruthy());
  });

  it("keeps the live chip for a live inspection", async () => {
    render(<Inspection client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("live infra · read-only")).toBeTruthy());
  });
});
