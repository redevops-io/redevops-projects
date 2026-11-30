import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { Sources } from "./Sources";
import { MockDataClient, TodayApiError, type DataClient } from "../data/client";
import type { ContextSource } from "../data/types";

describe("Sources view (evidence plane)", () => {
  it("shows connected sources, context grants, and the Local files add flow", async () => {
    render(<Sources client={new MockDataClient()} go={() => {}} />);

    // Connected tab is default — the CRM database source is listed.
    await waitFor(() => expect(screen.getByText("CRM database")).toBeTruthy());

    // Permissions tab exposes the CONTEXT grant, including a DENY chip for billing.card_data.
    // ("Permissions" also appears as a per-card button; the tab is the first match.)
    fireEvent.click(screen.getAllByText("Permissions")[0]);
    await waitFor(() => expect(screen.getByText(/billing\.card_data/)).toBeTruthy());

    // Add source → Local files reveals the [Connect & scan] control.
    fireEvent.click(screen.getByText("Add source"));
    fireEvent.click(screen.getByText("Local files"));
    await waitFor(() => expect(screen.getByText("Connect & scan")).toBeTruthy());
  });

  it("wires the Database add-source form through connect-securely → discover", async () => {
    render(<Sources client={new MockDataClient()} go={() => {}} />);
    fireEvent.click(await screen.findByText("Add source"));
    fireEvent.click(screen.getByText("Database"));
    // credential goes to the broker first (no pasting into a shared field)…
    fireEvent.click(screen.getByRole("button", { name: "Connect securely" }));
    // …then discovery runs read-only and reports the catalog.
    fireEvent.click(await screen.findByRole("button", { name: /Verify & discover/ }));
    await waitFor(() => expect(screen.getByText(/Connected read-only/)).toBeTruthy());
  });
});

describe("Add source > Local files connects only a folder that was proposed", () => {
  const spec = { kind: "files", location: "/Users/someone/My Docs", provider: "", access_mode: "read_only", allowed_content_types: [], allowed_schemas: [], indexing_policy: "automatic", name: "My Docs" };
  const created = (stats: Record<string, unknown>): ContextSource => ({
    source_id: "s1", name: "My Docs", kind: "files", provider: "", location: spec.location, access_mode: "read_only", indexing_policy: "automatic",
    refresh_policy: "on_change", exposure_class: "internal", health: { state: "healthy", detail: "ok", last_observed_at: "now" }, stats: stats as ContextSource["stats"],
    allowed_paths: [], allowed_schemas: [], allowed_tables: [], allowed_content_types: [], denied: [], last_verified: "now", source_fingerprint: "f", source_runtime: "context", source_refs: [],
  } as ContextSource);

  async function openLocal(client: DataClient, folder = "/Users/someone/My Docs") {
    render(<Sources client={client} go={() => {}} />);
    fireEvent.click(await screen.findByText("Add source"));
    fireEvent.click(screen.getByText("Local files"));
    fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: folder } });
  }
  const connect = () => fireEvent.click(screen.getByRole("button", { name: "Connect & scan" }));

  it("proposes first with the path in quotes, then confirms what came back, and shows the name and the stats", async () => {
    const client = new MockDataClient();
    const order: string[] = [];
    const propose = vi.spyOn(client, "proposeSource").mockImplementation(async (p) => { order.push("propose"); return { project_id: p, sources: [spec], assumptions: ["Read-only, common document types."], questions: [] }; });
    const confirm = vi.spyOn(client, "confirmSources").mockImplementation(async () => { order.push("confirm"); return [created({ indexed: 14, skipped: 3, index_skipped: { too_large: 2, unreadable: 1 } })]; });
    await openLocal(client);
    connect();
    expect(await screen.findByText(/Added My Docs: 14 indexed · 3 skipped/)).toBeTruthy();
    expect(order).toEqual(["propose", "confirm"]);
    expect(propose.mock.calls[0][1]).toBe('use the files in "/Users/someone/My Docs" as context');
    expect(confirm.mock.calls[0][1]).toEqual([expect.objectContaining({ kind: "files", location: "/Users/someone/My Docs" })]);
    expect(screen.getByText(/Left out: too large: 2; unreadable: 1/)).toBeTruthy();
    expect(screen.getByText(/Assuming: Read-only, common document types/)).toBeTruthy();
  });

  it("never connects a folder when the proposal comes back with questions, and shows them", async () => {
    const client = new MockDataClient();
    vi.spyOn(client, "proposeSource").mockResolvedValue({ project_id: "p", sources: [spec], assumptions: [], questions: ["Which sub-folders may be read?"] });
    const confirm = vi.spyOn(client, "confirmSources");
    await openLocal(client);
    connect();
    expect(await screen.findByText(/Which sub-folders may be read\?/)).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows the server's words when the folder is refused, in an alert", async () => {
    const client = new MockDataClient();
    vi.spyOn(client, "proposeSource").mockResolvedValue({ project_id: "p", sources: [spec], assumptions: [], questions: [] });
    vi.spyOn(client, "confirmSources").mockRejectedValue(new TodayApiError(403, "not_proposed", "Nobody proposed this folder."));
    await openLocal(client);
    connect();
    expect((await screen.findByRole("alert")).textContent).toBe("Nobody proposed this folder.");
  });

  it("shows a failed proposal, an empty proposal and a name it cannot quote, never nothing", async () => {
    const client = new MockDataClient();
    const propose = vi.spyOn(client, "proposeSource").mockRejectedValueOnce(new TodayApiError(0, "network", "Can't reach the runtime."));
    const confirm = vi.spyOn(client, "confirmSources");
    await openLocal(client);
    connect();
    expect((await screen.findByRole("alert")).textContent).toBe("Can't reach the runtime.");
    propose.mockResolvedValueOnce({ project_id: "p", sources: [], assumptions: [], questions: [] });
    connect();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/could not read that as a folder/));
    fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: '/odd "name"' } });
    connect();
    expect(screen.getByRole("alert").textContent).toMatch(/double quote/);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("works against the example data, which now reads a quoted path", async () => {
    await openLocal(new MockDataClient(), "~/My Folder");
    connect();
    expect(await screen.findByText(/Added My Folder: 12 indexed · 0 skipped/)).toBeTruthy();
  });
});
