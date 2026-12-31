import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockDataClient, type DataClient } from "./data/client";
import { makeDesktopApi } from "./data/desktop";
import { makeContextApi } from "./data/context";
import { Sidekick } from "./components/Sidekick";
import { resetDeployment, setDeployment } from "./data/deployment";
import { Overview } from "./views/Overview";
import { SetupChecklist, readSetup } from "./components/SetupChecklist";
import { OVERVIEW } from "./data/mock";
import type { RuntimeModel } from "./data/types";

// The installed app's "Your context" screens and the Sidekick panel's new reply fields, against a router that stands in
// for the app's routes (mocked fetch, as in Desktop.test.tsx). Every request is recorded so bodies can be asserted.
class Fail { constructor(public status: number, public error: string, public detail: string, public alt = false) {} }
interface Call { method: string; path: string; search: string; body: any }

const DECL = {
  capabilities: [{
    capability_id: "invoice_followup", title: "Invoice follow-ups", summary: "What happens after an invoice goes out.", terms: [], keys: [
      { key: "followup.owner", role: "preference", type: "string", description: "Who owns the follow-up", scopes: ["global", "app", "workflow"], default: "Me", choices: null, effect: "" },
      { key: "followup.days", role: "preference", type: "integer", description: "Days until it is due", scopes: ["global", "workflow"], default: 14, choices: null, minimum: 1, maximum: 90, effect: "" },
      { key: "followup.tone", role: "preference", type: "string", description: "How the message sounds", scopes: ["global", "app", "workflow"], choices: ["friendly", "formal"], effect: "" },
      { key: "followup.max_amount", role: "constraint", type: "integer", description: "Never propose a follow-up above", scopes: ["workflow"], choices: null, minimum: 0, maximum: 1000000, restrictive: true, effect: "Bigger invoices are left for you." },
      { key: "followup.rules", role: "convention", type: "object", description: "Your own workflows", scopes: ["global"], choices: null, effect: "" },
    ],
  }],
  applications: [
    { id: "invoices", name: "Invoices", collections: [{ name: "invoices", fields: [
      { name: "status", type: "choice", required: true, choices: ["sent", "paid", "overdue"] }, { name: "amount", type: "number", required: false, choices: null }, { name: "customer", type: "text", required: false, choices: null }] }] },
    { id: "tasks", name: "Tasks", collections: [{ name: "tasks", fields: [
      { name: "title", type: "text", required: true, choices: null }, { name: "owner", type: "text", required: false, choices: null }, { name: "due", type: "date", required: false, choices: null }] }] },
  ],
  kinds: ["preference", "rule", "convention", "objective", "term", "note"], scopes: ["global", "app", "workflow"],
};

const entry = (id: string, over: Record<string, unknown>) => ({ id, kind: "preference", level: "global", ref: "", key: "", value: null, text: "", enabled: true, source: "user", created: 1, updated: 1, version: 1, ...over });
const ENTRIES = () => [
  entry("e1", { key: "followup.owner", value: "Dana" }),
  entry("e2", { key: "followup.days", value: 21, level: "workflow", ref: "invoice_followup" }),
  entry("e3", { kind: "rule", key: "followup.max_amount", value: 5000, level: "workflow", ref: "invoice_followup" }),
  entry("e4", { kind: "term", key: "net 30", value: "pay within 30 days", level: "app", ref: "invoices" }),
  entry("e5", { kind: "note", text: "Dana is away in August" }),
  entry("e6", { kind: "convention", key: "followup.rules", value: { id: "chase", title: "Chase overdue", when: { app: "invoices", collection: "invoices", field: "status", equals: "overdue" }, then: [{ app: "tasks", collection: "tasks", values: { title: "Call {customer}" } }] } }),
  entry("e7", { kind: "objective", text: "Get paid inside 30 days" }),
];
const stateOf = (entries: any[], over: Record<string, unknown> = {}) => ({
  state: "ok", detail: "", revision: 1, entries, by_kind: {}, limit: 200, location: "/Users/someone/.rails/context.json",
  storage_note: "Your context is kept on this computer only.", conflicts: [], ...over,
});
const EGRESS = () => ({ state: "ok", endpoints: [], environment: [], local_only: true, note: "", categories: {
  question: "The question you ask", context: "What you told Sidekick about how you work", knowledge: "Passages from your documents", app_state: "Records from your applications" } });

function world(over: { features?: Record<string, boolean>; state?: any; egress?: any } = {}) {
  const w = {
    calls: [] as Call[],
    features: { approvals: false, agents: false, applications: false, context: true, ...over.features } as Record<string, boolean>,
    state: over.state ?? stateOf(ENTRIES()),
    egress: over.egress ?? EGRESS(),
    handlers: {} as Record<string, (body: any, url: URL) => unknown>,
    on(route: string, f: (body: any, url: URL) => unknown) { w.handlers[route] = f; },
    count(prefix: string) { return w.calls.filter((c) => c.path.startsWith(prefix)).length; },
    to(route: string) { return w.calls.filter((c) => `${c.method} ${c.path}` === route); },
  };
  const defaults: Record<string, (b: any, u: URL) => unknown> = {
    "GET /api/desktop": () => w.features,
    "GET /api/approvals": () => ({ waiting: [], recent: [], problems: [] }),
    // the real shapes: the header carries only counts; the list and the clashes are at /entries
    "GET /api/context/state": () => ({ ...w.state, entries: w.state.entries.length, conflicts: w.state.conflicts.length }),
    "GET /api/context/entries": () => ({ state: { state: w.state.state, detail: w.state.detail }, entries: w.state.entries, conflicts: w.state.conflicts }),
    "GET /api/context/declarations": () => DECL,
    "GET /api/model-egress": () => w.egress,
    "GET /api/context/locations": () => ({ locations: [], note: "" }),
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://app.local");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    w.calls.push({ method, path: url.pathname, search: url.search, body });
    let h = w.handlers[`${method} ${url.pathname}`] ?? defaults[`${method} ${url.pathname}`];
    if (!h) {
      const en = /^\/api\/context\/entries\/([^/]+)(\/enabled)?$/.exec(url.pathname);
      if (en) {
        const e = w.state.entries.find((x: any) => x.id === decodeURIComponent(en[1]));
        if (method === "POST" && en[2]) h = () => { e.enabled = body.enabled; return { entry: e }; };
        if (method === "DELETE") h = () => { w.state.entries = w.state.entries.filter((x: any) => x !== e); return { deleted: true }; };
        if (method === "PUT") h = () => { Object.assign(e, body, { version: e.version + 1 }); return { entry: e }; };
      }
      if (method === "POST" && url.pathname === "/api/context/entries") h = () => { const e = entry(`n${w.state.entries.length + 1}`, body); w.state.entries.push(e); return { entry: e, declared_by: ["invoice_followup"], conflicts: [] }; };
    }
    if (!h) return new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 });
    const out = h(body, url);
    // `alt` is the other shape the app uses for a refusal: {code, message}
    if (out instanceof Fail) return new Response(JSON.stringify({ detail: out.alt ? { code: out.error, message: out.detail } : { error: out.error, detail: out.detail } }), { status: out.status });
    return new Response(JSON.stringify(out), { status: 200 });
  });
  return { w, fetchMock: fetchMock as unknown as typeof fetch };
}

const show = async (desktop: ReturnType<typeof makeDesktopApi> | null, hash = "#/context", client: DataClient = new MockDataClient()) => {
  window.location.hash = hash;
  render(<App client={client} desktop={desktop} />);
  await act(async () => { await Promise.resolve(); });
};
const open = async (w: ReturnType<typeof world>, hash = "#/context", client?: DataClient) => {
  await show(makeDesktopApi("/", w.fetchMock), hash, client);
  await screen.findByRole("heading", { level: 1, name: "Your context" });
};
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
// Settings › Models: the one model screen of the installed app
const openModels = async (w: ReturnType<typeof world>) => {
  await show(makeDesktopApi("/", w.fetchMock), "#/settings/models");
  await screen.findByRole("form", { name: "Authorize a model address" });
};
const nav = () => screen.getByRole("navigation", { name: "Primary" });
const last = (w: ReturnType<typeof world>, route: string) => { const c = w.w.to(route); return c[c.length - 1]; };

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the screen is offered only where the app says so", () => {
  it("an installed app without the flag, and a hosted page, show no new entry and make no new request", async () => {
    const w = world({ features: { approvals: true, agents: true, applications: true, context: false } });
    await show(makeDesktopApi("/", w.fetchMock), "#/today");
    await waitFor(() => expect(within(nav()).getByRole("button", { name: /Approvals/ })).toBeTruthy());
    expect(within(nav()).queryByRole("button", { name: /Your context/ })).toBeNull();
    cleanup();
    await show(makeDesktopApi("/", w.fetchMock), "#/context");
    expect(await screen.findByText("This screen is part of the installed app.")).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    const asked = w.w.calls.map((c) => c.path);
    expect(asked.some((p) => p.startsWith("/api/context") || p.startsWith("/api/model-egress") || p.startsWith("/api/workflows"))).toBe(false);
    cleanup();
    await show(null, "#/context");
    expect(within(nav()).queryByRole("button", { name: /Your context/ })).toBeNull();
    expect(screen.getByText("This screen is part of the installed app.")).toBeTruthy();
  });

  it("an installed app with the flag offers it beside Approvals, Agents and Applications", async () => {
    const w = world({ features: { approvals: true, agents: true, applications: true, context: true } });
    await open(w, "#/today").catch(() => {});
    expect(await within(nav()).findByRole("button", { name: "Your context" })).toBeTruthy();
  });
});

