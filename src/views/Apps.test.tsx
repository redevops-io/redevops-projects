import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { Apps } from "./Apps";
import { MockDataClient } from "../data/client";
import { TodayApiError } from "../data/mockToday";
import type { AppCapability, ConnectOutcome } from "../data/types";
import { setDeployment, resetDeployment } from "../data/deployment";

const slack = (over: Partial<AppCapability> = {}): AppCapability => ({
  provider: "slack", display_name: "Slack", used_for: "Team notifications.", state: "NOT_CONNECTED", health: "mut", verified: "",
  capabilities: [], setup_url: "", manual_steps: ["Copy the Bot User OAuth Token."], required_scopes: [],
  credential_fields: [{ name: "access_token", label: "Bot User OAuth Token", secret: true }],
  storage_note: "This app checks it with Slack first and keeps it only if it works.",
  what_it_does: "Nothing in this version reads from Slack yet.", source_runtime: "connector", source_refs: ["app:slack"], ...over,
});

/** A served deployment in miniature: the list and the outcome are whatever the server says. */
class Served extends MockDataClient {
  apps: AppCapability[] = [slack()];
  sent: Record<string, string>[] = [];
  answer: ConnectOutcome | Error = { provider: "slack", state: "VERIFIED_READ", connected: true, detail: "Connected to Slack as T0. The key was checked and saved." };
  async getApps(): Promise<AppCapability[]> { return this.apps; }
  async connectApp(_p: string, fields: Record<string, string> = {}) {
    this.sent.push(fields);
    if (this.answer instanceof Error) throw this.answer;
    if (this.answer.connected) this.apps = [slack({ state: "VERIFIED_READ", health: "ok", verified: "Checked with Slack 2026-12-17 10:00 · T0", can_disconnect: true, can_check: true })];
    return this.answer;
  }
  disconnected = 0;
  async disconnectApp() { this.disconnected++; this.apps = [slack()]; return { provider: "slack", state: "NOT_CONNECTED", connected: false, detail: "Slack is disconnected and its saved key was deleted." }; }
}

function openSlack() {
  fireEvent.click(screen.getByText("Available"));
  const card = screen.getByText("Slack").closest(".appcard") as HTMLElement;
  fireEvent.click(within(card).getByText("Connect"));
  return card;
}

describe("Apps view", () => {
  it("sends the typed key, shows the server's answer and lists the app as connected only when the server says so", async () => {
    setDeployment({ sample: false });
    const c = new Served();
    render(<Apps client={c} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Nothing is connected yet. Open the Available tab to connect an app.")).toBeTruthy());
    const card = openSlack();
    expect(within(card).getByText(/checks it with Slack first/)).toBeTruthy();
    fireEvent.change(within(card).getByLabelText("Bot User OAuth Token"), { target: { value: "xoxb-typed" } });
    fireEvent.click(within(card).getByText("Connect & verify"));
    await waitFor(() => expect(screen.getByText(/Connected to Slack as T0/)).toBeTruthy());
    expect(c.sent).toEqual([{ access_token: "xoxb-typed" }]);
    const connected = screen.getByText("Slack").closest(".appcard") as HTMLElement;
    expect(within(connected).getByText(/Checked with Slack/)).toBeTruthy();
    fireEvent.click(within(connected).getByText("Details"));
    expect(within(connected).getByText(/Nothing in this version reads from Slack/)).toBeTruthy();
    fireEvent.click(within(connected).getByText("Disconnect"));
    await waitFor(() => expect(screen.getByText(/saved key was deleted/)).toBeTruthy());
    expect(c.disconnected).toBe(1);
    resetDeployment();
  });

  it("keeps the card and says why when the app refused the key", async () => {
    setDeployment({ sample: false });
    const c = new Served();
    c.answer = { provider: "slack", state: "NOT_CONNECTED", connected: false, detail: "Slack did not accept the Bot User OAuth Token. Nothing was saved." };
    render(<Apps client={c} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Available")).toBeTruthy());
    const card = openSlack();
    fireEvent.change(within(card).getByLabelText("Bot User OAuth Token"), { target: { value: "xoxb-bad" } });
    fireEvent.click(within(card).getByText("Connect & verify"));
    await waitFor(() => expect(within(card).getByRole("alert").textContent).toMatch(/did not accept/));
    expect(within(card).getByText("Not connected")).toBeTruthy();
    resetDeployment();
  });

  it("shows a refusal of the request itself in the server's words", async () => {
    setDeployment({ sample: false });
    const c = new Served();
    c.answer = new TodayApiError(409, "error", "This app has no secure place to keep the key yet, so nothing was checked or saved.");
    render(<Apps client={c} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Available")).toBeTruthy());
    const card = openSlack();
    fireEvent.click(within(card).getByText("Connect & verify"));
    await waitFor(() => expect(within(card).getByRole("alert").textContent).toMatch(/no secure place/));
    resetDeployment();
  });

  it("makes no storage promise the server did not make", async () => {
    const c = new Served();
    c.apps = [slack({ storage_note: undefined })];
    render(<Apps client={c} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Available")).toBeTruthy());
    const card = openSlack();
    expect(within(card).queryByText(/credential broker/)).toBeNull();
    expect(within(card).queryByText(/🔒/)).toBeNull();
  });

  it("adds the desktop app's notes and business applications beside the shipped cards", async () => {
    setDeployment({ sample: false });
    const c = new Served();
    c.apps = [slack({ storage_note: undefined, what_it_does: undefined })];
    const twenty = slack({ provider: "twenty", display_name: "Twenty CRM", used_for: "Deals for the Revenue dashboard.", storage_note: undefined,
                           credential_fields: [{ name: "api_key", label: "API key", secret: true }] });
    c.getAppsConnectInfo = async () => ({ storage_note: "Kept encrypted on this computer.", connector_note: "What a connection does in this version: it is checked and kept.",
                                          business_apps: [twenty] });
    render(<Apps client={c} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Available")).toBeTruthy());
    fireEvent.click(screen.getByText("Available"));
    expect(screen.getByRole("note").textContent).toMatch(/What a connection does in this version/);
    const card = screen.getByText("Twenty CRM").closest(".appcard") as HTMLElement;
    fireEvent.click(within(card).getByText("Connect"));
    expect(within(card).getByText(/Kept encrypted on this computer/)).toBeTruthy();
    resetDeployment();
  });

  it("the sample build still connects its demo apps", async () => {
    const spy = vi.spyOn(MockDataClient.prototype, "connectApp");
    render(<Apps client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("WhatsApp Business")).toBeTruthy());
    fireEvent.click(screen.getByText("Available"));
    const gmail = screen.getByText("Gmail").closest(".appcard") as HTMLElement;
    fireEvent.click(within(gmail).getByText("Connect"));
    fireEvent.change(within(gmail).getByLabelText("Google OAuth access token"), { target: { value: "ya29.sample" } });
    fireEvent.click(within(gmail).getByText("Connect & verify"));
    await waitFor(() => expect(screen.getByText(/sample: nothing was checked/)).toBeTruthy());
    expect(spy).toHaveBeenCalledWith("gmail", { access_token: "ya29.sample" });
    spy.mockRestore();
  });
});
