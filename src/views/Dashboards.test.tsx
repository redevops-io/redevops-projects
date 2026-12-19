import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../App";
import { Dashboards } from "./Dashboards";
import { MockDataClient, TodayApiError } from "../data/client";
import type { DashCatalog, Dashboard } from "../data/dashboards";
import fixtures from "../data/mockDashboards.json";

const fx = fixtures as unknown as { catalog: DashCatalog; dashboards: Record<string, Dashboard> };
const noop = () => {};
const show = (client = new MockDataClient(), extra: Partial<Parameters<typeof Dashboards>[0]> = {}) =>
  render(<Dashboards client={client} go={noop} ask={noop} {...extra} />);
const stat = (label: string) => screen.getAllByText(label).map((e) => e.closest(".stat")).find(Boolean) as HTMLElement;

describe("Dashboards", () => {
  it("lives in Work beside Summary and deep-links to one dashboard", async () => {
    window.location.hash = "#/dashboards/qa";
    render(<App client={new MockDataClient()} />);
    const tabs = await screen.findByRole("navigation", { name: "Work sections" });
    expect(within(tabs).getByRole("button", { name: "Dashboards" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("heading", { level: 1, name: "QA and release readiness" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("tab", { name: "Security and remediation" }));
    await waitFor(() => expect(window.location.hash).toBe("#/dashboards/security"));
    window.location.hash = "";
  });

  it("is one click away from Today, from the top bar", async () => {
    window.location.hash = "#/today";
    render(<App client={new MockDataClient()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dashboards" }));
    expect(await screen.findByRole("tablist", { name: "Dashboards" })).toBeTruthy();
    expect(window.location.hash.startsWith("#/dashboards")).toBe(true);
    window.location.hash = "";
  });

  it("offers only the dashboards whose applications are connected and says what would add more", async () => {
    show();
    const tabs = await screen.findByRole("tablist", { name: "Dashboards" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(fx.catalog.dashboards.map((d) => d.title));
    expect(within(tabs).queryByRole("tab", { name: "Revenue and sales" })).toBeNull();
    expect(await screen.findByText(/dashboards? (is|are) not available here/)).toBeTruthy();
  });

  it("says for each unavailable dashboard why it is missing, what it needs and how to enable it", async () => {
    const c = new MockDataClient();
    c.getDashboardCatalog = async () => ({ ...fx.catalog, not_connected: [
      { id: "revenue", title: "Revenue and sales", priority: "P1", connect: ["Control Tower (Metabase)", "Twenty CRM"], about: "Pipeline and bookings.",
        why: "None of the applications this dashboard reads is connected on this deployment; connecting any one of them makes it appear.",
        needs: [{ id: "twenty", label: "Twenty CRM", state: "not_connected", detail: "this source is not enabled on this deployment", remedy: "create the dashboards file /home/u/dashboards.yaml with `twenty` listed under `sources`" },
                { id: "metabase", label: "Control Tower (Metabase)", state: "not_connected", detail: "no Metabase connection is configured", remedy: "set METABASE_API_URL" }] },
      { id: "qa", title: "QA and release readiness", priority: "P0", connect: ["QA runs"] }] });     // an older kernel: title and names only
    show(c);
    const list = await screen.findByRole("list", { name: "Dashboards that are not available here" });
    const rev = within(list).getByRole("heading", { name: "Revenue and sales" }).closest("li") as HTMLElement;
    expect(within(rev).getByText(/None of the applications this dashboard reads is connected/)).toBeTruthy();
    expect(within(rev).getByText("It needs one of:")).toBeTruthy();
    expect(within(rev).getByText("Twenty CRM")).toBeTruthy();
    expect(within(rev).getByText(/create the dashboards file \/home\/u\/dashboards.yaml/)).toBeTruthy();
    expect(within(rev).getByText(/set METABASE_API_URL/)).toBeTruthy();
    const qa = within(list).getByRole("heading", { name: "QA and release readiness" }).closest("li") as HTMLElement;
    expect(within(qa).getByText(/QA runs\. Connect it under Connections\./)).toBeTruthy();
  });

  it("in the desktop app, says what a person can do there and opens the screen that does it", async () => {
    const c = new MockDataClient();
    const go = vi.fn();
    c.getDashboardCatalog = async () => ({ ...fx.catalog, not_connected: [
      { id: "revenue", title: "Revenue and sales", priority: "P1", connect: ["Control Tower (Metabase)", "Twenty CRM"],
        why: "None of the applications it reads is connected yet; connecting any one of them that you can connect here makes it appear.",
        needs: [{ id: "twenty", label: "Twenty CRM", state: "not_connected", detail: "not connected", connect_app: "twenty", can_enable: true,
                  remedy: "open Apps, then Available, then Twenty CRM, and enter its address and key." },
                { id: "metabase", label: "Control Tower (Metabase)", state: "not_connected", detail: "not available in this app", can_enable: false,
                  remedy: "Control Tower reports come from a Metabase server that an operator sets up. This app cannot connect to it in this version." }] },
      { id: "knowledge", title: "Knowledge and data quality", priority: "P2", connect: ["Context sources"], why: "The application it reads is not connected yet.",
        needs: [{ id: "context_sources", label: "Context sources", state: "not_connected", detail: "no folder is added yet", connect_screen: "sources", can_enable: true,
                  remedy: "open Sources, then Add source, then Local files." }] }] });
    show(c, { go });
    const list = await screen.findByRole("list", { name: "Dashboards that are not available here" });
    const rev = within(list).getByRole("heading", { name: "Revenue and sales" }).closest("li") as HTMLElement;
    expect(within(rev).getByText("In this app:")).toBeTruthy();
    expect(within(rev).getByText(/cannot connect to it in this version/)).toBeTruthy();
    fireEvent.click(within(rev).getByRole("button", { name: "Open Connections › Apps to connect Twenty CRM" }));
    expect(go).toHaveBeenCalledWith("apps");
    const kn = within(list).getByRole("heading", { name: "Knowledge and data quality" }).closest("li") as HTMLElement;
    fireEvent.click(within(kn).getByRole("button", { name: "Open Connections › Data sources" }));
    expect(go).toHaveBeenCalledWith("sources");
    expect(list.textContent).not.toMatch(/AGENTIC_OS|dashboards\.yaml|POST \/api|MISSION_PLANE/);
  });

  it("renders the runtime's numbers verbatim and never shows an unknown value as zero", async () => {
    show(undefined, { initial: "qa" });
    const d = fx.dashboards["qa|"];
    const cov = d.panels[0].metrics.find((m) => m.id === "coverage")!;
    await screen.findByRole("heading", { level: 1, name: "QA and release readiness" });
    await waitFor(() => expect(stat("Execution coverage")).toBeTruthy());
    expect(within(stat("Execution coverage")).getByText(`${cov.value}%`)).toBeTruthy();
    expect(within(stat("Execution coverage")).getByText(cov.note)).toBeTruthy();
    for (const label of ["Passed, of planned", "Failed", "Blocked", "Not executed", "Unsupported"]) expect(stat(label)).toBeTruthy();   // five separate states
    // a metric the runtime could not know
    const client = new MockDataClient();
    const down = structuredClone(d);
    down.panels[0].metrics = down.panels[0].metrics.map((m) => (m.id === "failed" ? { ...m, value: null, unknown: "source_unavailable", drill: "" } : m));
    client.getDashboard = async () => down;
    document.body.innerHTML = "";
    show(client, { initial: "qa" });
    await waitFor(() => expect(stat("Failed")).toBeTruthy());
    expect(within(stat("Failed")).getByText("Not known")).toBeTruthy();
    expect(within(stat("Failed")).getByText(/The source is not answering/)).toBeTruthy();
    expect(within(stat("Failed")).queryByText("0")).toBeNull();
    expect(stat("Failed").tagName).toBe("DIV");                                           // nothing to drill into
  });

  it("opens the records behind a number, with their source, freshness and next actions", async () => {
    const ask = vi.fn(), go = vi.fn();
    show(undefined, { initial: "qa", ask, go });
    await waitFor(() => expect(stat("Failed")).toBeTruthy());
    fireEvent.click(stat("Failed"));
    const dlg = await screen.findByRole("dialog", { name: /Records: Failed tests/ });
    const want = (fixtures as any).drills["qa||cells:failed"];
    expect(await within(dlg).findByText(String(want.total))).toBeTruthy();
    expect(within(dlg).getAllByRole("row")).toHaveLength(want.records.length + 1);
    expect(within(dlg).getAllByText(want.records[0].ref).length).toBeGreaterThan(0);        // the system's own reference is shown
    expect(within(dlg).getByText(/Reported test results/)).toBeTruthy();                    // where it came from
    fireEvent.click(within(dlg).getByRole("button", { name: "Ask Sidekick about this" }));
    expect(ask).toHaveBeenCalledWith(expect.stringContaining("Failed tests"), true, "dashboard:qa#cells:failed");
    fireEvent.click(within(dlg).getByRole("button", { name: "Track in Today" }));
    expect(await within(dlg).findByText(/Added to your intake in Today/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("filters by project and passes the filters to the runtime", async () => {
    const client = new MockDataClient();
    const spy = vi.spyOn(client, "getDashboard");
    show(client, { initial: "qa" });
    await waitFor(() => expect(stat("Planned tests")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "billing" } });
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith("qa", expect.objectContaining({ project: "billing", days: 30 }), false));
    expect(await screen.findByText("Project · Billing")).toBeTruthy();
    const planned = fx.dashboards["qa|billing"].panels[0].metrics.find((m) => m.id === "planned")!.value;
    await waitFor(() => expect(within(stat("Planned tests")).getByText(String(planned))).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Range"), { target: { value: "7" } });
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith("qa", expect.objectContaining({ project: "billing", days: 7 }), false));
  });

  it("saves a customised view and restores it", async () => {
    const client = new MockDataClient();
    vi.spyOn(window, "prompt").mockReturnValue("Release week");
    const first = show(client, { initial: "qa" });
    await waitFor(() => expect(stat("Planned tests")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "storefront" } });
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    const hist = document.querySelector('[data-panel="history"]') as HTMLElement;
    fireEvent.click(within(hist).getByRole("button", { name: "Hide" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(document.querySelector('[data-panel="history"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    await waitFor(() => expect((screen.getByLabelText("Saved view") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Release week"));
    fireEvent.click(screen.getByRole("button", { name: "Make default" }));
    await screen.findByRole("button", { name: "Unset default" });
    const saved = await client.listDashboardViews("qa");
    expect(saved[0]).toMatchObject({ name: "Release week", is_default: true, filters: { project: "storefront" }, layout: { hidden: ["history"] } });
    first.unmount();
    localStorage.clear();
    show(client, { initial: "qa" });                                                       // a new visit: the default view comes back from the runtime
    expect(await screen.findByText("Project · Storefront")).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-panel="summary"]')).toBeTruthy());
    expect(document.querySelector('[data-panel="history"]')).toBeNull();
    expect(screen.getByText(/1 panel hidden in this view/)).toBeTruthy();
  });

  it("explains an empty deployment, a refused dashboard and an out-of-date runtime", async () => {
    const empty = new MockDataClient();
    empty.getDashboardCatalog = async () => ({ ...fx.catalog, dashboards: [], not_connected: [{ id: "qa", title: "QA and release readiness", priority: "P0", connect: ["QA runs"] }] });
    const a = show(empty);
    expect(await screen.findByRole("heading", { name: "Nothing to chart yet" })).toBeTruthy();
    expect(screen.getByText(/QA runs\. Connect it under Connections\./)).toBeTruthy();
    a.unmount();
    const refused = new MockDataClient();
    refused.getDashboard = async () => { throw new TodayApiError(403, "forbidden", "no"); };
    const b = show(refused, { initial: "qa" });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "You do not have access to this dashboard or project.");
    b.unmount();
    const old = new MockDataClient();
    old.getDashboardCatalog = async () => { throw new TodayApiError(404, "error", "nope"); };
    show(old);
    expect(await screen.findByText(/does not provide dashboards yet/)).toBeTruthy();
  });

  it("shows each source's state and a chart's numbers as a table", async () => {
    const client = new MockDataClient();
    const d = structuredClone(fx.dashboards["security|"]);
    d.sources = d.sources.map((s) => ({ ...s, state: "unavailable", detail: "connection refused" }));
    client.getDashboard = async () => d;
    show(client, { initial: "security" });
    expect((await screen.findAllByText(/Edge Sentinel · not answering/)).length).toBeGreaterThan(0);
    document.body.innerHTML = "";
    show(undefined, { initial: "qa" });
    await waitFor(() => expect(document.querySelector('[data-panel="history"]')).toBeTruthy());
    const hist = document.querySelector('[data-panel="history"]') as HTMLElement;
    fireEvent.click(within(hist).getByRole("button", { name: "Table" }));
    expect(within(hist).getByRole("columnheader", { name: "Passed" })).toBeTruthy();
    expect(within(hist).getAllByRole("row").length).toBe(fx.dashboards["qa|"].panels.find((p) => p.id === "history")!.x.length + 1);
  });
});

describe("Sidekick", () => {
  it("says so when the runtime refuses or cannot be reached, instead of staying silent", async () => {
    const client = new MockDataClient();
    client.askSidekick = async () => { throw new TodayApiError(403, "forbidden", "no"); };
    const { Sidekick } = await import("../components/Sidekick");
    render(<Sidekick open ctx={{ projectId: "p", section: "Dashboards" }} client={client} onClose={() => {}} seed={{ text: "why?", send: true, nonce: 1 }} />);
    expect(await screen.findByText(/did not accept the request/)).toBeTruthy();
  });
});

describe("links from application data", () => {
  it("are opened only when they are plain http(s)", async () => {
    const { safeHref } = await import("../components/charts");
    expect(safeHref("https://crm.example/x")).toBe("https://crm.example/x");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "/relative", "", undefined]) expect(safeHref(bad)).toBeUndefined();
  });
});

describe("a table is where a number is checked", () => {
  it("shows the exact value where a tile would abbreviate it", async () => {
    const { exact, fmt, SeriesTable } = await import("../components/charts");
    expect(fmt(31287)).toBe("31.3k");
    expect(exact(31287)).toBe("31,287");
    expect(exact(1234567.891)).toBe("1,234,567.89");
    expect(exact(null)).toBe("—");
    const { container } = render(<SeriesTable x={["2026-11-25"]} series={[{ id: "passed", label: "Passed", tone: "ok", values: [31287] } as any]} />);
    expect(container.querySelector("td.r")?.textContent).toBe("31,287");
  });
});
