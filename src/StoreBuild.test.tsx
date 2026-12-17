// The installed app's own words and controls (the Mac App Store UI audit): its name, Settings answered by the app, the folders
// the Store build may read, unknown addresses, focus for ⌘K, and a page whose session ended.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockDataClient, TodayApiError, classifyConnectionError } from "./data/client";
import type { AllowedFolders, DesktopApi, LocalSettings, Retention } from "./data/desktop";
import { pageTitle, resetAppIdentity, setAppIdentity } from "./data/appIdentity";

const STORE = { name: "rAIls Apps", store: true };

const retention = (notes: number): Retention => ({
  items: [
    { id: "notes", label: "Your notes and reminders", where: "Today", bytes: 4096, files: 1, complete: true, count: notes,
      count_words: `${notes} notes`, clear: { here: true, words: "Delete all notes and reminders", warning: "They cannot be brought back." } },
    { id: "records", label: "Decisions you made", where: "Approvals", bytes: 2048, files: 1, complete: true, count: null, count_words: null,
      clear: null, kept_because: "Kept so that what was decided can always be checked." },
  ],
  total: { bytes: 6144, files: 2, complete: true },
  sentences: ["Everything here stays on this Mac."],
});

const settings = (notes = 3): LocalSettings => ({
  app: STORE,
  members: { person: { full_name: "Example Person", login: "example" }, agents_active: 0, sentences: ["Only you use this app on this Mac."] },
  security: { rows: [{ label: "Where your data is", value: "On this Mac", detail: "In the storage macOS gives this app alone.", tone: "ok" }] },
  retention: retention(notes),
});

const folders = (granted: string[]): AllowedFolders => ({
  store: true, granted, app: STORE,
  how: "In the rAIls Apps window, choose Folders, then Choose folder…, and pick the folder (or a folder that holds it).",
});

function storeDesktop(over: Partial<DesktopApi> = {}): DesktopApi {
  return {
    features: async () => ({ approvals: true, agents: true, applications: true, app: STORE, settings: true, folders: true }),
    approvals: async () => ({ waiting: [], recent: [], problems: [] }),
    approval: async () => { throw new Error("none"); },
    decide: vi.fn(),
    agents: async () => ({ agents: [], clients: ["generic"], default_days: 30, max_days: 90, grantable: [] }),
    connect: vi.fn(),
    revoke: vi.fn(async () => {}),
    agentSources: vi.fn(async () => []),
    setAgentSources: vi.fn(async () => {}),
    applications: async () => [],
    application: async () => { throw new Error("none"); },
    addRecord: vi.fn(),
    exportApp: async () => ({ name: "x.json", text: "{}" }),
    reviewImport: async () => { throw new Error("none"); },
    importApp: vi.fn(),
    settings: vi.fn(async () => settings()),
    clearKept: vi.fn(async () => ({ cleared: "notes", removed: 3, said: "3 notes were deleted.", retention: retention(0) })),
    folders: vi.fn(async () => folders(["/Users/example/Documents/Contracts"])),
    ...over,
  } as DesktopApi;
}

const show = async (desktop: DesktopApi | null, hash = "", client = new MockDataClient()) => {
  window.location.hash = hash;
  render(<App client={client} desktop={desktop} />);
  await act(async () => { await Promise.resolve(); });
};
const nav = () => screen.getByRole("navigation", { name: "Primary" });

beforeEach(() => { localStorage.clear(); window.location.hash = ""; resetAppIdentity(); });
afterEach(() => { cleanup(); resetAppIdentity(); });

describe("the product's name", () => {
  it("is the installed app's own name in the wordmark and the tab title, with where the person is", async () => {
    await show(storeDesktop(), "#/settings");
    await waitFor(() => expect(document.querySelector(".brand .txt")?.textContent).toBe("rAIls Apps"));
    await waitFor(() => expect(document.title).toMatch(/Settings · rAIls Apps$/));
    await act(async () => { window.location.hash = "#/activity"; });
    await waitFor(() => expect(document.title).toMatch(/Activity · rAIls Apps$/));
    expect(within(nav()).queryByText(/ReDevOps/)).toBeNull();
    expect(screen.queryByText(/Projects renders truth/)).toBeNull();
  });

  it("stays ReDevOps where no installed app answers", async () => {
    await show(null, "#/activity");
    await waitFor(() => expect(document.title).toMatch(/Activity · ReDevOps$/));
  });

  it("puts what needs the person first, and never trusts a long or empty name", () => {
    setAppIdentity({ name: "rAIls Apps", store: true });
    expect(pageTitle("Today", 2)).toBe("(2) Today · rAIls Apps");
    expect(pageTitle("Today", 0, true)).toBe("(?) Today · rAIls Apps");
    setAppIdentity({ name: "x".repeat(61) });
    expect(pageTitle("Today")).toBe("Today · ReDevOps");
    setAppIdentity({ name: "  " });
    expect(pageTitle("Today")).toBe("Today · ReDevOps");
  });
});

