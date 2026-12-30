import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SetupChecklist, readSetup, type SetupReads } from "./SetupChecklist";
import { Overview } from "../views/Overview";
import { MockDataClient } from "../data/client";
import { OVERVIEW } from "../data/mock";
import { resetDeployment, setDeployment } from "../data/deployment";
import { resetAppIdentity, setAppIdentity } from "../data/appIdentity";
import type { Egress } from "../data/context";
import type { AgentListing, AllowedFolders } from "../data/desktop";
import type { AppCapability, AppsConnectInfo, ContextSource, MissionSummary } from "../data/types";

// Audit TF-3 and TF-1: the "Set up" card on Today and Summary, ticked from what the installed app answers, and the Summary's empty lines
// leading to where each is fixed.

const app = (provider: string, state: AppCapability["state"], kind: "connector" | "business" = "connector"): AppCapability => ({
  provider, display_name: provider, used_for: "", state, health: state === "NOT_CONNECTED" ? "mut" : "ok", verified: "", capabilities: [],
  setup_url: "", manual_steps: [], required_scopes: [], credential_fields: [], kind, source_runtime: "connector", source_refs: [],
} as AppCapability);

class Installed extends MockDataClient {
  apps: AppCapability[] = [app("slack", "NOT_CONNECTED")];
  business: AppCapability[] = [app("twenty", "NOT_CONNECTED", "business")];
  missions: MissionSummary[] = [];
  sources: ContextSource[] = [];
  async getApps() { return this.apps; }
  async getAppsConnectInfo(): Promise<AppsConnectInfo> { return { business_apps: this.business }; }
  async getMissions() { return this.missions; }
  async getSources() { return this.sources; }
}

// an app whose selected model can answer: `answering` is the selected one (B8-01: selected alone is not done)
const egress = (serving: string | null): Egress => ({ serving, selected: serving, answering: serving, state: "", endpoints: [], environment: [], categories: {}, note: "", local_only: !serving });
const agents = (active: boolean): AgentListing => ({ agents: active ? [{ id: "a1", name: "Claude", grants: [], created_at: 0, last_used_at: null, revoked_at: null, client: "claude", active }] : [],
  grantable: [], clients: [], default_days: 30, max_days: 90 });
const folders = (granted: string[]): AllowedFolders => ({ store: true, granted, app: { name: "rAIls Apps", store: true } });

function reads(over: Partial<SetupReads> & { client?: Installed } = {}): SetupReads {
  return { client: over.client ?? new Installed(), egress: async () => egress(null), agents: async () => agents(false), folders: async () => folders([]), ...over };
}

