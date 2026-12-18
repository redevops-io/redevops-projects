import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Apps, feedingApps } from "./Apps";
import { MoreDashboards, Unavailable } from "./Dashboards";
import { MockDataClient, browserZone } from "../data/client";
import { resetDeployment, setDeployment } from "../data/deployment";
import type { AppCapability, AppsConnectInfo } from "../data/types";
import type { DashCatalog, NotOffered } from "../data/dashboards";

// Audit TF-5 (what feeds a dashboard first, connect-only under a heading that says so), TF-6 (the dashboards explainer under the header,
// "Connections" in its words) and NEW-2 (Sidekick is told the person's time zone).

const app = (provider: string, kind: "connector" | "business" = "connector"): AppCapability => ({
  provider, display_name: provider[0].toUpperCase() + provider.slice(1), used_for: "", state: "NOT_CONNECTED", health: "mut", verified: "",
  capabilities: [], setup_url: "", manual_steps: [], required_scopes: [], credential_fields: [], kind, source_runtime: "connector", source_refs: [],
} as AppCapability);

const GROUPS = { feeds: { title: "Feeds a dashboard", note: "Connect one of these and the dashboard that reads it appears under Work, Dashboards." },
  connect_only: { title: "Connect only: nothing in this version reads from it yet", note: "The app checks the key and keeps it." } };

class Installed extends MockDataClient {
  groups: AppsConnectInfo["groups"] | undefined = GROUPS;
  async getApps() { return [app("postiz"), app("slack"), app("stripe")]; }
  async getAppsConnectInfo(): Promise<AppsConnectInfo> { return { connector_note: "What a connection does in this version: …", groups: this.groups, business_apps: [app("twenty", "business")] }; }
  async getDashboardCatalog(): Promise<DashCatalog> {
    return { dashboards: [], projects: [], access: { principal: "", scoped: false, basis: "" }, history: { durable: true }, config_errors: 0, generated_at: 0,
      not_connected: [{ id: "marketing", title: "Marketing and social", priority: "", connect: [], needs: [{ id: "postiz", label: "Postiz", state: "not_connected", detail: "", remedy: "", connect_app: "postiz" }] }] } as unknown as DashCatalog;
  }
}

describe("Connections › Apps, Available (TF-5)", () => {
  afterEach(() => { cleanup(); resetDeployment(); });

  it("lists what feeds a dashboard first and folds the connect-only connectors under a heading that says so", async () => {
    setDeployment({ sample: false });
    render(<Apps client={new Installed()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Available")).toBeTruthy());
    fireEvent.click(screen.getByText("Available"));
    const feeds = (await screen.findByRole("heading", { name: "Feeds a dashboard" })).closest("section") as HTMLElement;
    expect([...feeds.querySelectorAll(".appcard")].map((c) => c.textContent?.match(/Twenty|Postiz/)?.[0])).toEqual(["Twenty", "Postiz"]);
    const only = screen.getByTestId("connect-only");
    expect(only.tagName).toBe("DETAILS");
    expect((only as HTMLDetailsElement).open).toBe(false);
    expect(within(only).getByText("Connect only: nothing in this version reads from it yet (2)")).toBeTruthy();
    expect(within(only).getByText("Slack")).toBeTruthy();
    expect(within(only).getByText("Stripe")).toBeTruthy();
  });

  it("keeps one list where the app does not group it (an older app)", async () => {
    setDeployment({ sample: false });
    const c = new Installed();
    c.groups = undefined;
    const ask = vi.spyOn(c, "getDashboardCatalog");
    render(<Apps client={c} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Available")).toBeTruthy());
    fireEvent.click(screen.getByText("Available"));
    await waitFor(() => expect(screen.getByText("Slack")).toBeTruthy());
    expect(screen.queryByRole("heading", { name: "Feeds a dashboard" })).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it("knows a connector feeds a dashboard from the dashboards themselves", () => {
    const apps = [app("twenty", "business"), app("postiz"), app("slack")];
    expect([...feedingApps(apps, null)]).toEqual(["twenty"]);
    expect(feedingApps(apps, { not_connected: [{ needs: [{ connect_app: "postiz" }] }] }).has("postiz")).toBe(true);
    expect(feedingApps(apps, { dashboards: [{ sources: [{ id: "postiz" }, { id: "missions" }] }] })).toEqual(new Set(["twenty", "postiz"]));
  });
});

describe("Dashboards explainer (TF-6)", () => {
  afterEach(cleanup);
  const list: NotOffered[] = [
    { id: "revenue", title: "Revenue", priority: "", connect: [], needs: [{ id: "twenty", label: "Twenty CRM", state: "not_connected", detail: "", remedy: "open Connections, then Apps…", connect_app: "twenty", can_enable: true }] },
    { id: "qa", title: "QA", priority: "", connect: [], needs: [{ id: "qa", label: "QA", state: "not_connected", detail: "", remedy: "", can_enable: false }] },
  ] as NotOffered[];

  it("says under the header how many more dashboards can be enabled", () => {
    const open = vi.fn();
    render(<MoreDashboards list={list} onOpen={open} />);
    fireEvent.click(screen.getByRole("button", { name: "1 more dashboard can be enabled →" }));
    expect(open).toHaveBeenCalled();
    cleanup();
    render(<MoreDashboards list={[list[1]]} onOpen={() => {}} />);
    expect(screen.getByRole("button", { name: "1 dashboard is not available here →" })).toBeTruthy();
  });

  it("names Connections on its buttons", () => {
    const go = vi.fn();
    render(<Unavailable list={list} open go={go} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Connections › Apps to connect Twenty CRM" }));
    expect(go).toHaveBeenCalledWith("apps");
  });
});

describe("Sidekick is told the person's time zone (NEW-2)", () => {
  it("sends the zone name and the offset east of UTC", () => {
    const z = browserZone(new Date());
    expect(z.tz_offset_minutes).toBe(0 - new Date().getTimezoneOffset() || 0);
    expect(Object.is(browserZone(new Date(Date.UTC(2026, 0, 1))).tz_offset_minutes, -0)).toBe(false);
    expect(typeof z.tz === "string" || z.tz === undefined).toBe(true);
  });

  it("adds them to the request's context", async () => {
    const { HttpDataClient } = await import("../data/client");
    const sent: unknown[] = [];
    const fetcher = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ text: "ok" }), { status: 200, headers: { "content-type": "application/json" } }); });
    vi.stubGlobal("fetch", fetcher);
    try {
      const c = new HttpDataClient("http://127.0.0.1:9");
      await c.askSidekick({ projectId: "p", section: "today" }, "what time is it");
      expect(sent[0]).toMatchObject({ text: "what time is it", ctx: { projectId: "p", section: "today", tz_offset_minutes: 0 - new Date().getTimezoneOffset() || 0 } });
    } finally { vi.unstubAllGlobals(); }
  });
});
