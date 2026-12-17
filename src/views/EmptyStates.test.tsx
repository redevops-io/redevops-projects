// Empty screens say what the screen is for and what to do next (UI audit UIA-17), in words a person reads (UIA-12).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MockDataClient } from "../data/client";
import { SOCIAL_INTELLIGENCE, DEPLOYMENT_INSPECTION } from "../data/mock";
import { SocialIntel } from "./SocialIntel";
import { Inspection } from "./Inspection";
import { Workflows } from "./Workflows";
import { Activity } from "./Activity";

afterEach(cleanup);

const noSocial = { ...SOCIAL_INTELLIGENCE, sources: [], observations: 0, market_signals: 0, proposed_actions: [] as string[],
  opportunities: { total: 0, problem_signals: 0, solution_seeking: 0, commercial_intent_evidence: 0, unknown_commercial_intent: 0 },
  data_source: "none (no social provider is connected)" };

class Empty extends MockDataClient {
  async getSocialIntelligence() { return noSocial; }
  async getDeploymentInspection() { return { ...DEPLOYMENT_INSPECTION, boundary: { inspection: "none", remediation: "none" }, kpis: [], proposed_actions: [] }; }
  async getWorkflows() { return []; }
  async getActivity() { return []; }
}

describe("empty screens", () => {
  it("Social has a heading, says nothing is connected and where to connect, and drops the classification line", async () => {
    const go = vi.fn();
    render(<SocialIntel client={new Empty()} go={go} ask={() => {}} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Social signals" })).toBeTruthy();
    expect(screen.getByTestId("social-not-connected").textContent).toMatch(/No social source is connected/);
    fireEvent.click(screen.getByRole("button", { name: "Open Connections" }));
    expect(go).toHaveBeenCalledWith("apps");
    expect(screen.queryByText(/a complaint is not solution-seeking/)).toBeNull();
  });

  it("Deployment health has a heading and explains what it would check", async () => {
    render(<Inspection client={new Empty()} go={() => {}} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Deployment health" })).toBeTruthy();
    expect(screen.getByTestId("inspection-not-connected").textContent).toMatch(/No deployment is connected/);
  });

  it("Workflows explains what a workflow is and offers Sidekick", async () => {
    const go = vi.fn();
    render(<Workflows client={new Empty()} go={go} />);
    expect((await screen.findByTestId("workflows-empty")).textContent).toMatch(/No workflow is saved yet/);
    fireEvent.click(screen.getByRole("button", { name: "Ask Sidekick to set one up" }));
    expect(go).toHaveBeenCalledWith("sidekick");
  });

  it("Activity speaks of what happened, not of ledgers and Runtimes", async () => {
    render(<Activity client={new Empty()} go={() => {}} />);
    expect(await screen.findByText(/Nothing has happened here yet/)).toBeTruthy();
    expect(screen.queryByText(/event ledger across Runtimes|for this Runtime/)).toBeNull();
  });
});
