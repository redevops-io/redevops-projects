import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockDataClient } from "./data/client";
import { DesktopError, makeDesktopApi, type AgentAuthority, type ApprovalCard, type DesktopApi, type LocalAgent } from "./data/desktop";

const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  source: "writes", id: "mission_a1", ref: "writes/mission_a1", title: "Install the application Field notes", application: "Applications",
  state: "pending", state_words: "Waiting for a decision", requested_by: "agent-1", requester_label: "Notes agent", waiting: true, blocked: "",
  decisions: ["approve", "reject"], digest: "d".repeat(64), attestation: "", technical: '{"schema": "aos.app-definition/v1"}',
  created_at: 1, expires_at: 2, changes: [{ label: "What approving does", value: "Installs this definition" }], outcome: [], tables: [], affected: [],
  native_note: "", ...over,
});

function fake(over: Partial<DesktopApi> = {}): DesktopApi {
  let decided: ApprovalCard | null = null;
  return {
    features: async () => ({ approvals: true, agents: true, applications: true }),
    approvals: async () => ({ waiting: [card()], recent: [], problems: [] }),
    approval: async () => decided ?? card(),
    decide: vi.fn(async () => (decided = card({ waiting: false, state: "executed_verified", state_words: "Done and verified", decisions: [], outcome: [{ label: "Decided by", value: "local-owner" }] }))),
    agents: async () => ({ agents: [], clients: ["generic"], default_days: 30, max_days: 90, grantable: [
      { grant: "projects.read", meaning: "Read projects", changes: false }, { grant: "apps.install", meaning: "Propose installing an application", changes: true }] }),
    connect: vi.fn(async () => ({ agent: { id: "agent-9", name: "N", grants: ["apps.install"], created_at: 1, last_used_at: null, revoked_at: null, client: "generic", active: true },
      token_file: "/home/u/agents/tokens/agent-9.token", expires_in_days: 30, mcp_server: { command: "node", args: ["bridge.js"] } })),
    revoke: vi.fn(async () => {}),
    agentSources: vi.fn(async () => []),
    setAgentSources: vi.fn(async () => {}),
    applications: async () => [{ app_id: "field-notes", name: "Field notes", version: 1, summary: "Notes", installed_by: "local-owner" }],
    application: async () => ({ app_id: "field-notes", version: 1, installed_by: "local-owner", changed_capabilities: [], records: { notes: [] },
      definition: { id: "field-notes", name: "Field notes", version: 1, summary: "Notes", state: { collections: [{ name: "notes", max_records: 5, fields: [
        { name: "text", type: "text", required: true }, { name: "done", type: "boolean" }] }] },
        views: [{ id: "main", title: "Notes", blocks: [{ type: "records", collection: "notes", columns: ["text", "done"] }, { type: "form", collection: "notes", submit: "Add note" }] }] } }),
    addRecord: vi.fn(async () => ({ id: "r1", values: { text: "x" }, revision: 1, updated_by: "local-owner" })),
    exportApp: async () => ({ name: "field-notes-v1.app-bundle.json", text: "{}" }),
    reviewImport: async () => ({ name: "Field notes", digest: "e".repeat(64), rows: [{ label: "What arrives with it", value: "Records (notes: 2)." }], technical: "{}" }),
    importApp: vi.fn(async () => ({ app_id: "field-notes" })),
    ...over,
  };
}

const show = async (desktop: DesktopApi | null, hash = "") => {
  window.location.hash = hash;
  render(<App client={new MockDataClient()} desktop={desktop} />);
  await act(async () => { await Promise.resolve(); });
};
const nav = () => screen.getByRole("navigation", { name: "Primary" });

beforeEach(() => { localStorage.clear(); window.location.hash = ""; });
afterEach(cleanup);