describe("what Sidekick knows", () => {
  it("is grouped by kind, in plain words, with the reach of each entry", async () => {
    const w = world();
    await open(w);
    for (const h of ["Preferences", "Rules", "Workflows you defined", "Objectives", "Your words", "Notes"]) expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    expect(screen.getByText("Who owns the follow-up")).toBeTruthy();
    expect(screen.getByText("“net 30” means “pay within 30 days”")).toBeTruthy();
    expect(screen.getByText("In the Invoices application")).toBeTruthy();
    expect(screen.getAllByText(/^Everywhere/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/In the workflow “Invoice follow-ups”/).length).toBeGreaterThan(0);
    expect(screen.getByText(/What it does: Bigger invoices are left for you/)).toBeTruthy();
    expect(screen.getByText(/Your context is kept on this computer only/)).toBeTruthy();
    expect(screen.getByText("/Users/someone/.rails/context.json")).toBeTruthy();
    const text = document.body.textContent ?? "";
    for (const jargon of ["followup.owner", "invoice_followup", "capability id", "e1"]) expect(text).not.toContain(jargon);
  });

  it("switches an entry on and off, and deletes with an inline confirmation (no browser dialog)", async () => {
    const w = world();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await open(w);
    const sw = screen.getByRole("switch", { name: "Use: Who owns the follow-up" }) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    fireEvent.click(sw);
    await waitFor(() => expect(last(w, "POST /api/context/entries/e1/enabled")?.body).toEqual({ enabled: false }));
    await waitFor(() => expect((screen.getByRole("switch", { name: "Use: Who owns the follow-up" }) as HTMLInputElement).checked).toBe(false));
    expect(screen.getAllByText("Off").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Delete: Dana is away in August" }));
    expect(w.w.to("DELETE /api/context/entries/e5")).toHaveLength(0);                    // asked first
    fireEvent.click(screen.getByRole("button", { name: "Delete now" }));
    await waitFor(() => expect(w.w.to("DELETE /api/context/entries/e5")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("Dana is away in August")).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows clashing entries side by side and keeps one by switching the others off", async () => {
    const entries = [...ENTRIES(), entry("e8", { key: "followup.owner", value: "Sam" })];
    const w = world({ state: stateOf(entries, { conflicts: [{ kind: "preference", level: "global", ref: "", key: "followup.owner", entry_ids: ["e1", "e8"] }] }) });
    await open(w);
    const banner = screen.getByRole("region", { name: "Entries that disagree" });
    expect(within(banner).getByText("Dana")).toBeTruthy();
    expect(within(banner).getByText("Sam")).toBeTruthy();
    expect(within(banner).getAllByRole("button", { name: /^Keep this one/ })).toHaveLength(2);
    fireEvent.click(within(banner).getByRole("button", { name: /Keep this one: Who owns the follow-up Sam/ }));
    await waitFor(() => expect(w.w.to("POST /api/context/entries/e1/enabled")).toHaveLength(1));
    expect(last(w, "POST /api/context/entries/e1/enabled").body).toEqual({ enabled: false });
    expect(w.w.to("POST /api/context/entries/e8/enabled")).toHaveLength(0);
  });

  it("an unusable store says so, disables every edit control, and starts again only after a confirmation", async () => {
    const w = world({ state: stateOf([], { state: "corrupt", detail: "The file ended in the middle." }) });
    w.w.on("POST /api/context/recover", () => { w.w.state = stateOf([]); return { recovered: true }; });
    await open(w);
    expect(screen.getByText(/Your saved context is damaged/)).toBeTruthy();
    expect(screen.getByText("The file ended in the middle.")).toBeTruthy();
    tab("Add or edit");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    tab("Workflows you define");
    expect((screen.getByRole("button", { name: "Save workflow" }) as HTMLButtonElement).disabled).toBe(true);
    tab("Remove everything");
    expect((screen.getByLabelText(/To confirm, type/) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(w.w.to("POST /api/context/recover")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, start again" }));
    await waitFor(() => expect(w.w.to("POST /api/context/recover")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/Your saved context is damaged/)).toBeNull());
  });

  it("controls are disabled for a newer version too, and the list's own switches cannot be used", async () => {
    const w = world({ state: stateOf(ENTRIES(), { state: "newer_version", detail: "" }) });
    await open(w);
    expect(screen.getByText(/written by a newer version/)).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Use: Who owns the follow-up" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Edit: Who owns the follow-up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Delete: Who owns the follow-up" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("adding and changing an entry", () => {
  it("is built from the declarations, offers only the reach a setting allows, and sends what was typed", async () => {
    const w = world();
    w.w.on("POST /api/context/entries", (b) => { const e = entry("n9", b); w.w.state.entries.push(e); return { entry: e, declared_by: [], conflicts: [], warning: "No workflow uses this key yet, so it changes nothing for now." }; });
    await open(w);
    tab("Add or edit");
    expect(screen.getByRole("option", { name: "Invoice follow-ups" })).toBeTruthy();
    const days = screen.getByLabelText(/^Days until it is due/) as HTMLInputElement;
    // nothing filled in yet: every reach any setting allows is offered
    expect(screen.getByRole("radio", { name: "One application" })).toBeTruthy();
    fireEvent.change(days, { target: { value: "30" } });
    expect(screen.getByRole("radio", { name: "Everywhere" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "One application" })).toBeNull();            // days may not be set per application
    fireEvent.change(screen.getByLabelText(/^Never propose a follow-up above/), { target: { value: "2000" } });
    expect(screen.queryByRole("radio", { name: "Everywhere" })).toBeNull();                  // the rule is for one workflow only
    expect(screen.getByRole("radio", { name: "This workflow only" })).toBeTruthy();
    expect(screen.getByText(/What it does: Bigger invoices are left for you/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Never propose a follow-up above/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("radio", { name: "This workflow only" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(w.w.to("POST /api/context/entries")).toHaveLength(1));
    expect(w.w.to("POST /api/context/entries")[0].body).toEqual({ kind: "preference", level: "workflow", ref: "invoice_followup", key: "followup.days", value: 30 });
    expect(await screen.findByText(/No workflow uses this key yet/)).toBeTruthy();
  });

  it("sends a rule as a rule and a choice as the choice", async () => {
    const w = world();
    await open(w);
    tab("Add or edit");
    fireEvent.change(screen.getByLabelText(/^How the message sounds/), { target: { value: "formal" } });
    fireEvent.change(screen.getByLabelText(/^Never propose a follow-up above/), { target: { value: "750" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(w.w.to("POST /api/context/entries")).toHaveLength(2));
    const bodies = w.w.to("POST /api/context/entries").map((c) => c.body);
    expect(bodies).toContainEqual({ kind: "preference", level: "workflow", ref: "invoice_followup", key: "followup.tone", value: "formal" });
    expect(bodies).toContainEqual({ kind: "rule", level: "workflow", ref: "invoice_followup", key: "followup.max_amount", value: 750 });
  });

  it("refuses a number outside the declared range before asking the app", async () => {
    const w = world();
    await open(w);
    tab("Add or edit");
    fireEvent.change(screen.getByLabelText(/^Days until it is due/), { target: { value: "400" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter 90 or less.")).toBeTruthy();
    expect(w.w.to("POST /api/context/entries")).toHaveLength(0);
  });

  it("says in plain words why the app refused", async () => {
    const w = world();
    const refuse = (error: string, detail = "server words") => w.w.on("POST /api/context/entries", () => new Fail(422, error, detail));
    await open(w);
    tab("Add or edit");
    const owner = () => screen.getByLabelText(/^Who owns the follow-up/);
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
    refuse("reserved_key"); fireEvent.change(owner(), { target: { value: "x" } }); save();
    expect(await screen.findByText("Context shapes what is suggested; it cannot change approvals, permissions, policy, sending of data or passwords.")).toBeTruthy();
    refuse("secret_detected"); save();
    expect(await screen.findByText("This looks like a password or key. Keep those in your credential store; write only its name here.")).toBeTruthy();
    refuse("bad_key"); save();
    expect(await screen.findByText(/Sidekick does not know that setting/)).toBeTruthy();
    refuse("bad_value", "That value is too long for this setting."); save();
    expect(await screen.findByText("That value is too long for this setting.")).toBeTruthy();
  });

  it("offers a word of your own only the reaches that make sense, says why, and shows the app's refusal", async () => {
    const w = world();
    await open(w);
    tab("Add or edit");
    // a setting may still be given to one application
    expect(screen.getByRole("radio", { name: "One application" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^What would you like to customise/), { target: { value: "term" } });
    const reach = screen.getByRole("group", { name: "Where should this apply?" });
    expect(within(reach).getAllByRole("radio").map((r) => (r.parentElement?.textContent ?? "").trim())).toEqual(["Everywhere", "This workflow only"]);
    expect(within(reach).queryByRole("radio", { name: "One application" })).toBeNull();
    expect(screen.getByText(/belong to no single application/)).toBeTruthy();
    w.w.on("POST /api/context/entries", () => new Fail(422, "bad_scope", "A word cannot be limited to one application.", true));
    fireEvent.change(screen.getByLabelText("Your word"), { target: { value: "net 30" } });
    fireEvent.change(screen.getByLabelText("What it means"), { target: { value: "pay within 30 days" } });
    fireEvent.click(within(reach).getByRole("radio", { name: "This workflow only" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("A word cannot be limited to one application.")).toBeTruthy();
    expect(last(w, "POST /api/context/entries").body).toMatchObject({ kind: "term", level: "workflow", key: "net 30" });
  });

  it("says what cannot be set when the app declares it, on both tabs where something is set", async () => {
    const note = "Limits apply to a whole application; to differ for one project, define a workflow whose trigger names that project.";
    const w = world();
    const decl = { ...DECL, unsupported: [{ what: "limits_per_project", words: note }] };
    w.w.on("GET /api/context/declarations", () => decl);
    await open(w);
    expect(screen.queryByText(note)).toBeNull();                                   // not on the list of what Sidekick knows
    tab("Add or edit");
    expect(screen.getByText(note)).toBeTruthy();
    tab("Workflows you define");
    expect(await screen.findByText(note)).toBeTruthy();
    cleanup();
    const plain = world();
    await open(plain);
    tab("Add or edit");
    expect(screen.queryByRole("note", { name: "What cannot be set here" })).toBeNull();
  });

  it("changes an entry with the version it was opened at, and asks for a reload when it is stale", async () => {
    const w = world();
    await open(w);
    fireEvent.click(screen.getByRole("button", { name: "Edit: Days until it is due" }));
    const days = await screen.findByLabelText(/^Days until it is due/) as HTMLInputElement;
    expect(days.value).toBe("21");
    fireEvent.change(days, { target: { value: "30" } });
    w.w.on("PUT /api/context/entries/e2", () => new Fail(409, "stale", "changed"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/changed somewhere else since you opened it/)).toBeTruthy();
    expect(last(w, "PUT /api/context/entries/e2").body).toEqual({ version: 1, value: 30 });
    delete w.w.handlers["PUT /api/context/entries/e2"];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Saved.")).toBeTruthy());
  });

  it("adds the person's own words and a note", async () => {
    const w = world();
    await open(w);
    tab("Add or edit");
    fireEvent.change(screen.getByLabelText(/^What would you like to customise/), { target: { value: "term" } });
    fireEvent.change(screen.getByLabelText(/^Your word/), { target: { value: "PO" } });
    fireEvent.change(screen.getByLabelText(/^What it means/), { target: { value: "purchase order" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(w.w.to("POST /api/context/entries")).toHaveLength(1));
    expect(w.w.to("POST /api/context/entries")[0].body).toEqual({ kind: "term", level: "global", ref: "", key: "PO", value: "purchase order" });
  });

  it("a link to an entry opens its edit form", async () => {
    const w = world();
    await open(w, "#/context/e2");
    expect(((await screen.findByLabelText(/^Days until it is due/)) as HTMLInputElement).value).toBe("21");
  });
});

describe("workflows you define", () => {
  const pick = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  async function fillRule() {
    tab("Workflows you define");
    fireEvent.change(screen.getByLabelText(/^Name of the workflow/), { target: { value: "Chase unpaid invoice" } });
    pick(/^In this application/, "invoices");
    pick(/^A new or changed item in this list/, "invoices");
    pick(/^Where this field/, "status");
    pick(/^is/, "overdue");
    pick("Step 1: application", "tasks");
    pick("Step 1: list", "tasks");
  }

  it("builds exactly the documented rule from a form, with placeholders from chips", async () => {
    const w = world();
    await open(w);
    await fillRule();
    expect(screen.getByRole("option", { name: "overdue" })).toBeTruthy();                   // a select, because the field has choices
    const title = screen.getByLabelText(/^Step 1: Title/) as HTMLInputElement;
    act(() => title.focus());
    fireEvent.change(title, { target: { value: "Chase " } });
    fireEvent.click(screen.getByRole("button", { name: "Step 1: insert customer" }));
    expect(title.value).toBe("Chase {customer}");
    const owner = screen.getByLabelText(/^Step 1: Owner/) as HTMLInputElement;
    act(() => owner.focus());
    fireEvent.click(screen.getByRole("button", { name: "Step 1: insert Owner" }));
    expect(owner.value).toBe("{owner}");
    const due = screen.getByLabelText(/^Step 1: Due/) as HTMLInputElement;
    act(() => due.focus());
    fireEvent.click(screen.getByRole("button", { name: "Step 1: insert Due date" }));
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    await waitFor(() => expect(w.w.to("POST /api/context/entries")).toHaveLength(1));
    expect(w.w.to("POST /api/context/entries")[0].body).toEqual({
      kind: "convention", key: "followup.rules",
      value: {
        id: "chase-unpaid-invoice", title: "Chase unpaid invoice",
        when: { app: "invoices", collection: "invoices", field: "status", equals: "overdue" },
        then: [{ app: "tasks", collection: "tasks", values: { title: "Chase {customer}", owner: "{owner}", due: "{due}" } }],
      },
    });
  });

  it("checks the rule before saving and shows the app's own words when it refuses one", async () => {
    const w = world();
    await open(w);
    tab("Workflows you define");
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    expect(await screen.findByText("Give the workflow a name.")).toBeTruthy();
    expect(w.w.to("POST /api/context/entries")).toHaveLength(0);
    await fillRule();
    fireEvent.change(screen.getByLabelText(/^Step 1: Title/), { target: { value: "Call {nobody}" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    expect(await screen.findByText(/\{nobody\} is not something Sidekick can fill in/)).toBeTruthy();
    expect(w.w.to("POST /api/context/entries")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/^Step 1: Title/), { target: { value: "Call" } });
    w.w.on("POST /api/context/entries", () => new Fail(422, "bad_rule", "A step writes to a list this application does not have."));
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    expect(await screen.findByText("A step writes to a list this application does not have.")).toBeTruthy();
  });

  it("allows one to five steps", async () => {
    const w = world();
    await open(w);
    tab("Workflows you define");
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole("button", { name: "Add another step" }));
    expect((screen.getByRole("button", { name: "Add another step" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Five steps is the most.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove step 5" }));
    expect((screen.getByRole("button", { name: "Add another step" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("what Sidekick will use", () => {
  it("says what applies and, for what does not, why, in plain words", async () => {
    const w = world();
    w.w.on("GET /api/context/applied", () => ({
      capability_id: "invoice_followup", convention_entries: [], values: {}, sources: {}, terms: { "net 30": "pay within 30 days" }, objectives: [{ entry_id: "e7", key: "", value: "Get paid inside 30 days", level: "global", ref: "" }],
      applied: [{ entry_id: "e1", key: "followup.owner", value: "Dana", level: "global", ref: "", effect: "New follow-ups are given to Dana.", used_for: "owner" }],
      skipped: [
        { entry_id: "e2", reason: "overridden" }, { entry_id: "e3", reason: "contradicted_by_evidence" }, { entry_id: "e4", reason: "fact_not_settable" },
        { entry_id: "e5", reason: "unknown_key" }, { entry_id: "e7", reason: "scope_not_supported" }],
      conflicts: [], discrepancies: [{ key: "followup.days", entry_id: "e2", you_said: 21, evidence_says: 45 }],
    }));
    await open(w);
    tab("What Sidekick will use");
    expect(await screen.findByText(/New follow-ups are given to Dana/)).toBeTruthy();
    expect(last(w, "GET /api/context/applied").search).toBe("?capability=invoice_followup");
    expect(screen.getByText("Not used: another of your entries is more specific.")).toBeTruthy();
    expect(screen.getByText("Not used: the application's own record says otherwise, and the record wins.")).toBeTruthy();
    expect(screen.getByText("Not used: this is read from the application.")).toBeTruthy();
    expect(screen.getAllByText("Not used: not used by this workflow.")).toHaveLength(2);
    expect(screen.getByText(/For “Days until it is due” you said 21, but the application's own record says 45/)).toBeTruthy();
    expect(within(screen.getByRole("heading", { name: "Your objectives in use" }).nextElementSibling as HTMLElement).getByText(/Get paid inside 30 days/)).toBeTruthy();
    expect(within(screen.getByRole("heading", { name: "Your words in use" }).nextElementSibling as HTMLElement).getByText(/“net 30” means “pay within 30 days”/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^In this application/), { target: { value: "invoices" } });
    await waitFor(() => expect(last(w, "GET /api/context/applied").search).toBe("?capability=invoice_followup&app_id=invoices"));
    fireEvent.click(await screen.findByRole("button", { name: "Edit: Who owns the follow-up" }));
    expect(((await screen.findByLabelText(/^Who owns the follow-up/)) as HTMLInputElement).value).toBe("Dana");
  });
});

describe("import and export", () => {
  it("saves the pack as a file without leaving the computer", async () => {
    const w = world();
    const pack = JSON.stringify({ schema: "aos.context-pack/v1", count: 2, digest: "d", entries: [] });
    w.w.on("GET /api/context/export", () => JSON.parse(pack));
    const made: Blob[] = [];
    (URL as any).createObjectURL = vi.fn((b: Blob) => { made.push(b); return "blob:fake"; });
    (URL as any).revokeObjectURL = vi.fn();
    const clicked: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ download: this.download, href: this.href }); });
    await open(w);
    tab("Import and export");
    const before = w.w.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Save to a file" }));
    expect(await screen.findByText(/Saved 2 entries to a file named your-context.json/)).toBeTruthy();
    expect(clicked).toEqual([{ download: "your-context.json", href: "blob:fake" }]);
    expect(made).toHaveLength(1);
    expect(made[0].type).toBe("application/json");
    expect(w.w.calls.slice(before).map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/context/export"]);
  });

  it("reviews a file first, then adds only what was chosen, switched off", async () => {
    const w = world();
    const pack = { schema: "aos.context-pack/v1", count: 3, digest: "d", entries: [{ a: 1 }, { b: 2 }, { c: 3 }] };
    w.w.on("POST /api/context/import/review", () => ({ count: 3, new: 1, conflicts: 0, already_here: 1, refused: 1, entries: [
      { index: 0, status: "new", kind: "preference", scope: "global", key: "followup.tone", value: "formal", text: "" },
      { index: 1, status: "already_here", kind: "note", scope: "global", key: "", value: null, text: "Dana is away in August" },
      { index: 2, status: "refused", code: "reserved_key", message: "Context cannot change approvals.", kind: "rule", scope: "global", key: "approvals.skip", value: true, text: "" }] }));
    w.w.on("POST /api/context/import/apply", () => ({ added: 1, ids: ["x1"], enabled: false, message: "They are switched off." }));
    await open(w);
    tab("Import and export");
    expect(screen.getByText(/Everything you bring in arrives switched off/)).toBeTruthy();
    const input = screen.getByLabelText(/^File saved from Your context/) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(pack)], "mine.json", { type: "application/json" })] } });
    const table = await screen.findByRole("table", { name: "What is in the file" });
    expect(w.w.to("POST /api/context/import/review")[0].body).toEqual({ pack });
    expect(w.w.to("POST /api/context/import/apply")).toHaveLength(0);                        // reviewing writes nothing
    expect(within(table).getByText("New")).toBeTruthy();
    expect(within(table).getByText("Already here")).toBeTruthy();
    expect(within(table).getByText("Refused").closest("td")!.textContent).toContain("Context cannot change approvals.");
    const boxes = within(table).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[true, false], [false, true], [false, true]]);
    fireEvent.click(screen.getByRole("button", { name: "Add 1 entry, switched off" }));
    await waitFor(() => expect(w.w.to("POST /api/context/import/apply")).toHaveLength(1));
    expect(w.w.to("POST /api/context/import/apply")[0].body).toEqual({ pack, indexes: [0] });
    expect(await screen.findByText(/Added 1 entry, all switched off/)).toBeTruthy();
    expect(screen.getByText(/Turn each one on, one by one/)).toBeTruthy();
  });

  it("says when the file is not one of ours, without asking the app", async () => {
    const w = world();
    await open(w);
    tab("Import and export");
    fireEvent.change(screen.getByLabelText(/^File saved from Your context/), { target: { files: [new File(["not json"], "x.json")] } });
    expect(await screen.findByText("That is not a file saved from Your context.")).toBeTruthy();
    expect(w.w.to("POST /api/context/import/review")).toHaveLength(0);
  });
});

describe("your folders", () => {
  it("registers a place again with the existing flow, putting no path in any address, and can forget it", async () => {
    const w = world();
    w.w.on("GET /api/context/locations", () => ({ locations: [{ path: "/Users/someone/Contracts", label: "Contracts", remembered: true }], note: "" }));
    w.w.on("POST /api/context/locations/forget", () => ({ forgotten: true }));
    const client = new MockDataClient();
    const spec = { kind: "files", location: "/Users/someone/Contracts", provider: "", access_mode: "read_only", allowed_content_types: ["pdf"], allowed_schemas: [], indexing_policy: "automatic", name: "Contracts" };
    const order: string[] = [];
    const propose = vi.spyOn(client, "proposeSource").mockImplementation(async (p) => { order.push("propose"); return { project_id: p, sources: [spec], assumptions: [], questions: [] }; });
    const confirm = vi.spyOn(client, "confirmSources").mockImplementation(async () => { order.push("confirm"); return []; });
    await open(w, "#/context", client);
    tab("Your folders");
    expect(await screen.findByText(/Remembering a place does not give access/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Register again: Contracts" }));
    expect(propose).not.toHaveBeenCalled();                                                  // asked first
    fireEvent.click(screen.getByRole("button", { name: "Yes, register it" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["propose", "confirm"]);
    expect(propose).toHaveBeenCalledWith(expect.any(String), 'use the files in "/Users/someone/Contracts" as context');
    expect(confirm).toHaveBeenCalledWith(expect.any(String), [expect.objectContaining({ kind: "files", location: "/Users/someone/Contracts" })], "you");
    expect(await screen.findByText(/Registered/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Forget this place: Contracts" }));
    await waitFor(() => expect(w.w.to("POST /api/context/locations/forget")).toHaveLength(1));
    expect(w.w.to("POST /api/context/locations/forget")[0].body).toEqual({ path: "/Users/someone/Contracts" });
    for (const c of w.w.calls) expect(c.path + c.search).not.toMatch(/Contracts|someone/);
  });

  it("quotes a path with spaces in the request, confirms the unquoted path, and refuses a name it cannot quote", async () => {
    const w = world({ state: stateOf(ENTRIES(), { knowledge: { engine: "builtin", pdf: false, pypdf: false, docx: true, isolated: true } }) });
    const spaced = "/Users/someone/Library/Application Support/Contracts";
    const bad = '/Users/someone/odd "name"';
    w.w.on("GET /api/context/locations", () => ({ locations: [{ path: spaced, label: "", remembered: true }, { path: bad, label: "", remembered: true }], note: "" }));
    const client = new MockDataClient();
    const spec = { kind: "files", location: spaced, provider: "", access_mode: "read_only", allowed_content_types: [], allowed_schemas: [], indexing_policy: "automatic", name: "" };
    const propose = vi.spyOn(client, "proposeSource").mockResolvedValue({ project_id: "p", sources: [spec], assumptions: [], questions: [] });
    const confirm = vi.spyOn(client, "confirmSources").mockResolvedValue([]);
    await open(w, "#/context", client);
    tab("Your folders");
    expect(await screen.findByText("Documents: PDF not available in this build.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: `Register again: ${spaced}` }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, register it" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(propose.mock.calls[0][1]).toBe(`use the files in "${spaced}" as context`);
    expect((confirm.mock.calls[0][1] as any[])[0].location).toBe(spaced);
    fireEvent.click(screen.getByRole("button", { name: `Register again: ${bad}` }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, register it" }));
    expect(await screen.findByText(/double quote or a line break/)).toBeTruthy();
    expect(propose).toHaveBeenCalledTimes(1);
  });

  it("does not confirm a place Sidekick has questions about", async () => {
    const w = world();
    w.w.on("GET /api/context/locations", () => ({ locations: [{ path: "/Users/someone/Contracts", label: "", remembered: true }], note: "" }));
    const client = new MockDataClient();
    vi.spyOn(client, "proposeSource").mockResolvedValue({ project_id: "p", sources: [], assumptions: [], questions: ["Which folder do you mean?"] });
    const confirm = vi.spyOn(client, "confirmSources");
    await open(w, "#/context", client);
    tab("Your folders");
    fireEvent.click(await screen.findByRole("button", { name: /^Register again/ }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, register it" }));
    expect(await screen.findByText(/Which folder do you mean/)).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("where your words may go", () => {
  it("says nothing leaves the computer when nothing is authorized", async () => {
    const w = world();
    await open(w);
    tab("Where your words may go");
    expect(await screen.findByText("Nothing leaves this computer.")).toBeTruthy();
    // one model screen: Your context only says what leaves the computer and leads to Settings › Models
    expect(screen.queryByRole("form", { name: "Authorize a model address" })).toBeNull();
    expect(screen.queryByLabelText("Address")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Settings › Models" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(window.location.hash).toBe("#/settings/models");
    expect(await screen.findByRole("form", { name: "Authorize a model address" })).toBeTruthy();
  });

  it("Your context names the address that answers questions, without the form", async () => {
    const w = world({ egress: { ...EGRESS(), local_only: false, serving: "ep1", endpoints: [{ id: "ep1", url: "http://models.lan:8000", model: "qwen", boundary: "inside", categories: ["question"], key_env: "", note: "", authorized_at: 1, serves_questions: true, in_use: true }] } });
    await open(w);
    tab("Where your words may go");
    expect(await screen.findByText("Your questions go to http://models.lan:8000 (qwen).")).toBeTruthy();
    expect(screen.getByText(/^One model address is authorized/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revoke http://models.lan:8000" })).toBeNull();
    expect(screen.queryByRole("form", { name: "Authorize a model address" })).toBeNull();
  });

  it("shows an address found in the environment as not authorized, and pre-fills the form from it", async () => {
    const w = world({ egress: { ...EGRESS(), environment: [{ name: "MODEL_URL", url: "http://models.lan:8000/v1", state: "configured, not authorized: nothing is sent to it" }] } });
    await openModels(w);
    expect(await screen.findByText("A model address is configured (http://models.lan:8000/v1) but NOT authorized: nothing is sent to it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Authorize http://models.lan:8000/v1" }));
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("http://models.lan:8000/v1");
  });

  it("lists what each authorized address may receive, in words, and revokes after a confirmation", async () => {
    const w = world({ egress: { ...EGRESS(), local_only: false, endpoints: [{ id: "ep1", url: "http://models.lan:8000/v1", model: "qwen", boundary: "inside", categories: ["question", "knowledge"], key_env: "LAN_KEY", note: "", authorized_at: 1 }] } });
    w.w.on("DELETE /api/model-egress/ep1", () => { w.w.egress = { ...EGRESS() }; return { revoked: true }; });
    await openModels(w);
    expect(await screen.findByText("The question you ask", { selector: "li" })).toBeTruthy();
    expect(screen.getByText("Passages from your documents", { selector: "li" })).toBeTruthy();
    expect(screen.queryByText("Records from your applications", { selector: "li" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Revoke http://models.lan:8000/v1" }));
    expect(w.w.to("DELETE /api/model-egress/ep1")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Revoke now" }));
    await waitFor(() => expect(w.w.to("DELETE /api/model-egress/ep1")).toHaveLength(1));
    expect(await screen.findByText("Nothing leaves this computer.")).toBeTruthy();
  });

  it("says which authorized address is selected and which is not, and keeps Revoke", async () => {
    const ep = (id: string, url: string, over: Record<string, unknown> = {}) => ({ id, url, model: "qwen", boundary: "inside", categories: ["question"], key_env: "", note: "", authorized_at: 1, ...over });
    const w = world({ egress: { ...EGRESS(), local_only: false, serving: "ep1", endpoints: [
      ep("ep1", "http://models.lan:8000", { serves_questions: true, in_use: true }),
      ep("ep2", "http://spare.lan:8000", { serves_questions: false, in_use: false })] } });
    await openModels(w);
    expect(await screen.findByText("Your questions go to http://models.lan:8000 (qwen).")).toBeTruthy();
    const rowOf = (url: string) => screen.getByText(new RegExp(`^${url}`)).closest(".row") as HTMLElement;
    expect(within(rowOf("http://models.lan:8000")).getByText("Selected")).toBeTruthy();
    expect(within(rowOf("http://spare.lan:8000")).getByText("Allowed, not selected")).toBeTruthy();
    expect(within(rowOf("http://spare.lan:8000")).queryByText("Selected")).toBeNull();
    expect(screen.getByRole("button", { name: "Revoke http://models.lan:8000" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke http://spare.lan:8000" })).toBeTruthy();
  });

  it("shows the address the app stored, not the one that was typed", async () => {
    const w = world();
    w.w.on("POST /api/model-egress", () => ({ authorization: { id: "ep3", url: "http://models.lan:8000" } }));
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://models.lan:8000/v1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByText(/^Authorized http:\/\/models\.lan:8000\. Only the kinds you ticked/)).toBeTruthy();
  });

  it("sends allow_external only after the app refused and the person ticked, and never sends a key", async () => {
    const w = world();
    let refuse = true;
    w.w.on("POST /api/model-egress", (b) => (refuse && !b.allow_external ? new Fail(422, "external_not_allowed", "That address is outside your network.") : { id: "ep2" }));
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://api.example.com/v1" } });
    fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: "m1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.change(screen.getByLabelText(/^Environment variable that holds the key/), { target: { value: "sk-live-abcdef123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByText(/name of an environment variable/)).toBeTruthy();         // a key is never sent, even by mistake
    expect(w.w.to("POST /api/model-egress")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/^Environment variable that holds the key/), { target: { value: "MODEL_KEY" } });
    expect(screen.queryByRole("checkbox", { name: /outside your network/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByRole("checkbox", { name: /This address is outside your network\. I understand/ })).toBeTruthy();
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "https://api.example.com/v1", categories: ["question"], model: "m1", key_env: "MODEL_KEY" });
    expect((screen.getByRole("button", { name: "Authorize" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /This address is outside your network/ }));
    refuse = true;
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(2));
    expect(w.w.to("POST /api/model-egress")[1].body).toEqual({ url: "https://api.example.com/v1", categories: ["question"], model: "m1", key_env: "MODEL_KEY", allow_external: true });
    expect(await screen.findByText(/Authorized/)).toBeTruthy();
    for (const c of w.w.calls) expect(JSON.stringify(c.body ?? {})).not.toMatch(/sk-live|secret/i);
  });
});

describe("where your words may go, in an app that keeps the key itself", () => {
  const KEY = ["fake", "model", "key", "1234"].join("-");                                // made up; never a real key
  const kept = (over: Record<string, unknown> = {}) => ({ ...EGRESS(), credentials: { available: true }, ...over });

  it("W-4: an environment address with a key variable is authorized by moving that key into the store, and the variable is said removable", async () => {
    const env = { name: "REDEVOPS_LLM_BASE_URL", url: "http://192.0.2.9:9092", state: "configured, not authorized: nothing is sent to it", model: "qa-keyed-7b",
      key_env: "REDEVOPS_LLM_API_KEY", key_env_words: "Its key is in the variable REDEVOPS_LLM_API_KEY. Authorize moves a copy of it into this app's encrypted store; the variable itself is left as it is." };
    const w = world({ egress: kept({ environment: [env] }) });
    const moved = "The key from REDEVOPS_LLM_API_KEY is now kept encrypted by this app. You can remove REDEVOPS_LLM_API_KEY from your environment variables; this app has not changed them.";
    w.w.on("POST /api/model-egress", (b) => {
      w.w.egress = kept({ local_only: false, serving: "ep1", environment: [{ ...env, state: "authorized", key_env_words: "The key for this address is now kept encrypted by this app. You can remove the variable REDEVOPS_LLM_API_KEY from your environment variables; this app never changes them itself." }],
        endpoints: [{ id: "ep1", url: b.url, model: b.model, boundary: "inside", categories: b.categories, key_env: "", note: "", authorized_at: 1, key_stored: true, serves_questions: true, in_use: true }] });
      return { authorization: { id: "ep1", url: b.url, key_stored: true }, moved_from_env: { name: "REDEVOPS_LLM_API_KEY", words: moved } };
    });
    await openModels(w);
    expect(await screen.findByText(/Its key is in the variable REDEVOPS_LLM_API_KEY/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Authorize http://192.0.2.9:9092" }));
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("http://192.0.2.9:9092");
    expect((screen.getByLabelText("Model name (optional)") as HTMLInputElement).value).toBe("qa-keyed-7b");
    expect(screen.getByText(/On Authorize, this app moves the key from REDEVOPS_LLM_API_KEY into its encrypted store/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    const body = w.w.to("POST /api/model-egress")[0].body;
    expect(body).toEqual({ url: "http://192.0.2.9:9092", categories: ["question"], model: "qa-keyed-7b", key_from_env: "REDEVOPS_LLM_API_KEY" });
    expect(await screen.findByText(/You can remove REDEVOPS_LLM_API_KEY from your environment variables; this app has not changed them\./)).toBeTruthy();
    // after it, the row agrees with the app: authorized, never "Selected" next to "NOT authorized"
    expect(screen.queryByText(/but NOT authorized/)).toBeNull();
    expect(screen.getByText("The model address configured for this app (http://192.0.2.9:9092) is authorized above.")).toBeTruthy();
    expect(screen.getByText(/You can remove the variable REDEVOPS_LLM_API_KEY/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Authorize http://192.0.2.9:9092" })).toBeNull();
  });

  it("W-4: another address chosen after the environment row's Authorize… moves no key", async () => {
    const env = { name: "REDEVOPS_LLM_BASE_URL", url: "http://192.0.2.9:9092", state: "configured, not authorized: nothing is sent to it", model: "m", key_env: "REDEVOPS_LLM_API_KEY" };
    const w = world({ egress: kept({ environment: [env] }) });
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep1", url: b.url } }));
    await openModels(w);
    fireEvent.click(await screen.findByRole("button", { name: "Authorize http://192.0.2.9:9092" }));
    expect(screen.getByText(/moves the key from REDEVOPS_LLM_API_KEY/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:8000" } });
    expect(screen.queryByText(/moves the key from REDEVOPS_LLM_API_KEY/)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).not.toHaveProperty("key_from_env");
  });

  it("W-4: typing a key instead of moving the variable's sends the typed key only", async () => {
    const env = { name: "REDEVOPS_LLM_BASE_URL", url: "http://192.0.2.9:9092", state: "configured, not authorized: nothing is sent to it", model: "m", key_env: "REDEVOPS_LLM_API_KEY" };
    const w = world({ egress: kept({ environment: [env] }) });
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep1", url: b.url, key_stored: true } }));
    await openModels(w);
    fireEvent.click(await screen.findByRole("button", { name: "Authorize http://192.0.2.9:9092" }));
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: "sk-typed-0001" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    const body = w.w.to("POST /api/model-egress")[0].body;
    expect(body.key).toBe("sk-typed-0001");
    expect(body).not.toHaveProperty("key_from_env");
  });

  it("asks for the key itself (never an environment variable), sends it once, clears it and shows only that it is saved", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress", (b) => {
      w.w.egress = kept({ local_only: false, serving: "ep9", endpoints: [{ id: "ep9", url: b.url, model: b.model, boundary: "inside", categories: b.categories, key_env: "", note: "", authorized_at: 1, key_stored: true, serves_questions: true, in_use: true }] });
      return { authorization: { id: "ep9", url: b.url } };
    });
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    expect(screen.queryByLabelText(/^Environment variable that holds the key/)).toBeNull();
    const box = screen.getByLabelText(/^API key/) as HTMLInputElement;
    expect(box.type).toBe("password");
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://models.example.com/v1" } });
    fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: "m1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.change(box, { target: { value: KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByText(/^Key: saved\./)).toBeTruthy();
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "https://models.example.com/v1", categories: ["question"], model: "m1", key: KEY });
    expect((screen.getByLabelText(/^API key/) as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).not.toContain(KEY);
  });

  it("tests an authorized address and says what came of it in plain words", async () => {
    const ep = { id: "ep1", url: "https://models.example.com", model: "m1", boundary: "outside", categories: ["question"], key_env: "", note: "", authorized_at: 1, key_stored: true };
    const w = world({ egress: kept({ local_only: false, endpoints: [ep] }) });
    let ok = true;
    w.w.on("POST /api/model-egress/ep1/test", () => ({ test: ok ? { ok: true, words: "The model answered (42 ms).", status: 200, ms: 42 } : { ok: false, words: "The server refused the key.", status: 401, ms: 3 } }));
    await openModels(w);
    fireEvent.click(await screen.findByRole("button", { name: "Test https://models.example.com" }));
    expect(await screen.findByText("The model answered (42 ms).")).toBeTruthy();
    expect(screen.getByText("Answered")).toBeTruthy();
    ok = false;
    fireEvent.click(screen.getByRole("button", { name: "Test https://models.example.com" }));
    expect(await screen.findByText("The server refused the key.")).toBeTruthy();
    expect(screen.getByText("Did not answer")).toBeTruthy();
    expect(w.w.to("POST /api/model-egress/ep1/test")).toHaveLength(2);
  });

  it("finds a model server on this computer and fills the form from the model picked; an allowed one says so", async () => {
    const w = world({ egress: kept() });
    let found: any = { found: [], checked: [{ server: "Ollama", url: "http://127.0.0.1:11434", answered: false }, { server: "LM Studio", url: "http://127.0.0.1:1234", answered: false }] };
    w.w.on("GET /api/model-egress/local", () => found);
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    expect(w.w.to("GET /api/model-egress/local")).toHaveLength(0);                         // only when asked
    fireEvent.click(screen.getByRole("button", { name: "Look for a model server on this computer" }));
    expect(await screen.findByText(/^No model server answered on this computer \(asked Ollama at http:\/\/127\.0\.0\.1:11434 and LM Studio/)).toBeTruthy();
    found = { found: [{ server: "Ollama", url: "http://127.0.0.1:11434", models: ["llama-a", "qwen-b"], authorized: ["qwen-b"] }], checked: [] };
    fireEvent.click(screen.getByRole("button", { name: "Look for a model server on this computer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use llama-a from Ollama" }));
    expect(screen.queryByRole("button", { name: "Use qwen-b from Ollama" })).toBeNull();
    expect(screen.getByText("Authorized", { selector: ".pill" })).toBeTruthy();
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("http://127.0.0.1:11434");
    expect((screen.getByLabelText("Model name (optional)") as HTMLInputElement).value).toBe("llama-a");
    expect(screen.getByText("Tick what may be sent to llama-a, then Authorize.")).toBeTruthy();
  });

  it("an app that cannot keep a key says so and still asks for the variable's name; an older app shows no new controls", async () => {
    const w = world({ egress: { ...EGRESS(), credentials: { available: false } } });
    await openModels(w);
    expect(await screen.findByText(/cannot keep a key itself here/)).toBeTruthy();
    expect(screen.getByLabelText(/^Environment variable that holds the key/)).toBeTruthy();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();
    cleanup();
    const old = world();
    await openModels(old);
    await screen.findByText("Nothing leaves this computer.");
    expect(screen.queryByRole("button", { name: "Look for a model server on this computer" })).toBeNull();
    expect(screen.queryByText(/cannot keep a key itself here/)).toBeNull();
  });

  it("a closed key store on an installed Mac says why and what to do, and offers no variable field that cannot work there", async () => {
    const credentials = { available: false, words: "This app's credential store is not open, so a key cannot be kept here.",
      remedy: "To keep a key: quit the app and open it again.", env_keys: false,
      env_words: "An app opened from Finder, the Dock or the App Store does not receive variables set in a shell, so a key cannot be named that way here." };
    const w = world({ egress: { ...EGRESS(), credentials } });
    await openModels(w);
    expect(await screen.findByText("New keys cannot be saved right now.")).toBeTruthy();
    expect(screen.getByText(/credential store is not open/)).toBeTruthy();
    expect(screen.getByText("To keep a key: quit the app and open it again.")).toBeTruthy();
    expect(screen.getByText(/does not receive variables set in a shell/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Environment variable that holds the key/)).toBeNull();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();
    expect(screen.queryByText(/a key is read from an environment variable you name/)).toBeNull();
  });

  it("a closed key store where a named variable can reach the app keeps the field and says where to set it", async () => {
    const credentials = { available: false, words: "This app's credential store is not open, so a key cannot be kept here.",
      remedy: "To keep a key: quit the app and open it again, and unlock your desktop's keyring if it asks.", env_keys: true,
      env_words: "The variable must be set where the app is started." };
    const w = world({ egress: { ...EGRESS(), credentials } });
    await openModels(w);
    expect(await screen.findByText("New keys cannot be saved right now.")).toBeTruthy();
    expect(screen.getByText(/unlock your desktop's keyring/)).toBeTruthy();
    expect(screen.getByText(/Meanwhile, a key can be read from an environment variable you name\. The variable must be set where the app is started\./)).toBeTruthy();
    expect(screen.getByLabelText(/^Environment variable that holds the key/)).toBeTruthy();
  });

  it("with no variable that can reach the app, a saved variable name is said not to work and is not sent again on Confirm again", async () => {
    const credentials = { available: false, words: "This app's credential store is not open, so a key cannot be kept here.", env_keys: false };
    const ep = { id: "ep1", url: "http://192.0.2.5:8000", model: "m1", boundary: "inside", categories: ["question"], key_env: "LAN_KEY", note: "", authorized_at: 1, needs_consent: true };
    const w = world({ egress: { ...EGRESS(), local_only: false, endpoints: [ep], credentials } });
    await openModels(w);
    expect(await screen.findByText(/variable named LAN_KEY, which cannot reach this app here, so no key is sent/)).toBeTruthy();
    expect(screen.queryByText("Its key is read from the variable named LAN_KEY.")).toBeNull();
    expect(screen.getByText(/Meanwhile, a model server that needs no key/)).toBeTruthy();       // no remedy sent: still worded on its own
    fireEvent.click(screen.getByRole("button", { name: "Confirm http://192.0.2.5:8000 again" }));
    expect(await screen.findByText(/The variable LAN_KEY is no longer named: it cannot reach this app here\./)).toBeTruthy();
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep1", url: b.url } }));
    fireEvent.click(screen.getByRole("checkbox", { name: /This address is outside your network\. I understand/ }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).not.toHaveProperty("key_env");
  });

  it("a remedy with no word on variables keeps the variable field, as an app that does not say", async () => {
    const credentials = { available: false, words: "This app's credential store is not open, so a key cannot be kept here.", remedy: "Press Start & open again." };
    const w = world({ egress: { ...EGRESS(), credentials } });
    await openModels(w);
    expect(await screen.findByText("Press Start & open again.")).toBeTruthy();
    expect(screen.getByText("Meanwhile, a key can be read from an environment variable you name.")).toBeTruthy();
    expect(screen.getByLabelText(/^Environment variable that holds the key/)).toBeTruthy();
  });

  it("Settings, Models shows and changes the same configuration in the installed app instead of 'Managed by the operator'", async () => {
    const ep = { id: "ep1", url: "http://127.0.0.1:11434", model: "llama-a", boundary: "inside", categories: ["question"], key_env: "", note: "", authorized_at: 1, serves_questions: true, in_use: true };
    const w = world({ egress: kept({ local_only: false, serving: "ep1", endpoints: [ep] }) });
    await show(makeDesktopApi("/", w.fetchMock), "#/settings");
    fireEvent.click(await screen.findByRole("tab", { name: "Models" }));
    expect(await screen.findByText("Your questions go to http://127.0.0.1:11434 (llama-a).")).toBeTruthy();
    expect(screen.queryByText(/Managed by the operator/)).toBeNull();
    expect(screen.getByRole("button", { name: "Revoke http://127.0.0.1:11434" })).toBeTruthy();
    expect(screen.getByRole("form", { name: "Authorize a model address" })).toBeTruthy();
    expect(screen.queryByText(/Adaptive model/)).toBeNull();                                  // no example words over the real choice
  });
});

describe("Settings › Models: any OpenAI-compatible server, entered by hand", () => {
  const KEY = ["fake", "list", "key", "5678"].join("-");                                 // made up; never a real key
  const kept = (over: Record<string, unknown> = {}) => ({ ...EGRESS(), credentials: { available: true, store: "macos-keychain", words: "Keys are kept encrypted on this computer; the encryption key is in your macOS Keychain." }, ...over });

  it("lists the models of the address typed (the key used once, not kept) and fills the picker; a typed name still works", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress/models", () => ({ ok: true, models: ["qwen-small", "llama-big"], words: "The server lists 2 models." }));
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep4", url: b.url } }));
    await openModels(w);
    expect(screen.getByText("Keys are kept encrypted on this computer; the encryption key is in your macOS Keychain.")).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();                                           // no caution for a real keyring
    const list = screen.getByRole("button", { name: "List models" }) as HTMLButtonElement;
    expect(list.disabled).toBe(true);                                                       // nothing to ask without an address
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:8000/v1" } });
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: KEY } });
    fireEvent.click(list);
    const picker = await screen.findByRole("group", { name: "Models the server lists" });
    expect(screen.getByText(/^The server lists 2 models\. Pick one/)).toBeTruthy();
    expect(w.w.to("POST /api/model-egress/models")[0].body).toEqual({ url: "http://127.0.0.1:8000/v1", key: KEY });
    const options = Array.from(document.querySelectorAll("#ctx-egress-models option")).map((o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(["qwen-small", "llama-big"]);
    fireEvent.click(within(picker).getByRole("button", { name: "llama-big" }));
    expect((screen.getByLabelText("Model name (optional)") as HTMLInputElement).value).toBe("llama-big");
    fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: "my-own-model" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "http://127.0.0.1:8000/v1", categories: ["question"], model: "my-own-model", key: KEY });
    await screen.findByText(/^Authorized/);
    expect((screen.getByLabelText(/^API key/) as HTMLInputElement).value).toBe("");          // the key is not kept in the page
    expect(screen.queryByRole("group", { name: "Models the server lists" })).toBeNull();
    expect(document.body.textContent).not.toContain(KEY);
  });

  it("says in the app's words when a server does not list its models, and the name can still be typed", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress/models", () => ({ ok: false, models: [], words: "Something answered, but not like an OpenAI-compatible model server." }));
    await openModels(w);
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:5000" } });
    fireEvent.click(screen.getByRole("button", { name: "List models" }));
    expect(await screen.findByText(/^Something answered, but not like an OpenAI-compatible model server\. You can still type/)).toBeTruthy();
    expect(w.w.to("POST /api/model-egress/models")[0].body).toEqual({ url: "http://127.0.0.1:5000" });   // no key typed: none sent
  });

  it("shows a visible caution when the app's keys are protected only by a file", async () => {
    const w = world({ egress: kept({ credentials: { available: true, store: "key-file", words: "This computer has no keyring service, so the encryption key is kept in a file only your user account can read." } }) });
    await openModels(w);
    const note = screen.getByRole("note");
    expect(note.textContent).toBe("Caution: This computer has no keyring service, so the encryption key is kept in a file only your user account can read.");
    expect(note.className).toContain("ctx-warn");
    expect(screen.getByLabelText(/^API key/)).toBeTruthy();
  });

  it("sends the roles ticked (and none when none is ticked), and shows who uses each address", async () => {
    const ep = { id: "ep1", url: "http://models.lan:8000", model: "qwen", boundary: "inside", categories: ["question", "app_state"], key_env: "", note: "", authorized_at: 1, roles: ["sidekick", "apps"] };
    const w = world({ egress: kept({ local_only: false, endpoints: [ep] }) });
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep5", url: b.url } }));
    await openModels(w);
    expect(screen.getByText("Used by: Sidekick, Your apps and suite services.")).toBeTruthy();
    const fill = () => {
      fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:1234" } });
      fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    };
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "http://127.0.0.1:1234", categories: ["question"] });
    await screen.findByText(/^Authorized/);
    fill();
    fireEvent.click(screen.getByRole("checkbox", { name: "Mission planning" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Sidekick" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(2));
    expect(w.w.to("POST /api/model-egress")[1].body).toEqual({ url: "http://127.0.0.1:1234", categories: ["question"], roles: ["sidekick", "planner"] });
  });

  it("Save tests first: a failing address is not kept until the person chooses Save anyway, and the test's words are shown", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress", (b) => (b.save_anyway ? { authorization: { id: "ep6", url: b.url }, check: { ok: false, words: "The model did not answer (HTTP 404)." } }
      : b.model === "broken" ? new Fail(422, "test_failed", "The model list answered, but the model did not: HTTP 404.")
      : { authorization: { id: "ep7", url: b.url }, check: { ok: true, words: "The model answered." } }));
    await openModels(w);
    const fill = (model: string) => {
      fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:8000" } });
      fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: model } });
      fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    };
    fill("broken");
    expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Not saved: the test failed. The model list answered, but the model did not: HTTP 404. Check the address, the model name and the key, or choose Save anyway.");
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "http://127.0.0.1:8000", categories: ["question"], model: "broken" });
    fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(2));
    expect(w.w.to("POST /api/model-egress")[1].body).toEqual({ url: "http://127.0.0.1:8000", categories: ["question"], model: "broken", save_anyway: true });
    expect(await screen.findByText(/The address was kept although its test did not pass: The model did not answer \(HTTP 404\)\.$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
    fill("good");
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByText(/Test: The model answered\.$/)).toBeTruthy();
    expect(w.w.to("POST /api/model-egress")[2].body.save_anyway).toBeUndefined();
  });

  it("asks an address outside your network for its models only after the person confirmed it", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress/models", (b) => (b.allow_external ? { ok: true, models: ["m-out"], words: "The server lists 1 model." }
      : new Fail(422, "external_not_allowed", "That address is outside your trust boundary.")));
    await openModels(w);
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://models.example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "List models" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That address is outside your trust boundary.");
    expect(w.w.to("POST /api/model-egress/models")[0].body).toEqual({ url: "https://models.example.invalid" });
    fireEvent.click(screen.getByRole("checkbox", { name: /This address is outside your network/ }));
    fireEvent.click(screen.getByRole("button", { name: "List models" }));
    await screen.findByRole("group", { name: "Models the server lists" });
    expect(w.w.to("POST /api/model-egress/models")[1].body).toEqual({ url: "https://models.example.invalid", allow_external: true });
  });

  it("an app that cannot list a server's models (404) hides List models and asks for the name instead", async () => {
    const w = world({ egress: kept() });                                                     // no handler: the router answers 404 Not Found
    await openModels(w);
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:8080" } });
    fireEvent.click(screen.getByRole("button", { name: "List models" }));
    expect(await screen.findByText(/cannot ask a server for its models: type the model name/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "List models" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an older app (no credentials field) shows neither List models, roles nor key entry", async () => {
    const w = world();
    await openModels(w);
    expect(screen.queryByRole("button", { name: "List models" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Who may use it (optional)" })).toBeNull();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();
    expect(screen.getByLabelText(/^Environment variable that holds the key/)).toBeTruthy();
  });
});

describe("Settings › Models: review of #81 (F-1 to F-7)", () => {
  const KEY = ["fake", "typed", "key", "5678"].join("-");                               // made up; never a real key
  const kept = (over: Record<string, unknown> = {}) => ({ ...EGRESS(), credentials: { available: true }, ...over });
  const savedEp = (over: Record<string, unknown> = {}) => ({ id: "ep1", url: "http://127.0.0.1:8000", model: "m", boundary: "inside", categories: ["question"], key_env: "", note: "",
    authorized_at: 1, key_stored: true, serves_questions: true, in_use: true, ...over });
  const fill = (url: string, model: string, cat = "The question you ask") => {
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: url } });
    fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: model } });
    fireEvent.click(screen.getByRole("checkbox", { name: cat }));
  };

  it("F-1: re-saving an address with a saved key and a blank key field keeps the key, also with Save anyway; removing it is a separate box", async () => {
    const w = world({ egress: kept({ local_only: false, serving: "ep1", endpoints: [savedEp()] }) });
    let fail = true;
    w.w.on("POST /api/model-egress", (b) => (fail && !b.save_anyway ? new Fail(422, "test_failed", "The model did not answer: HTTP 401.")
      : { authorization: { id: "ep1", url: "http://127.0.0.1:8000", key_stored: !!(b.keep_key || b.key) }, check: null }));
    await openModels(w);
    await screen.findByText("http://127.0.0.1:8000 (m)");
    fill("http://127.0.0.1:8000/v1", "m", "Records from your applications");
    expect(screen.getByRole("checkbox", { name: /Remove the key saved for this address and model/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "http://127.0.0.1:8000/v1", categories: ["app_state"], model: "m", keep_key: true });
    fireEvent.click(await screen.findByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(2));
    expect(w.w.to("POST /api/model-egress")[1].body).toEqual({ url: "http://127.0.0.1:8000/v1", categories: ["app_state"], model: "m", keep_key: true, save_anyway: true });
    // F-6: the app does not test again with Save anyway (check: null); the words of the test that failed are said again
    expect(await screen.findByText(/Its saved key was kept\. The address was kept although its test did not pass: The model did not answer: HTTP 401\.$/)).toBeTruthy();
    // removing the key is the person's explicit choice
    fail = false;
    fill("http://127.0.0.1:8000", "m");
    fireEvent.click(screen.getByRole("checkbox", { name: /Remove the key saved for this address and model/ }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(3));
    expect(w.w.to("POST /api/model-egress")[2].body).toEqual({ url: "http://127.0.0.1:8000", categories: ["question"], model: "m" });
    expect(await screen.findByText(/Its saved key was removed\./)).toBeTruthy();
    // another model at the same address has no saved key: nothing to keep, no box
    fill("http://127.0.0.1:8000", "other");
    expect(screen.queryByRole("checkbox", { name: /Remove the key saved/ })).toBeNull();
  });

  it("F-3: the typed key is never in the page, is emptied after every save attempt, and is still sent with Save anyway", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress", (b) => (b.save_anyway ? { authorization: { id: "ep2", url: b.url }, check: null } : new Fail(422, "test_failed", "HTTP 401.")));
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    fill("https://api.example.invalid", "m");
    const box = screen.getByLabelText(/^API key/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: KEY } });
    expect(document.body.innerHTML).not.toContain(KEY);                                 // while it is typed
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await screen.findByRole("button", { name: "Save anyway" });
    expect(box.value).toBe("");
    expect(document.body.innerHTML).not.toContain(KEY);                                 // after a failed save
    expect(screen.getByText(/The key you typed is held for this address \(not shown\)/)).toBeTruthy();
    expect(w.w.to("POST /api/model-egress")[0].body.key).toBe(KEY);
    fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(2));
    expect(w.w.to("POST /api/model-egress")[1].body).toEqual({ url: "https://api.example.invalid", categories: ["question"], model: "m", key: KEY, save_anyway: true });
    await screen.findByText(/^Authorized/);
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(screen.queryByText(/The key you typed is held/)).toBeNull();
    // changing the address lets go of a held key
    w.w.on("POST /api/model-egress", () => new Fail(422, "test_failed", "HTTP 401."));
    fill("https://api.example.invalid", "m");
    fireEvent.change(box, { target: { value: KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await screen.findByRole("button", { name: "Save anyway" });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://other.example.invalid" } });
    expect(screen.queryByText(/The key you typed is held/)).toBeNull();
  });

  it("F-2: the Store build shows the lines for the suite's model.env, with the app's words, never the key; other builds do not ask", async () => {
    const lines = ["# Generated by the app", "REDEVOPS_LLM_BASE_URL=http://127.0.0.1:8000/v1", "REDEVOPS_LLM_API_KEY=<the key you entered for this model in Settings › Models>"];
    const words = "This version of the app (from the Mac App Store) cannot write outside its own folder. Put these lines in model.env in the folder ./suite.sh up printed, then restart the suite's services.";
    const store = world({ egress: kept(), features: { app: { name: "rAIls Apps", store: true } } as any });
    store.w.on("POST /api/installation-config/suite-env", () => ({ written: { store_build: true, written: false, model: true, lines, words } }));
    await openModels(store);
    const pre = await screen.findByLabelText("Lines for the suite's model.env");
    expect(pre.textContent).toBe(lines.join("\n"));
    expect(pre.children).toHaveLength(0);
    expect(screen.getByText(words)).toBeTruthy();
    expect(store.w.to("POST /api/installation-config/suite-env")[0].body).toEqual({});
    cleanup();
    const plain = world({ egress: kept() });
    await openModels(plain);
    await screen.findByText("Nothing leaves this computer.");
    expect(plain.w.to("POST /api/installation-config/suite-env")).toHaveLength(0);
    expect(screen.queryByLabelText("Lines for the suite's model.env")).toBeNull();
  });

  it("F-4: an address that needs confirmation again says so and offers to confirm it, keeping its key", async () => {
    const w = world({ egress: kept({ local_only: false, serving: null, endpoints: [savedEp({ id: "ep3", url: "http://192.0.2.5:8000", needs_consent: true, serves_questions: false, in_use: false, roles: ["sidekick"] })] }) });
    w.w.on("POST /api/model-egress", (b) => (b.allow_external ? { authorization: { id: "ep3", url: b.url, key_stored: true } } : new Fail(422, "external_not_allowed", "That address is outside your network.")));
    await openModels(w);
    expect(await screen.findByText(/^Needs your confirmation again: this address now counts as outside your network/)).toBeTruthy();
    expect(screen.queryByText("Inside your network")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm http://192.0.2.5:8000 again" }));
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("http://192.0.2.5:8000");
    expect((screen.getByRole("button", { name: "Authorize" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /This address is outside your network\. I understand/ }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: "http://192.0.2.5:8000", categories: ["question"], model: "m", keep_key: true, roles: ["sidekick"], allow_external: true });
  });

  it("F-5: an app that answers 405 to List models (it has other routes there) asks for the name instead", async () => {
    const w = world({ egress: kept() });
    w.w.on("POST /api/model-egress/models", () => new Fail(405, "", "Method Not Allowed"));
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "http://127.0.0.1:8000" } });
    fireEvent.click(screen.getByRole("button", { name: "List models" }));
    expect(await screen.findByText(/cannot ask a server for its models: type the model name/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "List models" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("F-7: a use ticked without the content it needs is said before anything is sent or tested", async () => {
    const w = world({ egress: kept() });
    await openModels(w);
    await screen.findByText("Nothing leaves this computer.");
    fill("http://127.0.0.1:8000", "m");
    fireEvent.click(screen.getByRole("checkbox", { name: "Your apps and suite services" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect((await screen.findByRole("alert")).textContent).toBe("To be used by Your apps and suite services, it must also be allowed to receive: Records from your applications.");
    expect(w.w.to("POST /api/model-egress")).toHaveLength(0);
    expect(screen.getByText(/Tick none and any of them may use it/)).toBeTruthy();
  });
});

describe("remove everything", () => {
  it("needs the exact words typed, and says how many were removed", async () => {
    const w = world();
    w.w.on("POST /api/context/remove-all", () => { w.w.state = stateOf([]); return { removed: 7 }; });
    await open(w);
    tab("Remove everything");
    const button = screen.getByRole("button", { name: "Remove all my context" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const box = screen.getByLabelText(/^To confirm, type/);
    fireEvent.change(box, { target: { value: "remove all my contex" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "Remove all my context" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "remove all my context" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByText("Removed 7 entries.")).toBeTruthy();
    expect(w.w.to("POST /api/context/remove-all")[0].body).toEqual({ confirm: "remove all my context" });
  });
});

describe("keyboard", () => {
  it("moves between the sections with the arrow keys", async () => {
    const w = world();
    await open(w);
    const first = screen.getByRole("tab", { name: "What Sidekick knows" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Add or edit" }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Add or edit" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "Remove everything" }).getAttribute("aria-selected")).toBe("true");
  });
});

// ---- the Sidekick panel ---------------------------------------------------------------------------------------------
const step = (id: string, over: Record<string, unknown> = {}) => ({ step_id: id, app: "tasks", collection: "tasks", values: { title: `Call about ${id}` }, record_id: "", status: "proposed", problems: [], needs_acknowledgement: false, why: "", ...over });
const proposal = (over: Record<string, unknown> = {}) => ({
  proposal_id: "p1", digest: "dg1", rule_id: "chase", rule_title: "Chase overdue invoice",
  source: { app: "invoices", collection: "invoices", record_id: "inv-7", amount: 900, summary: "Invoice 7 for Acme, 900" }, skipped: null,
  steps: [step("s1"), step("s2", { values: { title: "Escalate" }, needs_acknowledgement: true, why: "This one tells the customer's manager." })], ...over,
});

async function ask(reply: Record<string, unknown>, w = world()) {
  const client = { askSidekick: vi.fn(async () => ({ text: "Here is what I found.", ...reply })) } as unknown as DataClient;
  const api = makeContextApi("/", w.fetchMock);
  const opened = vi.fn();
  render(<Sidekick open ctx={{ projectId: "p", section: "Today" }} client={client} onClose={() => {}} context={api} openEntry={opened}
    seed={{ text: "what is overdue", send: true, nonce: 1 }} />);
  await screen.findByText("Here is what I found.");
  return { w, opened };
}

describe("the Sidekick panel", () => {
  it("draws a reply without the new fields exactly as before", async () => {
    await ask({});
    expect(document.querySelector(".sk-cites, .sk-cards, .sk-shaped")).toBeNull();
  });

  it("lists the passages it quoted, open as quotations, with how the words were made", async () => {
    await ask({ topic: "Your documents", extractive: true, citations: [
      { n: 1, source: "files", source_id: "f1", locator: "Contract A, page 3", passage: "Payment is due in 30 days." },
      { n: 2, source: "files", source_id: "f2", locator: "Terms, section 4", passage: "Late fees apply." }] });
    expect(screen.getByText("Quoted from your documents")).toBeTruthy();
    expect(screen.getByText("[1] Contract A, page 3")).toBeTruthy();
    expect(screen.getByText("[2] Terms, section 4")).toBeTruthy();
    const folded = screen.getByText("Payment is due in 30 days.").closest("details")!;
    expect(folded.open).toBe(true);
    cleanup();
    await ask({ grounded: true, citations: [{ n: 1, source: "files", source_id: "f1", locator: "Contract A, page 3", passage: "x" }] });
    expect(screen.getByText("x").closest("details")!.open).toBe(false);
    expect(screen.getByText("Worded by the model you authorized, from your documents")).toBeTruthy();
  });

  it("applies only the step that was clicked", async () => {
    const w = world();
    w.w.on("POST /api/workflows/followup/apply", (b) => ({ status: "ok", results: b.approve.map((id: string) => ({ step_id: id, result: "applied" })) }));
    await ask({ followups: { proposals: [proposal({ steps: [step("s1"), step("s2"), step("s3")] })], context: { applied: [] } } }, w);
    expect(screen.getByText("From: Invoice 7 for Acme, 900")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Apply this step" })).toHaveLength(3);
    fireEvent.click(screen.getAllByRole("button", { name: "Apply this step" })[1]);
    await waitFor(() => expect(w.w.to("POST /api/workflows/followup/apply")).toHaveLength(1));
    expect(w.w.to("POST /api/workflows/followup/apply")[0].body).toEqual({ proposal_id: "p1", digest: "dg1", approve: ["s2"], acknowledge: [] });
    await waitFor(() => expect(screen.getAllByText("Done")).toHaveLength(1));
    expect(screen.getAllByRole("button", { name: "Apply this step" })).toHaveLength(2);       // the other two are untouched
    fireEvent.click(screen.getAllByRole("button", { name: "Apply this step" })[1]);
    await waitFor(() => expect(w.w.to("POST /api/workflows/followup/apply")).toHaveLength(2));
    expect(w.w.to("POST /api/workflows/followup/apply")[1].body.approve).toEqual(["s3"]);
  });

  it("asks for the person's own look before a step that needs it, and then acknowledges only that step", async () => {
    const w = world();
    w.w.on("POST /api/workflows/followup/apply", (b) => ({ status: "ok", results: b.approve.map((id: string) => ({ step_id: id, result: "applied" })) }));
    await ask({ followups: [proposal()] }, w);
    expect(screen.getByText("This one tells the customer's manager.")).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "Apply this step" }) as HTMLButtonElement[];
    expect(buttons[0].disabled).toBe(false);
    expect(buttons[1].disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "I have looked at this and want it" }));
    expect(buttons[1].disabled).toBe(false);
    expect(buttons[0].disabled).toBe(false);
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(w.w.to("POST /api/workflows/followup/apply")).toHaveLength(1));
    expect(w.w.to("POST /api/workflows/followup/apply")[0].body).toEqual({ proposal_id: "p1", digest: "dg1", approve: ["s2"], acknowledge: ["s2"] });
  });

  it("shows a step already done, a blocked step's problems, and a skipped proposal's reason without buttons", async () => {
    await ask({ followups: { proposals: [
      proposal({ steps: [step("s1", { status: "already_applied" }), step("s2", { status: "blocked", problems: ["The Tasks list is full."] })] }),
      proposal({ proposal_id: "p2", rule_title: "Thank a customer", skipped: { reason: "no_match", why: "This invoice is already paid." }, steps: [] })] } });
    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.getByText("The Tasks list is full.")).toBeTruthy();
    expect(screen.getByText("This invoice is already paid.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply this step" })).toBeNull();
  });

  it("shows each reason a step needs a look on its own line", async () => {
    const reasons = ["The amount of this record is not known.", "It needs your explicit OK."];
    await ask({ followups: [proposal({ steps: [step("s1", { needs_acknowledgement: true, why: reasons })] })] });
    for (const r of reasons) expect(screen.getByText(r).tagName).toBe("P");
    expect(screen.getByText(reasons[0])).not.toBe(screen.getByText(reasons[1]));
    expect(document.querySelectorAll(".sk-ack > p")).toHaveLength(2);
  });

  it("when what was proposed has changed, says so and shows the latest", async () => {
    const w = world();
    w.w.on("POST /api/workflows/followup/apply", () => new Fail(409, "stale", "The proposal changed."));
    w.w.on("POST /api/workflows/followup/propose", () => ({ proposals: [proposal({ proposal_id: "p9", digest: "dg9", steps: [step("n1", { values: { title: "Fresh step" } })] })] }));
    await ask({ followups: [proposal()] }, w);
    fireEvent.click(screen.getAllByRole("button", { name: "Apply this step" })[0]);
    expect(await screen.findByText("This changed since you looked. Showing the latest.")).toBeTruthy();
    expect(w.w.to("POST /api/workflows/followup/propose")[0].body).toEqual({ record_id: "inv-7" });
    expect(await screen.findByText("Fresh step")).toBeTruthy();
    expect(screen.queryByText("Call about s1")).toBeNull();
  });

  it("shows what shaped it, linked to the entry's edit form", async () => {
    const { opened } = await ask({ followups: [proposal()], context: { reason: "Your owner preference was used.", applied: [{ entry_id: "e1", key: "followup.owner", value: "Dana", level: "global", ref: "", effect: "follow-ups go to Dana", used_for: "owner" }] } });
    const link = screen.getByRole("link", { name: "Shaped by: follow-ups go to Dana" });
    expect(link.getAttribute("href")).toBe("#/context/e1");
    expect(screen.getByText("Your owner preference was used.")).toBeTruthy();
    fireEvent.click(link);
    expect(opened).toHaveBeenCalledWith("e1");
  });

  it("shows what shaped it in plain words with the value, a rule by its title, and each chip once", async () => {
    await ask({ followups: [proposal()], context: { applied: [
      { entry_id: "e1", key: "followup.owner", label: "Who new follow-up records are assigned to", value: "Procurement lead", level: "global", ref: "", effect: "ignored when there is a label", used_for: "owner" },
      { entry_id: "e1", key: "followup.owner", label: "Who new follow-up records are assigned to", value: "Procurement lead", level: "global", ref: "", used_for: "owner" },
      { entry_id: "e3", key: "followup.max_amount", label: "Never propose a follow-up above", value: 1250000, level: "workflow", ref: "invoice_followup" },
      { entry_id: "e6", key: "followup.rules", label: "Chase overdue", value: { id: "chase", title: "Chase overdue" }, level: "global", ref: "" },
      { entry_id: "e4", key: "net 30", label: "your word “net 30”", value: "pay within 30 days", level: "app", ref: "invoices" }] } });
    const links = screen.getAllByRole("link").map((a) => a.textContent);
    expect(links).toEqual([
      "Shaped by: Who new follow-up records are assigned to: Procurement lead",
      "Shaped by: Never propose a follow-up above: 1,250,000",
      "Shaped by: Chase overdue",
      "Shaped by: your word “net 30”: pay within 30 days",
    ]);
  });

  it("says how many follow-ups are shown when the list was cut, and always shows the notes", async () => {
    await ask({ followups: { proposals: [proposal()], total: 42, shown: 10, truncated: true, notes: ["Invoices older than a year were left out."], context: { applied: [] } } });
    expect(screen.getByText("10 of 42 follow-ups shown")).toBeTruthy();
    expect(screen.getByText("Invoices older than a year were left out.")).toBeTruthy();
    cleanup();
    // not cut: no count, but a note is still shown, even with nothing proposed
    await ask({ followups: { proposals: [], total: 0, shown: 0, truncated: false, notes: ["Nothing is overdue."] } });
    expect(screen.queryByText(/follow-ups shown/)).toBeNull();
    expect(screen.getByText("Nothing is overdue.")).toBeTruthy();
  });
});

describe("the Set up card leads to the one model screen", () => {
  afterEach(() => { resetDeployment(); });

  it("Choose a model on Today opens Settings on its Models tab", async () => {
    // #82's card and #81's tab link meet here: go("settings", "models") is the same link Your context uses
    setDeployment({ sample: false });
    class Real extends MockDataClient {                              // an installed app's own project: no sample data, so the card shows
      async listProjects() { return (await super.listProjects()).map((p) => ({ ...p, sample: false })); }
    }
    const w = world();
    await show(makeDesktopApi("/", w.fetchMock), "#/today", new Real());
    const card = await screen.findByTestId("setup-checklist-today");
    fireEvent.click(within(card).getByRole("button", { name: "Choose a model: open Settings › Models" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(window.location.hash).toBe("#/settings/models");
    expect(await screen.findByRole("form", { name: "Authorize a model address" })).toBeTruthy();
  });
});

// B8-01: a selected model is not necessarily one that can answer. Every screen reads the same status: the pill and the line on Settings ›
// Models, the summary on Your context, the Summary's model rows and the Set up card's first step. Inaccessible (the store is closed: locked,
// cancelled or denied) is never shown as a missing key, and the reverse; what an older app does not say is never shown as usable or done.
describe("B8-01: selected is not available, on every screen", () => {
  const URL_ = "https://models.example.com", NAME = `${URL_} (m1)`;
  const OPEN = { available: true, store: "macos-keychain", words: "Keys are kept encrypted on this computer." };
  const CLOSED = { available: false, words: "This app's credential store is not open, so a key cannot be kept here.", remedy: "Start the app from its launcher window (Start & open).", env_keys: false };
  const ep = (over: Record<string, unknown> = {}) => ({ id: "ep1", url: URL_, model: "m1", boundary: "outside", categories: ["question"], key_env: "", note: "", authorized_at: 1, roles: ["sidekick"], ...over });
  const spare = { id: "ep2", url: "http://spare.lan:8000", model: "qwen", boundary: "inside", categories: ["question"], key_env: "", note: "", authorized_at: 1,
    selected: false, key: "none_needed", usable: true, problem: null, problem_words: "", in_use: false, serves_questions: false };
  const top = (over: Record<string, unknown>) => ({ ...EGRESS(), local_only: false, serving: "ep1", selected: "ep1", ...over });
  const INACCESSIBLE_WORDS = `${NAME} is selected, but it cannot answer now: its key cannot be read (the app's credential store is not open).`;
  const MISSING_WORDS = `${NAME} is selected, but its key is missing: enter it again in Settings › Models.`;
  const MISSING_CLOSED_WORDS = `${NAME} is selected, but its key is missing.`;
  const MISSING_CLOSED_REMEDY = "It can be entered again in Settings › Models once the app's credential store is open; it is not open now. To keep a key: press Start & open in the app's window again.";
  const CONSENT_WORDS = `${NAME} needs your confirmation again: nothing is sent there until you confirm it in Settings › Models.`;
  const HTTPS_RULE = "a key is sent only over https:// to an address outside this computer and its private network";
  const HTTPS_REMEDY = "Use the server's https:// address in Settings › Models.";
  const HTTPS_WORDS = `${NAME} is selected, but it cannot answer now: ${HTTPS_RULE}. ${HTTPS_REMEDY}`;

  interface Case {
    name: string; egress: any; model: RuntimeModel;
    pill: string; tone: string; line: string; keyLine: RegExp | null; done: boolean | null; stepWords: string | null; summary: { label: string; tone: string; why?: string };
  }
  const CASES: Case[] = [
    { name: "none_needed (a keyless server, also while the store is closed)",
      egress: top({ answering: "ep1", selected_problem: null, selected_words: `Your questions go to ${NAME}.`, selected_remedy: null, credentials: CLOSED,
        endpoints: [ep({ selected: true, key: "none_needed", usable: true, problem: null, problem_words: "", in_use: true, serves_questions: true }), spare] }),
      model: { name: "m1", role: "primary", state: "ok", detail: "Selected" },
      pill: "Selected", tone: "ok", line: `Your questions go to ${NAME}.`, keyLine: null, done: true, stepWords: null, summary: { label: "Selected", tone: "ok" } },
    { name: "readable",
      egress: top({ answering: "ep1", selected_problem: null, selected_words: `Your questions go to ${NAME}.`, selected_remedy: null, credentials: OPEN,
        endpoints: [ep({ key_stored: true, selected: true, key: "readable", usable: true, problem: null, problem_words: "", in_use: true, serves_questions: true }), spare] }),
      model: { name: "m1", role: "primary", state: "ok", detail: "Selected" },
      pill: "Selected", tone: "ok", line: `Your questions go to ${NAME}.`, keyLine: /^Key: saved\. This app keeps it/, done: true, stepWords: null, summary: { label: "Selected", tone: "ok" } },
    { name: "inaccessible (locked, cancelled or denied)",
      egress: top({ answering: null, selected_problem: "key_inaccessible", selected_words: INACCESSIBLE_WORDS, selected_remedy: CLOSED.remedy, credentials: CLOSED,
        endpoints: [ep({ key_stored: true, selected: true, key: "inaccessible", usable: false, problem: "key_inaccessible", problem_words: "Its key cannot be read now.", in_use: false, serves_questions: false }), spare] }),
      model: { name: "m1", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key cannot be read (the app's credential store is not open)." },
      pill: "Selected · cannot answer now", tone: "warn", line: `${INACCESSIBLE_WORDS} ${CLOSED.remedy}`,
      keyLine: /^Key: saved, but it cannot be read now\. It is not removed: once the app's credential store opens again, it is used without being entered again\.$/, done: false, stepWords: `${INACCESSIBLE_WORDS} ${CLOSED.remedy}`,
      summary: { label: "Selected · cannot answer now", tone: "warn", why: "Selected, but it cannot answer now: its key cannot be read (the app's credential store is not open)." } },
    { name: "https_required, store closed (a key kept for a plain-http address outside the network: never sent there)",
      egress: top({ answering: null, selected_problem: "https_required", selected_words: HTTPS_WORDS, selected_remedy: HTTPS_REMEDY, credentials: CLOSED,
        endpoints: [ep({ key_stored: true, selected: true, key: "inaccessible", usable: false, problem: "https_required", problem_words: `Nothing is sent to it: ${HTTPS_RULE}. ${HTTPS_REMEDY}`, in_use: false, serves_questions: false }), spare] }),
      model: { name: "m1", role: "primary", state: "warn", detail: `Selected, but it cannot answer now: ${HTTPS_RULE}.` },
      pill: "Selected · cannot answer now", tone: "warn", line: HTTPS_WORDS,
      keyLine: /^Key: saved, but it cannot be read now\. It is not removed\.$/, done: false, stepWords: HTTPS_WORDS,
      summary: { label: "Selected · cannot answer now", tone: "warn", why: `Selected, but it cannot answer now: ${HTTPS_RULE}.` } },
    { name: "missing (the store is open, the saved key is gone)",
      egress: top({ answering: null, selected_problem: "key_missing", selected_words: MISSING_WORDS, selected_remedy: "Enter the key again in Settings › Models.", credentials: OPEN,
        endpoints: [ep({ key_stored: true, selected: true, key: "missing", usable: false, problem: "key_missing", problem_words: "Its key is missing.", in_use: false, serves_questions: false }), spare] }),
      model: { name: "m1", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key is missing." },
      pill: "Selected · key missing", tone: "warn", line: `${MISSING_WORDS} Enter the key again in Settings › Models.`, keyLine: /^Key: missing\. Type it again/,
      done: false, stepWords: `${MISSING_WORDS} Enter the key again in Settings › Models.`,
      summary: { label: "Selected · key missing", tone: "warn", why: "Selected, but it cannot answer now: its key is missing." } },
    { name: "missing while the store is closed (its key file is gone: B8-01 N-FD1)",
      egress: top({ answering: null, selected_problem: "key_missing", selected_words: `${MISSING_CLOSED_WORDS} ${MISSING_CLOSED_REMEDY}`, selected_remedy: MISSING_CLOSED_REMEDY, credentials: CLOSED,
        endpoints: [ep({ key_stored: true, selected: true, key: "missing", usable: false, problem: "key_missing", problem_words: `Its key is missing. ${MISSING_CLOSED_REMEDY}`, in_use: false, serves_questions: false }), spare] }),
      model: { name: "m1", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key is missing, and the app's credential store is not open, so it cannot be entered again yet." },
      pill: "Selected · key missing", tone: "warn", line: `${MISSING_CLOSED_WORDS} ${MISSING_CLOSED_REMEDY}`,
      keyLine: /^Key: missing\. It can be typed again under API key once the app's credential store is open, then Authorize this address again\.$/,
      done: false, stepWords: `${MISSING_CLOSED_WORDS} ${MISSING_CLOSED_REMEDY}`,
      summary: { label: "Selected · key missing", tone: "warn", why: "Selected, but it cannot answer now: its key is missing, and the app's credential store is not open, so it cannot be entered again yet." } },
    { name: "needs_consent",
      egress: top({ answering: null, selected_problem: "needs_consent", selected_words: CONSENT_WORDS, selected_remedy: null, credentials: OPEN,
        endpoints: [ep({ key_stored: true, needs_consent: true, selected: true, key: "readable", usable: false, problem: "needs_consent", problem_words: "It needs your confirmation again.", in_use: false, serves_questions: false }), spare] }),
      model: { name: "m1", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: it needs your confirmation again." },
      pill: "Selected · needs your confirmation", tone: "warn", line: CONSENT_WORDS, keyLine: /^Key: saved\. This app keeps it/, done: false, stepWords: CONSENT_WORDS,
      summary: { label: "Selected · needs your confirmation", tone: "warn", why: "Selected, but it cannot answer now: it needs your confirmation again." } },
    { name: "an older app, store closed (no new fields: the closed store is still seen)",
      egress: { ...EGRESS(), local_only: false, serving: "ep1", credentials: CLOSED, endpoints: [ep({ key_stored: true, in_use: true, serves_questions: true }),
        { ...spare, selected: undefined, key: undefined, usable: undefined, problem: undefined, problem_words: undefined }] },
      model: { name: "m1", role: "primary", state: "ok", detail: "In use" },
      pill: "Selected · cannot answer now", tone: "warn", line: `${INACCESSIBLE_WORDS} ${CLOSED.remedy}`,
      keyLine: /^Key: saved, but it cannot be read now\./, done: false, stepWords: `${INACCESSIBLE_WORDS} ${CLOSED.remedy}`, summary: { label: "Selected", tone: "mut" } },
    { name: "an older app, store open (whether the key can be read is not known)",
      egress: { ...EGRESS(), local_only: false, serving: "ep1", credentials: OPEN, endpoints: [ep({ key_stored: true, in_use: true, serves_questions: true }),
        { ...spare, selected: undefined, key: undefined, usable: undefined, problem: undefined, problem_words: undefined }] },
      model: { name: "m1", role: "primary", state: "ok", detail: "In use" },
      pill: "Selected", tone: "mut", line: `${NAME} is selected to answer your questions.`, keyLine: /^Key: saved\. This app keeps it/,
      done: null, stepWords: `${NAME} is selected to answer your questions.`, summary: { label: "Selected", tone: "mut" } },
  ];
  const pillOf = (row: HTMLElement) => row.querySelector(".pill") as HTMLElement;
  const rowOf = (url: string) => screen.getByText(new RegExp(`^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(`), { selector: ".t" }).closest(".row") as HTMLElement;
  afterEach(() => { resetDeployment(); });

  for (const c of CASES) {
    describe(c.name, () => {
      it("Settings › Models: the pill, the line and the Key line say the same; 'In use' is never shown", async () => {
        const w = world({ egress: c.egress });
        await openModels(w);
        expect(await screen.findByText(c.line)).toBeTruthy();
        const row = rowOf(URL_);
        expect(pillOf(row).textContent).toBe(c.pill);
        expect(pillOf(row).className).toBe(`pill ${c.tone}`);
        expect(pillOf(rowOf("http://spare.lan:8000")).textContent).toBe("Allowed, not selected");
        const keyLine = [...row.querySelectorAll(".s")].map((x) => x.textContent ?? "").find((t) => t.startsWith("Key:"));
        if (c.keyLine) expect(keyLine).toMatch(c.keyLine); else expect(keyLine).toBeUndefined();
        // inaccessible is never worded as a missing key, nor the reverse
        if (c.pill.includes("cannot answer")) expect(document.body.textContent).not.toMatch(/key is missing|Key: missing/);
        if (c.pill.includes("key missing")) expect(document.body.textContent).not.toMatch(/cannot be read now/);
        expect(document.body.textContent).not.toMatch(/In use|answered through|not in use/);
      });

      it("Your context: the summary card says the same line", async () => {
        const w = world({ egress: c.egress });
        await open(w);
        tab("Where your words may go");
        expect(await screen.findByText(c.line)).toBeTruthy();
        expect(document.body.textContent).not.toMatch(/In use|answered through/);
      });

      it("Summary: the model row shows the app's words and state, not 'Primary' alone", () => {
        render(<Overview data={{ ...OVERVIEW, runtime: { ...OVERVIEW.runtime, models: [c.model, { name: "qwen", role: "fallback", state: "mut", detail: c.model.detail === "In use" ? "Allowed, not in use" : "Allowed, not selected" }] } }} go={vi.fn()} />);
        const row = screen.getByText("m1", { selector: ".t" }).closest(".row") as HTMLElement;
        expect(pillOf(row).textContent).toBe(c.summary.label);
        expect(pillOf(row).className).toBe(`pill ${c.summary.tone}`);
        if (c.summary.why) expect(within(row).getByText(c.summary.why)).toBeTruthy();
        expect(pillOf(screen.getByText("qwen", { selector: ".t" }).closest(".row") as HTMLElement).textContent).toBe("Allowed, not selected");
        const models = screen.getByText("Models", { selector: ".eyebrow" }).parentElement as HTMLElement;
        expect(models.textContent).not.toMatch(/Primary|Fallback|In use/);
      });

      it("Summary, where the app's model status is read: the row has the same pill as Settings › Models", async () => {
        setDeployment({ sample: false });
        const rows = [c.model, { name: "qwen", role: "fallback" as const, state: "mut" as const, detail: c.model.detail === "In use" ? "Allowed, not in use" : "Allowed, not selected" }];
        render(<Overview data={{ ...OVERVIEW, runtime: { ...OVERVIEW.runtime, models: rows } }} go={vi.fn()} setup={{ client: new MockDataClient(), egress: async () => c.egress }} />);
        const row = screen.getByText("m1", { selector: ".t" }).closest(".row") as HTMLElement;
        await waitFor(() => expect(pillOf(row).textContent).toBe(c.pill));
        expect(pillOf(row).className).toBe(`pill ${c.tone}`);
        expect(pillOf(screen.getByText("qwen", { selector: ".t" }).closest(".row") as HTMLElement).textContent).toBe("Allowed, not selected");
      });

      it("the Set up card: step 1 is done only when the selected model can answer, else it says why", async () => {
        const s = await readSetup({ client: new MockDataClient(), egress: async () => c.egress });
        expect(s.model).toBe(c.done);
        expect(s.modelWords).toBe(c.stepWords ?? undefined);
        setDeployment({ sample: false });
        render(<SetupChecklist reads={{ client: new MockDataClient(), egress: async () => c.egress }} go={vi.fn()} where="today" />);
        const card = await screen.findByTestId("setup-checklist-today").catch(() => null);
        if (!card) { expect(c.done).toBe(true); return; }      // every counted step done: no card (only possible when the model step is done)
        const step = card.querySelector('[data-step="model"]') as HTMLElement;
        expect(step.getAttribute("data-done")).toBe(c.done === true ? "yes" : c.done === false ? "no" : "unknown");
        if (c.stepWords) expect(within(step).getByText(c.stepWords)).toBeTruthy();
        if (c.done !== true) expect(within(step).queryByText("Done")).toBeNull();
      });
    });
  }

  it("a variable named for the key that is not set is said so, not as a saved key", async () => {
    const eg = top({ answering: null, selected_problem: "key_missing", selected_words: `${NAME} is selected, but its key is missing: the variable LAN_KEY is not set for this app.`, credentials: OPEN,
      endpoints: [ep({ key_env: "LAN_KEY", selected: true, key: "missing", usable: false, problem: "key_missing", in_use: false, serves_questions: false })] });
    await openModels(world({ egress: eg }));
    expect(await screen.findByText(/the variable LAN_KEY is not set for this app\.$/, { selector: "p" })).toBeTruthy();
    expect(screen.getByText("Its key was to be read from the variable named LAN_KEY, which is not set for this app, so no key is sent.")).toBeTruthy();
    expect(screen.queryByText(/^Key: /)).toBeNull();
  });

  it("S8: Confirm again with the store closed sends nothing about the key, says it is kept, and it is", async () => {
    const eg = top({ answering: null, selected_problem: "needs_consent", selected_words: CONSENT_WORDS, credentials: CLOSED,
      endpoints: [ep({ key_stored: true, needs_consent: true, selected: true, key: "inaccessible", usable: false, problem: "needs_consent", in_use: false, serves_questions: false })] });
    const w = world({ egress: eg });
    w.w.on("POST /api/model-egress", (b) => (b.allow_external ? { authorization: { id: "ep1", url: b.url, key_stored: true } } : new Fail(422, "external_not_allowed", "That address is outside your network.")));
    await openModels(w);
    fireEvent.click(await screen.findByRole("button", { name: `Confirm ${URL_} again` }));
    expect(await screen.findByText(`Tick the confirmation below, then Authorize ${URL_} again. Its saved key is kept.`)).toBeTruthy();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();                                     // the store is closed: no key field
    fireEvent.click(screen.getByRole("checkbox", { name: /This address is outside your network\. I understand/ }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    const body = w.w.to("POST /api/model-egress")[0].body;
    expect(body).toEqual({ url: URL_, categories: ["question"], model: "m1", roles: ["sidekick"], allow_external: true });
    for (const k of ["key", "keep_key", "forget_key", "key_env", "key_from_env"]) expect(body).not.toHaveProperty(k);
    expect(await screen.findByText(/Its saved key was kept\./)).toBeTruthy();
  });

  it("S8: Confirm again with the store open also sends nothing about the key (the app keeps it by default)", async () => {
    const eg = top({ answering: null, selected_problem: "needs_consent", selected_words: CONSENT_WORDS, credentials: OPEN,
      endpoints: [ep({ key_stored: true, needs_consent: true, selected: true, key: "readable", usable: false, problem: "needs_consent", in_use: false, serves_questions: false })] });
    const w = world({ egress: eg });
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep1", url: b.url, key_stored: true } }));
    await openModels(w);
    fireEvent.click(await screen.findByRole("button", { name: `Confirm ${URL_} again` }));
    expect(await screen.findByText(/Its saved key is kept\.$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /This address is outside your network\. I understand/ }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: URL_, categories: ["question"], model: "m1", roles: ["sidekick"], allow_external: true });
  });

  it("S8: a key the app did not keep is not said kept", async () => {
    const eg = top({ answering: null, selected_problem: "key_inaccessible", selected_words: INACCESSIBLE_WORDS, credentials: CLOSED,
      endpoints: [ep({ boundary: "inside", key_stored: true, selected: true, key: "inaccessible", usable: false, problem: "key_inaccessible", in_use: false, serves_questions: false })] });
    const w = world({ egress: eg });
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep1", url: b.url, key_stored: false } }));
    await openModels(w);
    await screen.findByText(INACCESSIBLE_WORDS);
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: URL_ } });
    fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: "m1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: URL_, categories: ["question"], model: "m1" });
    expect(await screen.findByText(/^Authorized /)).toBeTruthy();
    expect(screen.queryByText(/Its saved key was kept/)).toBeNull();
  });

  it("the remove box sends forget_key; a blank key field otherwise sends nothing about the key", async () => {
    const eg = top({ answering: "ep1", selected_problem: null, selected_words: `Your questions go to ${NAME}.`, credentials: OPEN,
      endpoints: [ep({ boundary: "inside", key_stored: true, selected: true, key: "readable", usable: true, problem: null, in_use: true, serves_questions: true })] });
    const w = world({ egress: eg });
    w.w.on("POST /api/model-egress", (b) => ({ authorization: { id: "ep1", url: b.url, key_stored: !b.forget_key } }));
    await openModels(w);
    await screen.findByText(`Your questions go to ${NAME}.`);
    const fill = () => {
      fireEvent.change(screen.getByLabelText("Address"), { target: { value: `${URL_}/v1` } });
      fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: "m1" } });
      fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    };
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(1));
    expect(w.w.to("POST /api/model-egress")[0].body).toEqual({ url: `${URL_}/v1`, categories: ["question"], model: "m1" });
    expect(await screen.findByText(/Its saved key was kept\./)).toBeTruthy();
    fill();
    fireEvent.click(screen.getByRole("checkbox", { name: /Remove the key saved for this address and model/ }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(w.w.to("POST /api/model-egress")).toHaveLength(2));
    expect(w.w.to("POST /api/model-egress")[1].body).toEqual({ url: `${URL_}/v1`, categories: ["question"], model: "m1", forget_key: true });
    expect(await screen.findByText(/Its saved key was removed\./)).toBeTruthy();
  });
});

// B8-01 N-L1: Start & open opens the page before the launcher hands the store's key to the app. Every screen that shows the model status
// reads the app's own status again when the page is returned to and, while the store is closed, every 5 seconds until it opens; then the
// timer stops. Only the app's own routes are read: nothing goes to a model server.
describe("B8-01 N-L1: the model status is read again once the store opens", () => {
  const URL_ = "https://models.example.com", NAME = `${URL_} (m1)`;
  const OPEN = { available: true, store: "secret-service", words: "Keys are kept encrypted on this computer." };
  const CLOSED = { available: false, words: "This app's credential store is not open, so a key cannot be kept here.", remedy: "Start the app from its launcher window (Start & open)." };
  const INACCESSIBLE_WORDS = `${NAME} is selected, but it cannot answer now: its key cannot be read (the app's credential store is not open).`;
  const ep = (over: Record<string, unknown>) => ({ id: "ep1", url: URL_, model: "m1", boundary: "outside", categories: ["question"], key_env: "", note: "", authorized_at: 1,
    roles: ["sidekick"], key_stored: true, selected: true, ...over });
  const closed = () => ({ ...EGRESS(), local_only: false, serving: "ep1", selected: "ep1", answering: null, selected_problem: "key_inaccessible",
    selected_words: INACCESSIBLE_WORDS, selected_remedy: CLOSED.remedy, credentials: CLOSED,
    endpoints: [ep({ key: "inaccessible", usable: false, problem: "key_inaccessible", problem_words: "Its key cannot be read now.", in_use: false, serves_questions: false })] });
  const opened = () => ({ ...EGRESS(), local_only: false, serving: "ep1", selected: "ep1", answering: "ep1", selected_problem: null,
    selected_words: `Your questions go to ${NAME}.`, selected_remedy: null, credentials: OPEN,
    endpoints: [ep({ key: "readable", usable: true, problem: null, problem_words: "", in_use: true, serves_questions: true })] });
  const tick = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); await Promise.resolve(); }); };
  const pillOf = (row: HTMLElement) => row.querySelector(".pill") as HTMLElement;
  const setVisibility = (v: "visible" | "hidden") => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });

  beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); });
  afterEach(() => { vi.useRealTimers(); setVisibility("visible"); resetDeployment(); });

  it("Settings › Models: every 5 s while the store is closed, then no more; nothing is asked of the model server", async () => {
    const w = world({ egress: closed() });
    await openModels(w);
    expect(await screen.findByText(`${INACCESSIBLE_WORDS} ${CLOSED.remedy}`)).toBeTruthy();
    const before = w.w.to("GET /api/model-egress").length;
    await tick(5_000);
    await waitFor(() => expect(w.w.to("GET /api/model-egress").length).toBe(before + 1));
    w.w.egress = opened();                                                    // the launcher handed the key over: the store is open
    await tick(5_000);
    expect(await screen.findByText(`Your questions go to ${NAME}.`)).toBeTruthy();
    const row = screen.getByText(`${URL_} (m1)`, { selector: ".t" }).closest(".row") as HTMLElement;
    expect(pillOf(row).textContent).toBe("Selected");
    expect(screen.queryByText(/cannot answer now/)).toBeNull();
    const after = w.w.to("GET /api/model-egress").length;
    await tick(30_000);
    expect(w.w.to("GET /api/model-egress").length).toBe(after);              // open: the timer stopped
    // only the app's own model-status route was read for this; no test, no model list
    expect(w.w.calls.filter((c) => c.path.startsWith("/api/model-egress/"))).toEqual([]);
  });

  it("Settings › Models: a read again keeps what the person was told", async () => {
    const w = world({ egress: closed() });
    w.w.on("POST /api/model-egress", () => new Fail(400, "bad_url", "That is not an address."));
    await openModels(w);
    await screen.findByText(`${INACCESSIBLE_WORDS} ${CLOSED.remedy}`);
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "nonsense" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "The question you ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByText("That is not an address.")).toBeTruthy();
    const before = w.w.to("GET /api/model-egress").length;
    await tick(5_000);
    await waitFor(() => expect(w.w.to("GET /api/model-egress").length).toBe(before + 1));
    expect(screen.getByText("That is not an address.")).toBeTruthy();
  });

  it("Settings › Models: read again when the page is returned to (focus or shown again), not while it is hidden", async () => {
    const w = world({ egress: opened() });
    await openModels(w);
    await screen.findByText(`Your questions go to ${NAME}.`);
    const before = w.w.to("GET /api/model-egress").length;
    await tick(30_000);
    expect(w.w.to("GET /api/model-egress").length).toBe(before);              // the store is open: no timer
    w.w.egress = closed();
    setVisibility("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(w.w.to("GET /api/model-egress").length).toBe(before);
    setVisibility("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText(`${INACCESSIBLE_WORDS} ${CLOSED.remedy}`)).toBeTruthy();
    w.w.egress = opened();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(await screen.findByText(`Your questions go to ${NAME}.`)).toBeTruthy();
  });

  it("Your context: the summary card follows the store opening", async () => {
    const w = world({ egress: closed() });
    await open(w);
    tab("Where your words may go");
    expect(await screen.findByText(`${INACCESSIBLE_WORDS} ${CLOSED.remedy}`)).toBeTruthy();
    w.w.egress = opened();
    await tick(5_000);
    expect(await screen.findByText(`Your questions go to ${NAME}.`)).toBeTruthy();
    const after = w.w.to("GET /api/model-egress").length;
    await tick(30_000);
    expect(w.w.to("GET /api/model-egress").length).toBe(after);
  });

  it("the Set up card: step 1 becomes Done once the store opens; only the model status is polled; then the timer stops", async () => {
    setDeployment({ sample: false });
    let eg: any = closed();
    const egress = vi.fn(async () => eg);
    const client = new MockDataClient();
    const getApps = vi.spyOn(client, "getApps");
    render(<SetupChecklist reads={{ client, egress }} go={vi.fn()} where="today" />);
    const card = await screen.findByTestId("setup-checklist-today");
    const step = () => card.querySelector('[data-step="model"]') as HTMLElement;
    expect(step().getAttribute("data-done")).toBe("no");
    expect(within(step()).getByText(`${INACCESSIBLE_WORDS} ${CLOSED.remedy}`)).toBeTruthy();
    const left = card.querySelector(".hd .s")?.textContent;
    const apps = getApps.mock.calls.length;
    await tick(5_000);
    await waitFor(() => expect(egress).toHaveBeenCalledTimes(2));
    expect(getApps.mock.calls.length).toBe(apps);                              // the timer reads the model status only
    eg = opened();
    await tick(5_000);
    await waitFor(() => expect(step().getAttribute("data-done")).toBe("yes"));
    expect(within(step()).getByText("Done")).toBeTruthy();
    expect(within(card).queryByText(/cannot answer now/)).toBeNull();
    expect(card.querySelector(".hd .s")?.textContent).not.toBe(left);         // one step fewer left
    const calls = egress.mock.calls.length;
    await tick(30_000);
    expect(egress).toHaveBeenCalledTimes(calls);
  });

  it("the Set up card: read again, whole, when the page is returned to", async () => {
    setDeployment({ sample: false });
    let eg: any = opened();
    eg = { ...eg, answering: null, selected_problem: "key_missing", selected_words: `${NAME} is selected, but its key is missing. Enter the key again in Settings › Models.`,
      selected_remedy: "Enter the key again in Settings › Models.", endpoints: [ep({ key: "missing", usable: false, problem: "key_missing" })] };
    const egress = vi.fn(async () => eg);
    const client = new MockDataClient();
    const getApps = vi.spyOn(client, "getApps");
    render(<SetupChecklist reads={{ client, egress }} go={vi.fn()} where="summary" />);
    const card = await screen.findByTestId("setup-checklist-summary");
    expect(card.querySelector('[data-step="model"]')?.getAttribute("data-done")).toBe("no");
    await tick(30_000);
    expect(egress).toHaveBeenCalledTimes(1);                                   // the store is open: nothing polled
    const apps = getApps.mock.calls.length;
    eg = opened();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(card.querySelector('[data-step="model"]')?.getAttribute("data-done")).toBe("yes"));
    expect(getApps.mock.calls.length).toBe(apps + 1);
  });

  it("Summary: the model row follows the store opening, and the Summary is read again", async () => {
    setDeployment({ sample: false });
    let eg: any = closed();
    const egress = vi.fn(async () => eg);
    const retry = vi.fn();
    const rows: RuntimeModel[] = [{ name: "m1", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key cannot be read (the app's credential store is not open).", url: URL_ }];
    render(<Overview data={{ ...OVERVIEW, runtime: { ...OVERVIEW.runtime, models: rows } }} go={vi.fn()} retry={retry} setup={{ client: new MockDataClient(), egress }} />);
    const row = screen.getByText("m1", { selector: ".t" }).closest(".row") as HTMLElement;
    await waitFor(() => expect(egress).toHaveBeenCalled());
    expect(pillOf(row).textContent).toBe("Selected · cannot answer now");
    eg = opened();
    await tick(5_000);
    await waitFor(() => expect(pillOf(row).textContent).toBe("Selected"));
    expect(pillOf(row).className).toBe("pill ok");
    expect(within(row).queryByText(/cannot answer now/)).toBeNull();           // the row's older words are not shown next to it
    expect(retry).toHaveBeenCalled();
    const calls = egress.mock.calls.length;
    await tick(30_000);
    expect(egress).toHaveBeenCalledTimes(calls);
  });
});

// B8-01 N2: on the Summary, a row with a problem has the pill Settings › Models has for that problem, and a row that is not selected never
// has a "Selected …" pill, whatever state an app sends for it. The Set up card says the app's words when the model chosen needs confirming.
describe("B8-01 N2: one pill per problem on the Summary; the confirmation words in Set up", () => {
  const URL_ = "http://b801-consent.test:18443";
  const CONSENT = "Not used: it needs your confirmation again in Settings › Models";
  const consentEgress = (): any => ({ ...EGRESS(), local_only: false, serving: null, selected: null, answering: null, selected_problem: "needs_consent",
    selected_words: "The model you chose for Sidekick needs your confirmation again: its address no longer counts as inside your network. Nothing is sent to it, or to any other model, until you confirm it in Settings › Models.",
    selected_remedy: "Confirm it again in Settings › Models.", credentials: { available: true },
    endpoints: [{ id: "ep1", url: URL_, model: "qa-keyed-1", boundary: "outside", categories: ["question"], key_env: "", note: "", authorized_at: 1, roles: ["sidekick"],
      key_stored: true, needs_consent: true, selected: false, key: "readable", usable: false, problem: "needs_consent",
      problem_words: "Needs your confirmation again: this address now counts as outside your network.", in_use: false, serves_questions: false }] });
  const pillOf = (row: HTMLElement) => row.querySelector(".pill") as HTMLElement;
  afterEach(() => { resetDeployment(); });

  for (const state of ["mut", "warn"] as const) {
    it(`a not-selected row that needs confirming (state "${state}") is "Allowed, not selected", with and without the app's status`, async () => {
      setDeployment({ sample: false });
      const rows: RuntimeModel[] = [{ name: "qa-keyed-1", role: "fallback", state, detail: CONSENT, url: URL_ }];
      const data = { ...OVERVIEW, runtime: { ...OVERVIEW.runtime, models: rows } };
      render(<Overview data={data} go={vi.fn()} />);
      let row = screen.getByText("qa-keyed-1", { selector: ".t" }).closest(".row") as HTMLElement;
      expect(pillOf(row).textContent).toBe("Allowed, not selected");
      expect(pillOf(row).className).toBe("pill mut");
      expect(within(row).getByText(CONSENT)).toBeTruthy();
      expect(row.textContent).not.toMatch(/Selected ·/);
      cleanup();
      const egress = vi.fn(async () => consentEgress());
      render(<Overview data={data} go={vi.fn()} setup={{ client: new MockDataClient(), egress }} />);
      row = screen.getByText("qa-keyed-1", { selector: ".t" }).closest(".row") as HTMLElement;
      await waitFor(() => expect(egress).toHaveBeenCalled());
      await waitFor(() => expect(within(row).getByText(/Needs your confirmation again/)).toBeTruthy());
      expect(pillOf(row).textContent).toBe("Allowed, not selected");
      expect(row.textContent).not.toMatch(/Selected ·/);
    });
  }

  it("a row the app's status says is not selected never gets a Selected pill, even if the row says primary", async () => {
    setDeployment({ sample: false });
    const rows: RuntimeModel[] = [{ name: "qa-keyed-1", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its address needs your confirmation again in Settings › Models.", url: URL_ }];
    const egress = vi.fn(async () => consentEgress());
    render(<Overview data={{ ...OVERVIEW, runtime: { ...OVERVIEW.runtime, models: rows } }} go={vi.fn()} setup={{ client: new MockDataClient(), egress }} />);
    const row = screen.getByText("qa-keyed-1", { selector: ".t" }).closest(".row") as HTMLElement;
    await waitFor(() => expect(pillOf(row).textContent).toBe("Allowed, not selected"));
  });

  it("without the app's status, a selected row's words choose the pill: key missing or cannot answer now", () => {
    const rows: RuntimeModel[] = [
      { name: "a", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key is missing: enter it again in Settings › Models." },
      { name: "b", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key cannot be read (the app's credential store is not open)." },
      { name: "c", role: "primary", state: "warn", detail: "Selected, but it cannot answer now: its key is missing: the variable LAN_KEY is not set for this app." },
    ];
    render(<Overview data={{ ...OVERVIEW, runtime: { ...OVERVIEW.runtime, models: rows } }} go={vi.fn()} />);
    const label = (n: string) => pillOf(screen.getByText(n, { selector: ".t" }).closest(".row") as HTMLElement).textContent;
    expect([label("a"), label("b"), label("c")]).toEqual(["Selected · key missing", "Selected · cannot answer now", "Selected · key missing"]);
  });

  it("the Set up card: no model is selected only because the chosen one needs confirming: the app's words, not the step's text", async () => {
    const eg = consentEgress();
    const s = await readSetup({ client: new MockDataClient(), egress: async () => eg });
    expect(s.model).toBe(false);
    expect(s.modelWords).toBe(eg.selected_words);                               // as the app says it (its remedy is in it already)
    setDeployment({ sample: false });
    render(<SetupChecklist reads={{ client: new MockDataClient(), egress: async () => eg }} go={vi.fn()} where="today" />);
    const step = (await screen.findByTestId("setup-checklist-today")).querySelector('[data-step="model"]') as HTMLElement;
    expect(within(step).getByText(eg.selected_words)).toBeTruthy();
    expect(within(step).queryByText(/Any OpenAI-compatible server/)).toBeNull();
  });

  it("the Set up card: nothing chosen at all keeps the step's own text", async () => {
    const eg = { ...EGRESS(), serving: null, selected: null, answering: null, selected_problem: null, selected_words: "No model is selected for Sidekick." };
    const s = await readSetup({ client: new MockDataClient(), egress: async () => eg });
    expect(s.model).toBe(false);
    expect(s.modelWords).toBeUndefined();
  });
});