describe("Set up card", () => {
  afterEach(() => { cleanup(); resetDeployment(); resetAppIdentity(); try { localStorage.clear(); } catch { /* none */ } });

  it("ticks each step from the app's own answers", async () => {
    const c = new Installed();
    expect(await readSetup(reads({ client: c }))).toEqual({ model: false, apps: false, agent: false, workflow: false, folder: false });
    c.business = [app("twenty", "VERIFIED_READ", "business")];
    c.missions = [{ id: "m1" } as MissionSummary];
    const s = await readSetup(reads({ client: c, egress: async () => egress("ep1"), agents: async () => agents(true), folders: async () => folders(["/Users/x/Docs"]) }));
    expect(s).toEqual({ model: true, apps: true, agent: true, workflow: true, folder: true });
    // a verified connector counts as well; a data source counts for the folder step where the app has no folder grants
    c.business = []; c.apps = [app("slack", "VERIFIED_READ")]; c.sources = [{ source_id: "s1" } as ContextSource];
    expect(await readSetup(reads({ client: c, folders: undefined }))).toMatchObject({ apps: true, folder: true });
  });

  it("says Not known for a step the app did not answer, and never ticks it", async () => {
    const s = await readSetup(reads({ egress: async () => { throw new Error("down"); }, agents: undefined }));
    expect(s.model).toBeNull();
    expect(s.agent).toBeNull();
  });

  it("lists the five steps in order, each leading to its screen", async () => {
    setDeployment({ sample: false });
    setAppIdentity({ name: "rAIls Apps", store: false });
    const go = vi.fn();
    const c = new Installed();
    c.business = [app("twenty", "VERIFIED_READ", "business")];
    render(<SetupChecklist reads={reads({ client: c })} go={go} where="today" />);
    const card = await screen.findByTestId("setup-checklist-today");
    expect(within(card).getByRole("heading", { name: "Set up rAIls Apps" })).toBeTruthy();
    const steps = [...card.querySelectorAll("li")].map((li) => [li.getAttribute("data-step"), li.getAttribute("data-done")]);
    expect(steps).toEqual([["model", "no"], ["apps", "yes"], ["agent", "no"], ["workflow", "no"], ["folder", "no"]]);
    expect(within(card).getByText("3 of 4 left")).toBeTruthy();         // the optional workflow step is not counted
    expect(card.querySelector('[data-step="workflow"] .t')?.textContent).toBe("4. Run a workflow template (optional)");
    fireEvent.click(within(card).getByRole("button", { name: "Choose a model: open Settings › Models" }));
    expect(go).toHaveBeenLastCalledWith("settings", "models");
    fireEvent.click(within(card).getByRole("button", { name: "Connect an AI agent: open Connections › Agents" }));
    expect(go).toHaveBeenLastCalledWith("agents");
    fireEvent.click(within(card).getByRole("button", { name: "Run a workflow template: open Automations › Workflows" }));
    expect(go).toHaveBeenLastCalledWith("workflows");
    fireEvent.click(within(card).getByRole("button", { name: "Allow a folder: open Connections › Data sources" }));
    expect(go).toHaveBeenLastCalledWith("sources");
    expect(within(card).queryByRole("button", { name: /Connect your apps/ })).toBeNull();      // a done step has no link
  });

  it("says where a folder is allowed in the Mac App Store build", async () => {
    setDeployment({ sample: false });
    setAppIdentity({ name: "rAIls Apps", store: true });
    render(<SetupChecklist reads={reads()} go={() => {}} where="summary" />);
    const card = await screen.findByTestId("setup-checklist-summary");
    expect(within(card).getByText(/Allow it in the rAIls Apps window, under Folders/)).toBeTruthy();
  });

  it("is not shown when every step but the optional one is done, on a hosted page, on a sample deployment, or once hidden", async () => {
    setDeployment({ sample: false });
    const c = new Installed();
    c.apps = [app("slack", "VERIFIED_READ")];          // no workflow run: that step is optional
    const done = reads({ client: c, egress: async () => egress("ep"), agents: async () => agents(true), folders: async () => folders(["/d"]) });
    const { container } = render(<SetupChecklist reads={done} go={() => {}} where="today" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(container.innerHTML).toBe("");
    cleanup();
    const hosted = render(<SetupChecklist reads={{ client: new Installed() }} go={() => {}} where="today" />);
    expect(hosted.container.innerHTML).toBe("");
    cleanup();
    setDeployment({ sample: true });
    const sample = render(<SetupChecklist reads={reads()} go={() => {}} where="today" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(sample.container.innerHTML).toBe("");
    cleanup();
    setDeployment({ sample: false });
    render(<SetupChecklist reads={reads()} go={() => {}} where="today" />);
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    expect(screen.queryByTestId("setup-checklist-today")).toBeNull();
  });
});

describe("Summary's empty lines (TF-1)", () => {
  afterEach(() => { cleanup(); resetDeployment(); });

  it("lead to where each is set up", async () => {
    setDeployment({ sample: false });
    const go = vi.fn();
    const empty = { ...OVERVIEW, apps: [], sources: [], runtime: { ...OVERVIEW.runtime, apps: [], sources: [], models: [] } };
    render(<Overview data={empty} go={go} setup={reads()} />);
    fireEvent.click(screen.getByRole("button", { name: "Set up a model" }));
    expect(go).toHaveBeenLastCalledWith("settings", "models");
    const connect = screen.getAllByRole("button", { name: "Connect an app" });
    expect(connect).toHaveLength(2);
    fireEvent.click(connect[0]);
    expect(go).toHaveBeenLastCalledWith("apps");
    fireEvent.click(screen.getAllByRole("button", { name: "Add a data source" })[0]);
    expect(go).toHaveBeenLastCalledWith("sources");
    expect(screen.getByText(/No app is connected yet/)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("setup-checklist-summary")).toBeTruthy());
  });
});