describe("Settings answered by the installed app", () => {
  it("shows Members, Security and Retention from the app, with no operator placeholder", async () => {
    await show(storeDesktop(), "#/settings");
    await screen.findByText("How rAIls Apps works for you");
    fireEvent.click(screen.getByRole("tab", { name: "Members" }));
    expect(await screen.findByText(/Example Person/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Security" }));
    expect(await screen.findByText("On this Mac")).toBeTruthy();
    expect(screen.queryByText(/operator/i)).toBeNull();
  });

  it("deletes kept notes only after a second, explicit confirmation, and can be kept", async () => {
    const desk = storeDesktop();
    await show(desk, "#/settings");
    await screen.findByText("How rAIls Apps works for you");
    fireEvent.click(screen.getByRole("tab", { name: "Retention" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete all notes and reminders…" }));
    const group = screen.getByRole("group", { name: "Confirm: Delete all notes and reminders" });
    expect(within(group).getByText(/cannot be brought back/)).toBeTruthy();
    fireEvent.click(within(group).getByRole("button", { name: "Keep them" }));
    expect(desk.clearKept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete all notes and reminders…" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete all notes and reminders" }));
    await waitFor(() => expect(desk.clearKept).toHaveBeenCalledWith("notes"));
    expect(await screen.findByText("3 notes were deleted.")).toBeTruthy();
    expect(screen.getByText(/Kept so that what was decided can always be checked/)).toBeTruthy();
  });

  it("offers About and licences inside the app", async () => {
    await show(storeDesktop(), "#/settings");
    const open = await screen.findByRole("link", { name: "Open About" });
    expect(open.getAttribute("href")).toBe("./about/");
  });
});

describe("Local files in the Store build", () => {
  const openLocal = async (desk: DesktopApi) => {
    await show(desk, "#/sources");
    fireEvent.click(await screen.findByRole("tab", { name: "Add source" }));
    fireEvent.click(screen.getByRole("button", { name: "Local files" }));
  };

  it("starts with no example path, lists the allowed folders and uses one", async () => {
    await openLocal(storeDesktop());
    const input = screen.getByRole("textbox", { name: "Folder path" }) as HTMLInputElement;
    expect(input.value).toBe("");
    const list = await screen.findByTestId("allowed-folders");
    fireEvent.click(within(list).getByRole("button", { name: "Use /Users/example/Documents/Contracts" }));
    expect(input.value).toBe("/Users/example/Documents/Contracts");
  });

  it("says no folder is allowed yet and where to allow one", async () => {
    await openLocal(storeDesktop({ folders: vi.fn(async () => folders([])) }));
    const list = await screen.findByTestId("allowed-folders");
    expect(list.textContent).toMatch(/has not been allowed to read any folder yet/);
    expect(list.textContent).toMatch(/In the rAIls Apps window, choose Folders/);
  });

  it("shows nothing about allowed folders outside the Store build", async () => {
    await openLocal(storeDesktop({ folders: vi.fn(async () => ({ store: false, granted: [], app: { name: "Agentic Apps", store: false } })) }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId("allowed-folders")).toBeNull();
  });
});

describe("failure words in the installed app", () => {
  it("speak of the app on this computer, not of a server or an administrator", () => {
    setAppIdentity({ name: "rAIls Apps", store: true });
    for (const status of [0, 500, 503]) {
      const p = classifyConnectionError(new TodayApiError(status, "x", "x"));
      expect(`${p.title} ${p.detail}`).not.toMatch(/server|runtime|administrator/i);
      expect(p.title).toMatch(/The app/);
    }
    const signedOut = classifyConnectionError(new TodayApiError(401, "unauthenticated", "x"));
    expect(signedOut.detail).toMatch(/rAIls Apps window/);
    expect(signedOut.detail).not.toMatch(/administrator/);
  });

  it("keep the hosted words where no installed app answers", () => {
    expect(classifyConnectionError(new TodayApiError(500, "x", "x")).title).toBe("The runtime isn't responding");
    expect(classifyConnectionError(new TodayApiError(401, "x", "x")).title).toBe("This deployment didn't accept your sign-in");
  });
});

describe("addresses, focus and the header", () => {
  it("an unknown address opens Today and replaces the address, so Back does not return to it", async () => {
    await show(null, "#/no-such-place");
    await waitFor(() => expect(window.location.hash).toBe("#/today"));
  });

  it("⌘K opens Sidekick with the cursor in its box, and Escape closes it", async () => {
    await show(null, "#/today");
    await screen.findByText("5 things need your decision.");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const box = await screen.findByPlaceholderText("Tell Sidekick what you want done…");
    await waitFor(() => expect(document.activeElement).toBe(box));
    const panel = screen.getByRole("complementary", { hidden: true, name: "Sidekick" });
    expect(panel.getAttribute("aria-hidden")).not.toBe("true");
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(panel.getAttribute("aria-hidden")).toBe("true"));
  });

  it("the project name in the header is a label, not a fake menu", async () => {
    await show(null, "#/today");
    await screen.findByText("5 things need your decision.");
    const proj = document.querySelector(".proj")!;
    expect(proj.textContent).not.toMatch(/▾/);
    expect(proj.tagName).toBe("DIV");
  });

  it("a page whose session ended asks nothing about a project it was never told about", async () => {
    const client = new MockDataClient();
    const projects = vi.spyOn(client, "listProjects").mockRejectedValue(new TodayApiError(401, "unauthenticated", "no session"));
    const notes = vi.spyOn(client, "getNotifications");
    await show(null, "#/today", client);
    await waitFor(() => expect(projects).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByTestId("deployment-wait")).toBeTruthy();
    expect(notes).not.toHaveBeenCalled();
  });
});