describe("the installed app's screens", () => {
  it("are not offered where the app does not answer for them", async () => {
    await show(null);
    for (const name of [/Approvals/, /Applications/]) expect(within(nav()).queryByRole("button", { name })).toBeNull();
    cleanup();
    await show(fake({ features: async () => null }), "#/approvals");
    expect(await screen.findByText("This screen is part of the installed app.")).toBeTruthy();
  });

  it("an approval link opens the card; the definition is folded; approving sends the digest of what was shown", async () => {
    const desktop = fake();
    await show(desktop, "#/approvals/writes:mission_a1");
    expect(await screen.findByRole("heading", { level: 1, name: "Install the application Field notes" })).toBeTruthy();
    const details = screen.getByText("Full technical definition (exactly what is approved)").closest("details")!;
    expect(details.open).toBe(false);
    expect(screen.getByRole("table", { name: "What is proposed" }).textContent).not.toContain("aos.app-definition");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(desktop.decide).toHaveBeenCalledWith("writes", "mission_a1", "approve", "d".repeat(64), false));
    expect(await screen.findByText("Done and verified")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("an attestation must be ticked before approving, never before rejecting; a blocked request offers only what is allowed", async () => {
    await show(fake({ approval: async () => card({ attestation: "I checked the amount" }) }), "#/approvals/writes:mission_a1");
    const approve = await screen.findByRole("button", { name: "Approve" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "I checked the amount" }));
    expect(approve.disabled).toBe(false);
    cleanup();
    await show(fake({ approval: async () => card({ decisions: ["reject"], blocked: "It cannot be approved: this agent's authority was revoked" }) }), "#/approvals/writes:mission_a1");
    expect(await screen.findByText(/authority was revoked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("a refusal is shown in the app's own words and the card is read again", async () => {
    const approval = vi.fn(async () => card());
    await show(fake({ approval, decide: async () => { throw Object.assign(new DesktopError(409, "it changed since you reviewed it; review it again"), { refusal: true }); } }), "#/approvals/writes:mission_a1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("it changed since you reviewed it; review it again")).toBeTruthy();
    expect(screen.getByText("Not done.")).toBeTruthy();
    await waitFor(() => expect(approval).toHaveBeenCalledTimes(2));
  });

  it("a running job is followed until it ends", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      await show(fake({ approval: async () => (n++ === 0 ? card({ waiting: false, running: true, state_words: "Running: this takes a few minutes", decisions: [] })
        : card({ waiting: false, state_words: "Done and verified", decisions: [] })) }), "#/approvals/writes:mission_a1");
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(screen.getByText("Running: this takes a few minutes")).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(screen.getByText("Done and verified")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("connecting an agent sends exactly what was ticked, shows the settings, and never a token", async () => {
    const desktop = fake();
    await show(desktop, "#/agents");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Notes agent" } });
    const connect = screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /apps.install/ }));
    fireEvent.click(connect);
    await waitFor(() => expect(desktop.connect).toHaveBeenCalledWith("Notes agent", ["apps.install"], 30, "generic"));
    expect(await screen.findByText(/Added: N/)).toBeTruthy();
    expect(document.body.textContent).toContain("agent-9.token");
    expect(document.body.textContent).not.toMatch(/rla_/);
    expect(document.body.textContent).toMatch(/shown as connected once its client reaches the app/);
  });

  it("BB-4: a build that keeps the token in a file says the settings name that file, never that the token is shown once", async () => {
    const setup = [{ client: "claude-desktop", title: "Claude Desktop", kind: "json" as const, where: "Claude Desktop config.",
      text: JSON.stringify({ mcpServers: { rails: { command: "/usr/bin/rails-mcp", args: [], env: { RAILS_TOKEN_FILE: "/home/u/agents/tokens/agent-9.token" } } } }) }];
    const connect = vi.fn(async () => ({ agent: { id: "agent-9", name: "N", grants: ["projects.read"], created_at: 1, last_used_at: null, revoked_at: null, client: "claude-desktop", active: true },
      token_file: "/home/u/agents/tokens/agent-9.token", expires_in_days: 30, mcp_server: setup[0], setup, setup_notes: [] }));
    await show(fake({ connect }), "#/agents");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "N" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /projects.read/ }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByRole("group", { name: "Settings for each MCP client" });
    const words = document.body.textContent!;
    expect(words).toMatch(/They name the file that holds this agent's token; the token itself is not shown here/);
    expect(words).toMatch(/press Reconnect on this agent/);
    expect(words).toContain("Token file: /home/u/agents/tokens/agent-9.token");
    expect(words).not.toMatch(/shown only this once|keeps only a\s+fingerprint/);
  });

  it("says what an agent connected from the app's window may do, the same as that window says, and that no agent approves", async () => {
    await show(fake(), "#/agents");
    const words = (await screen.findByRole("button", { name: "Connect" })).closest(".card")!.textContent!;
    expect(words).toMatch(/An agent connected from the app's window \(AI agents\) gets only these\s+three, for 30 days: projects\.read, missions\.read and sources\.read/);
    expect(words).toMatch(/No agent can approve anything/);
  });

  describe("the Mac App Store build, which returns each client's settings once", () => {
    const TOKEN = "rla_TESTONLY_not_a_real_token";
    const HELPER = "/Applications/rAIls Apps.app/Contents/MacOS/rails-mcp";
    const WEB = { url: "http://127.0.0.1:47615/api/agent-gateway/mcp-http", headers: { Authorization: `Bearer ${TOKEN}` } };
    const storeConnect = (portHeld = true) => vi.fn(async () => ({
      agent: { id: "agent-9", name: "N", grants: ["projects.read"], created_at: 1, last_used_at: null, revoked_at: null, client: "claude-code", active: true },
      token_file: "", expires_in_days: 30, token: TOKEN, token_shown_once: true,
      mcp_server: { command: HELPER, args: [], env: { RAILS_TOKEN: TOKEN } },
      mcp_http: portHeld ? WEB : null,
      setup: [
        { client: "claude-code", title: "Claude Code", kind: "command" as const, advanced: false, where: "Run this once in a terminal.",
          text: `claude mcp add --transport stdio --env RAILS_TOKEN=${TOKEN} rails -- '${HELPER}'` },
        { client: "claude-desktop", title: "Claude Desktop", kind: "json" as const, advanced: false, where: "Claude Desktop: Settings, Developer, Edit Config.",
          text: JSON.stringify({ mcpServers: { rails: { command: HELPER, args: [], env: { RAILS_TOKEN: TOKEN } } } }) },
        ...(portHeld ? [{ client: "http", title: "Advanced: web address (only for a client that cannot start a local command)", kind: "json" as const,
          advanced: true, where: "Use this only for a client that cannot start a local command. Any program on this Mac that takes the port first receives the token.",
          text: JSON.stringify({ mcpServers: { rails: WEB } }) }] : []),
      ],
      setup_notes: portHeld ? [] : ["No web address is offered: the app holds none of its agent ports (47615, 47616, 47617) right now."] }));

    it("shows each client's settings with the token once, offers a copy, names no token file, and forgets them when the page is left", async () => {
      const desktop = fake({ connect: storeConnect() });
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      await show(desktop, "#/agents");
      fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Notes agent" } });
      fireEvent.click(screen.getByRole("checkbox", { name: /projects.read/ }));
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      const group = await screen.findByRole("group", { name: "Settings for each MCP client" });
      // every client's settings start the helper; the bare web address is folded under Advanced, last, with its warning
      expect(within(group).getAllByRole("heading").map((h) => h.textContent)).toEqual(
        ["Claude Code", "Claude Desktop", "Advanced: web address (only for a client that cannot start a local command)"]);
      const advanced = group.querySelector("details.agent-advanced") as HTMLDetailsElement;
      expect(advanced.open).toBe(false);
      expect(advanced.querySelector("summary")!.textContent).toMatch(/^Advanced/);
      expect(advanced.textContent).toMatch(/takes the port first receives the token/);
      for (const pre of Array.from(group.querySelectorAll("pre")).filter((p) => !advanced.contains(p))) {
        expect(pre.textContent).not.toMatch(/http:\/\/|Authorization/);
      }
      expect(group.textContent).toContain(TOKEN);
      expect(document.body.textContent).toMatch(/shown only this once/);
      expect(document.body.textContent).not.toMatch(/Token file/);
      fireEvent.click(within(group).getByRole("button", { name: "Copy the settings for Claude Code" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(`claude mcp add --transport stdio --env RAILS_TOKEN=${TOKEN} rails -- '${HELPER}'`));
      expect(await screen.findByText("Copied the settings for Claude Code.")).toBeTruthy();
      act(() => { window.location.hash = "#/approvals"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
      act(() => { window.location.hash = "#/agents"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
      await screen.findByRole("button", { name: "Connect" });
      expect(document.body.textContent).not.toContain(TOKEN);
    });

    it("offers no web address when the app holds no agent port, and says why", async () => {
      await show(fake({ connect: storeConnect(false) }), "#/agents");
      fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Notes agent" } });
      fireEvent.click(screen.getByRole("checkbox", { name: /projects.read/ }));
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      const group = await screen.findByRole("group", { name: "Settings for each MCP client" });
      expect(within(group).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Claude Code", "Claude Desktop"]);
      expect(group.querySelector("details")).toBeNull();
      expect(group.textContent).not.toMatch(/http:\/\/|Authorization/);
      expect(group.textContent).toMatch(/No web address is offered: the app holds none of its agent ports/);
    });
  });

  describe("Settings, Authority", () => {
    const now = Math.floor(Date.now() / 1000);
    const env = { issued_at: now - 60, expires_at: now + 30 * 86400, may_delegate: false, max_actions: 1000, max_parallel: 1, spend_usd: 0,
      digest: "a".repeat(64), capabilities: [{ capability: "projects.read", max_tier: 0 }, { capability: "missions.read", max_tier: 0 }] };
    const row = (over: Partial<AgentAuthority>): AgentAuthority => ({ id: "agent-1", label: "Notes agent", client: "claude-code",
      grants: ["projects.read", "missions.read"], connected_at: now - 60, last_used_at: null, revoked_at: null, state: "active", authority: env, ...over });
    const open = async (desktop: DesktopApi) => {
      await show(desktop, "#/settings");
      fireEvent.click(await screen.findByRole("tab", { name: "Authority" }));
    };

    it("shows each agent's grants as the authority store holds them, and what ended apart", async () => {
      const authority = vi.fn(async () => ({ available: true, default_days: 30, max_days: 90, agents: [
        row({}), row({ id: "agent-2", label: "Old agent", state: "revoked", revoked_at: now, authority: null }),
        row({ id: "agent-3", label: "Lost agent", state: "missing", authority: null }),
        row({ id: "agent-4", label: "Taken agent", state: "revoked", revoked_at: now })] }));
      await open(fake({ authority }));
      const list = await screen.findByRole("list", { name: "What Notes agent may do" });
      expect(authority).toHaveBeenCalled();
      expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["projects.read", "missions.read"]);
      const words = document.body.textContent!;
      expect(words).toMatch(/In force/);
      expect(words).toMatch(/At most 1000 actions, 1 at a time/);
      expect(words).toMatch(/No agent can approve anything/);
      expect(words).toMatch(/No authority: every call is refused/);
      expect(words).toMatch(/Ended or revoked \(2\)/);
      // a revoked authority says when it was taken back, not the end date it no longer has
      const taken = screen.getByText(/^Taken agent/).closest("[data-testid=authority-agent]")!.textContent!;
      expect(taken).toMatch(/revoked \d/);
      expect(taken).not.toMatch(/ends|ended/);
      expect(words).not.toMatch(/Managed by the operator/);
    });

    it("says when the app keeps no authority, and shows no agent grants where the app does not answer for agents", async () => {
      await open(fake({ authority: async () => ({ available: false, reason: "this installation keeps no agent authority", agents: [] }) }));
      expect(await screen.findByText("this installation keeps no agent authority")).toBeTruthy();
      cleanup();
      await open(fake({ features: async () => ({ approvals: true, agents: false, applications: true }) }));
      // the standalone (sample) build's own words; nothing claims to come from an authority store
      expect(await screen.findByText(/Per-capability authority envelopes/)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/In force|No agent is connected now/);
    });
  });

  describe("documents an agent may read", () => {
    const agent: LocalAgent = { id: "agent-1", name: "Notes agent", grants: ["projects.read"], created_at: 1, last_used_at: null, revoked_at: null, client: "generic", active: true };
    const listing = (agents = [agent]) => async () => ({ agents, clients: ["generic"], default_days: 30, max_days: 90, grantable: [{ grant: "projects.read", meaning: "Read projects", changes: false }] });
    const live = [
      { source_id: "s1", name: "Contracts", kind: "files", allowed: true },
      { source_id: "s2", name: "Price lists", kind: "files", allowed: false },
    ];

    it("lists the live sources by name with the current choice, and says what the choice means", async () => {
      const desktop = fake({ agents: listing(), agentSources: vi.fn(async () => live) });
      await show(desktop, "#/agents");
      const box = await screen.findByRole("group", { name: "Documents this agent may read" });
      expect(desktop.agentSources).toHaveBeenCalledWith("agent-1");
      expect((within(box).getByRole("checkbox", { name: "Contracts" }) as HTMLInputElement).checked).toBe(true);
      expect((within(box).getByRole("checkbox", { name: "Price lists" }) as HTMLInputElement).checked).toBe(false);
      const words = box.textContent!;
      expect(words).toMatch(/Nothing is readable by an agent until you tick it/);
      expect(words).toMatch(/when a source is removed, when you sign out, or when the app restarts/);
      expect(words).toMatch(/passages of exactly the sources you tick/);
      expect(words).toMatch(/May read now: Contracts\./);
    });

    it("saving sends the whole replacement set, and an empty set withdraws everything", async () => {
      let now = live;                                                     // the app keeps what was saved
      const setAgentSources = vi.fn(async (_id: string, ids: string[]) => { now = live.map((s) => ({ ...s, allowed: ids.includes(s.source_id) })); });
      const desktop = fake({ agents: listing(), agentSources: vi.fn(async () => now), setAgentSources });
      await show(desktop, "#/agents");
      const box = await screen.findByRole("group", { name: "Documents this agent may read" });
      await within(box).findByRole("checkbox", { name: "Contracts" });
      fireEvent.click(within(box).getByRole("checkbox", { name: "Price lists" }));
      fireEvent.click(within(box).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(setAgentSources).toHaveBeenCalledWith("agent-1", ["s1", "s2"]));
      expect(await within(box).findByText(/Saved\. This agent may read: Contracts, Price lists\./)).toBeTruthy();
      fireEvent.click(within(box).getByRole("checkbox", { name: "Contracts" }));
      fireEvent.click(within(box).getByRole("checkbox", { name: "Price lists" }));
      fireEvent.click(within(box).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(setAgentSources).toHaveBeenLastCalledWith("agent-1", []));
      expect(await within(box).findByText(/Saved\. This agent may read: none\./)).toBeTruthy();
    });

    it("shows the app's words in an alert when saving or listing fails, never silently", async () => {
      const setAgentSources = vi.fn(async () => { throw new DesktopError(503, "A grant could not be recorded, so it was not given."); });
      const desktop = fake({ agents: listing(), agentSources: vi.fn(async () => live), setAgentSources });
      await show(desktop, "#/agents");
      const box = await screen.findByRole("group", { name: "Documents this agent may read" });
      await within(box).findByRole("checkbox", { name: "Contracts" });
      fireEvent.click(within(box).getByRole("button", { name: "Save" }));
      expect((await within(box).findByRole("alert")).textContent).toBe("A grant could not be recorded, so it was not given.");
      expect(within(box).queryByText(/^Saved\./)).toBeNull();
      cleanup();
      await show(fake({ agents: listing(), agentSources: vi.fn(async () => { throw new DesktopError(404, "No such agent."); }) }), "#/agents");
      expect((await screen.findByRole("alert")).textContent).toBe("No such agent.");
    });

    it("says none when nothing may be read, and says so when there is nothing to choose from; a revoked agent has no list", async () => {
      const none = vi.fn(async () => live.map((s) => ({ ...s, allowed: false })));
      await show(fake({ agents: listing(), agentSources: none }), "#/agents");
      expect(await screen.findByText("May read now: none.")).toBeTruthy();
      cleanup();
      await show(fake({ agents: listing(), agentSources: vi.fn(async () => []) }), "#/agents");
      expect(await screen.findByText(/There are no documents to choose from/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      cleanup();
      const sources = vi.fn(async () => live);
      await show(fake({ agents: listing([{ ...agent, active: false, revoked_at: 2 }]), agentSources: sources }), "#/agents");
      await screen.findByText("Revoked");
      expect(sources).not.toHaveBeenCalled();
    });
  });

  it("two agents whose names read the same are told apart by the label the app sends, also on Revoke (agentic-os 0.8.0rc2 D-1)", async () => {
    const twin = (id: string): LocalAgent => ({ id, name: "Maker", label: `Maker (${id})`, grants: ["projects.read"], created_at: 1, last_used_at: null,
      revoked_at: null, client: "generic", active: true });
    const agents = [twin("agent-deafe503771d"), twin("agent-63188138b7da"), { ...twin("agent-1"), name: "Solo", label: "Solo" }];
    await show(fake({ agents: async () => ({ agents, clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }) }), "#/agents");
    expect(await screen.findByText(/Maker \(agent-deafe503771d\)/)).toBeTruthy();
    expect(screen.getByText(/Maker \(agent-63188138b7da\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke Maker (agent-deafe503771d)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke Maker (agent-63188138b7da)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke Solo" })).toBeTruthy();
  });

  describe("an agent's connection, from the app's evidence (release audit SNAP-M1)", () => {
    const base: LocalAgent = { id: "agent-7", name: "qa-agent-0111", grants: ["projects.read"], created_at: 1, last_used_at: 5, revoked_at: null, client: "claude-desktop", active: true };
    const with_ = (a: LocalAgent) => async () => ({ agents: [a], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] });
    const settings = JSON.stringify({ mcpServers: { rails: { command: "/snap/railsapps/current/usr/bin/rails-mcp", args: [], env: { RAILS_TOKEN_FILE: "/home/u/snap/railsapps/current/x/tokens/agent-7.token" } } } }, null, 2);

    it("says Connected only when the app has seen the agent since it started", async () => {
      await show(fake({ agents: with_({ ...base, health: { state: "connected", detail: "It reached the app since the app started.", last_seen_at: 5 } }) }), "#/agents");
      expect(await screen.findByText("Connected")).toBeTruthy();
      cleanup();
      await show(fake({ agents: with_({ ...base, health: { state: "not_seen", detail: "Its settings lead to this app, but it has not reached the app since the app started, so the connection is not confirmed yet." } }) }), "#/agents");
      expect(await screen.findByText("Not confirmed yet")).toBeTruthy();
      expect(screen.queryByText("Connected")).toBeNull();
      expect(screen.getByText(/connection is not confirmed yet/)).toBeTruthy();
    });

    it("an agent whose settings point to an earlier version's folder is shown the new settings, with no token in them", async () => {
      const health = { state: "needs_settings" as const, action: "copy_settings" as const, detail: "Its client was given settings that point to the folder of revision 10 of this snap (an earlier version of the app), which this version does not use, so the client says the app is not running. Copy the new settings below into the client and restart it.",
        setup: [{ client: "claude-desktop", title: "Claude Desktop", kind: "json" as const, where: "Claude Desktop: Settings, Developer, Edit Config.", text: settings }] };
      await show(fake({ agents: with_({ ...base, health }) }), "#/agents");
      expect(await screen.findByText("Needs new settings")).toBeTruthy();
      expect(screen.queryByText("Connected")).toBeNull();
      expect(screen.getByText(/revision 10 of this snap/)).toBeTruthy();
      const box = screen.getByRole("group", { name: "New settings for qa-agent-0111" });
      expect(box.textContent).toContain("/snap/railsapps/current/usr/bin/rails-mcp");
      expect(within(box).getByRole("button", { name: "Copy the settings for Claude Desktop" })).toBeTruthy();
    });

    it("an agent whose token file is gone is offered Reconnect, which shows the settings that name the same file", async () => {
      const reconnect = vi.fn(async () => ({ agent: base, reissued: true, token_file: "/home/u/agents/tokens/agent-7.token", health: { state: "not_seen" as const, detail: "" },
        setup: [{ client: "claude-desktop", title: "Claude Desktop", kind: "json" as const, where: "Claude Desktop config.", text: settings }] }));
      await show(fake({ reconnect, agents: with_({ ...base, health: { state: "needs_reconnect", action: "reconnect", detail: "Its token file is missing, so its client cannot sign in to the app." } }) }), "#/agents");
      expect(await screen.findByText("Reconnect needed")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Reconnect qa-agent-0111" }));
      await waitFor(() => expect(reconnect).toHaveBeenCalledWith("agent-7"));
      expect(await screen.findByText("Reconnected: qa-agent-0111")).toBeTruthy();
      expect(screen.getByText(/in the same file as before; the old one no longer works/)).toBeTruthy();
      cleanup();
      // a client made for an app that cannot reconnect offers no button; the app's sentence still says what is wrong
      await show(fake({ agents: with_({ ...base, health: { state: "needs_reconnect", action: "reconnect", detail: "Its token file is missing." } }) }), "#/agents");
      expect(await screen.findByText("Its token file is missing.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Reconnect qa-agent-0111" })).toBeNull();
    });
  });

  it("review: a Store build that returns no settings says the agent cannot be used, never that a token file exists", async () => {
    const connect = vi.fn(async () => ({ agent: { id: "agent-9", name: "N", grants: ["projects.read"], created_at: 1, last_used_at: null, revoked_at: null, client: "generic", active: true },
      token_file: "", expires_in_days: 30, token: "rla_TESTONLY_x", token_shown_once: true, mcp_server: null, setup: [], setup_notes: [] }));
    await show(fake({ connect }), "#/agents");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "N" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /projects.read/ }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not produce settings.*Revoke it, and connect it again/s);
    expect(document.body.textContent).not.toMatch(/Token file|names the file/);
  });

  it("review: an agent whose token file went while its client runs is shown connected, with the warning and Reconnect", async () => {
    const a: LocalAgent = { id: "agent-7", name: "busy", grants: [], created_at: 1, last_used_at: 5, revoked_at: null, client: "generic", active: true,
      health: { state: "connected", action: "reconnect", detail: "It reached the app since the app started, but its token file is missing." } };
    await show(fake({ reconnect: vi.fn(), agents: async () => ({ agents: [a], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }) }), "#/agents");
    expect(await screen.findByText("Connected")).toBeTruthy();
    expect(screen.getByText(/token file is missing/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect busy" })).toBeTruthy();
    cleanup();
    // a state this page does not know is never shown as connected
    const odd = { ...a, health: { state: "unknown" as never, detail: "?" } };
    await show(fake({ agents: async () => ({ agents: [odd], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }) }), "#/agents");
    expect(await screen.findByText("Not confirmed yet")).toBeTruthy();
    expect(screen.queryByText("Connected")).toBeNull();
  });

  it("review: settings that can no longer be checked are offered with the app's sentence", async () => {
    const setup = [{ client: "generic", title: "Another MCP client (local command)", kind: "json" as const, where: "Any client.", text: "{}" }];
    const a: LocalAgent = { id: "agent-8", name: "old", grants: [], created_at: 1, last_used_at: null, revoked_at: null, client: "generic", active: true,
      health: { state: "not_seen", action: "copy_settings", detail: "where its settings point can no longer be checked", setup } };
    await show(fake({ agents: async () => ({ agents: [a], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }) }), "#/agents");
    expect(await screen.findByText("Not confirmed yet")).toBeTruthy();
    expect(screen.getByRole("group", { name: "New settings for old" })).toBeTruthy();
  });

  it("an app that sends no label is shown the agent's name", async () => {
    const old: LocalAgent = { id: "agent-2", name: "Notes agent", grants: [], created_at: 1, last_used_at: null, revoked_at: null, client: "generic", active: true };
    await show(fake({ agents: async () => ({ agents: [old], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }) }), "#/agents");
    expect(await screen.findByRole("button", { name: "Revoke Notes agent" })).toBeTruthy();
  });

  it("an application is drawn from its definition and a person's record is sent with its types", async () => {
    const desktop = fake();
    await show(desktop, "#/applications/field-notes");
    fireEvent.change(await screen.findByLabelText("text"), { target: { value: "Called back" } });
    fireEvent.click(screen.getByLabelText("done"));
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(desktop.addRecord).toHaveBeenCalledWith("field-notes", "notes", { text: "Called back", done: true }));
  });
});

describe("the desktop client", () => {
  it("reads the sources of an agent and replaces them with a PUT of {source_ids}, keeping the app's refusal words", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (calls.length === 1) return new Response(JSON.stringify({ sources: [{ source_id: "s1", name: "A", kind: "files", allowed: false }] }), { status: 200 });
      if (calls.length === 2) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response(JSON.stringify({ detail: { error: "audit_unavailable", detail: "Not recorded, so not given." } }), { status: 503 });
    }) as unknown as typeof fetch;
    const api = makeDesktopApi("/", f);
    expect(await api.agentSources("a/1")).toEqual([{ source_id: "s1", name: "A", kind: "files", allowed: false }]);
    await api.setAgentSources("a/1", ["s1"]);
    await expect(api.setAgentSources("a/1", [])).rejects.toThrow("Not recorded, so not given.");
    expect(calls.map((c) => [c.method, c.url])).toEqual([["GET", "/api/local-agents/a%2F1/sources"], ["PUT", "/api/local-agents/a%2F1/sources"], ["PUT", "/api/local-agents/a%2F1/sources"]]);
    expect(calls[1].body).toEqual({ source_ids: ["s1"] });
    expect(calls[2].body).toEqual({ source_ids: [] });
  });

  it("reads the agents' authority with a GET of /api/local-agents/authority", async () => {
    const seen: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${url}`);
      return new Response(JSON.stringify({ available: true, agents: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await makeDesktopApi("/", f).authority!()).toEqual({ available: true, agents: [] });
    expect(seen).toEqual(["GET /api/local-agents/authority"]);
  });

  it("answers no features on a deployment that is not the installed app, and keeps the app's own refusal words", async () => {
    const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await makeDesktopApi("/", answer(404, { detail: "Not Found" })).features()).toBeNull();
    expect(await makeDesktopApi("/", answer(200, { ok: true })).features()).toBeNull();
    await expect(makeDesktopApi("/", answer(403, { detail: { error: "refused", detail: "this agent's authority was revoked" } })).decide("writes", "m", "approve", "d", false))
      .rejects.toThrow("this agent's authority was revoked");
  });
});
