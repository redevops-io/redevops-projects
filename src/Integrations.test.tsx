import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { MockDataClient } from "./data/client";
import { makeDesktopApi } from "./data/desktop";
import { makeFixture, type Fixture } from "./testing/integrationsFixture";
import { violations } from "./testing/axe";

// The integration screens against the stand-in for the app's routes (src/testing/integrationsFixture.ts: the contract's answers, recorded from the app's
// own routes after a run against its simulators). What is asserted is what a person sees and what the app is sent, never how the screens are built.
type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let fx: Fixture;

async function open(hash: string, over?: (s: J) => void, opts?: Parameters<typeof makeFixture>[1]) {
  fx = makeFixture(over, opts);
  window.location.hash = hash;
  render(<App client={new MockDataClient()} desktop={makeDesktopApi("", fx.fetch)} />);
  await act(async () => { await Promise.resolve(); });
  return fx;
}
const nav = () => screen.getByRole("navigation", { name: "Primary" });
const type = (el: HTMLElement, text: string) => fireEvent.change(el, { target: { value: text } });
const posts = (re: RegExp) => fx.changes().filter((c) => re.test(`${c.method} ${c.path}`));

beforeEach(() => { localStorage.clear(); window.location.hash = ""; });
afterEach(cleanup);

describe("the screens are offered only where the app says so", () => {
  it("not at all without the flag, and a deep link says it is part of the installed app", async () => {
    await open("#/permissions", undefined, { features: { integrations: false } });
    expect(await screen.findByText("This screen is part of the installed app.")).toBeTruthy();
    expect(within(nav()).queryByText("Other services")).toBeNull();
    expect(fx.calls.some((c) => c.path.startsWith("/api/integrations/"))).toBe(false);          // nothing was even asked for
  });

  it("beside Approvals, Activity and Connections when it has it", async () => {
    await open("#/approvals");
    await screen.findByRole("heading", { name: "Approvals" });
    expect(await screen.findByRole("button", { name: "Allowed on its own" })).toBeTruthy();
    fireEvent.click(within(nav()).getByRole("button", { name: "Activity" }));
    expect(await screen.findByRole("button", { name: "Sent and done" })).toBeTruthy();
    fireEvent.click(within(nav()).getByRole("button", { name: "Connections" }));
    expect(await screen.findByRole("button", { name: "Other services" })).toBeTruthy();
  });

  it("a part the descriptors switch off says so, and asks for nothing else", async () => {
    await open("#/permissions", undefined, { descriptorFeatures: { policies: false } });
    expect(await screen.findByText("Standing permissions is not available in this installation.")).toBeTruthy();
    expect(fx.calls.some((c) => c.path.includes("/policies"))).toBe(false);
  });
});

describe("what Sidekick may do on its own", () => {
  it("lists each permission in words with what has been used and when it ends, and nothing else", async () => {
    await open("#/permissions");
    const row = (await screen.findByText(/Send, by email, to people who wrote to you first: asking for a missing detail\./)).closest(".row") as HTMLElement;
    expect(within(row).getByText(/3 of 10 messages used; no spending allowed; ends/)).toBeTruthy();
    expect(within(row).getByText("On")).toBeTruthy();
    expect(screen.getByText("Make these changes on its own: Create an opportunity in your CRM; Add or update a person in your CRM.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "How much has been used" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/binding|fingerprint|idempotency|tenant|effect_id/i);
  });

  it("says plainly that nothing runs on its own when nothing is allowed (no sample data)", async () => {
    await open("#/permissions", (s) => { s.policies.items = []; s.policies.total = 0; s.usage.groups = []; });
    expect(await screen.findByText(/You have not allowed Sidekick to do anything on its own\. Every message and change waits for your approval\./)).toBeTruthy();
  });

  it("stops everything after one confirmation, shows it, and lets it act again after another", async () => {
    await open("#/permissions");
    const bar = await screen.findByRole("region", { name: "Stop everything" });
    fireEvent.click(within(bar).getByRole("button", { name: "Stop everything" }));
    const ask = within(bar).getByRole("group", { name: "Stop everything now?" });
    expect(posts(/kill-switch/)).toHaveLength(0);                                                       // asking is not doing
    fireEvent.click(within(ask).getByRole("button", { name: "Not now" }));
    expect(posts(/kill-switch/)).toHaveLength(0);
    fireEvent.click(within(bar).getByRole("button", { name: "Stop everything" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Yes, stop everything" }));
    expect(await within(bar).findByText(/Everything is stopped\./)).toBeTruthy();
    expect(posts(/kill-switch/)).toHaveLength(1);
    expect(posts(/kill-switch/)[0].body).toEqual({ on: true });
    expect(posts(/kill-switch/)[0].headers["Idempotency-Key"]).toMatch(/^ui-/);
    expect((await screen.findAllByText("Stopped for everything")).length).toBeGreaterThan(0);          // every permission now says so
    fireEvent.click(within(bar).getByRole("button", { name: "Let Sidekick act on its own again" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Yes, let it act again" }));
    await within(bar).findByText(/Sidekick acts on its own only inside what you allowed/);
    expect(posts(/kill-switch/)[1].body).toEqual({ on: false });
  });

  it("gives a new permission from the form the app sent: nothing sent until it is valid, the end date defaults, and the answer's own words show beside the field", async () => {
    await open("#/permissions");
    fireEvent.click(await screen.findByRole("button", { name: "Allow something new" }));
    const form = await screen.findByRole("form", { name: "Allow something new" });
    await within(form).findByLabelText(/Most messages in total/);
    // the default end is about 30 days out, and nothing is chosen for the person beyond that
    const ends = within(form).getByLabelText(/Ends on/) as HTMLInputElement;
    expect(ends.type).toBe("datetime-local");
    expect(ends.value).not.toBe("");
    fireEvent.click(within(form).getByRole("button", { name: "Allow this" }));
    const summary = await screen.findByRole("alert", { name: "Some answers need another look" });
    expect(within(summary).getByText("Choose a channel.")).toBeTruthy();
    expect(within(summary).getByText("Choose at least one kind of message.")).toBeTruthy();
    expect(posts(/policies/)).toHaveLength(0);
    // the kinds that always need the person are named and cannot be chosen
    expect(within(form).getByText(/Always needs you, so it cannot be chosen here: .*a discount/i)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/^Channel/), { target: { value: "email" } });
    fireEvent.change(within(form).getByLabelText(/Who it may write to/), { target: { value: "inbound_leads" } });
    fireEvent.click(within(form).getByLabelText(/Asking for a missing detail/));
    fireEvent.click(within(form).getByLabelText(/email\.message\.send/));
    type(within(form).getByLabelText(/Most messages in total/), "4");
    fireEvent.click(within(form).getByRole("button", { name: "Allow this" }));
    await waitFor(() => expect(posts(/POST \/api\/integrations\/v1\/policies$/)).toHaveLength(1));
    const sent = posts(/POST \/api\/integrations\/v1\/policies$/)[0];
    expect(sent.body).toMatchObject({ authority: "standing_policy", binding_id: "mail-direct", channel: "email", recipient_selector: "inbound_leads", message_classes: ["missing_info_request"], operations: ["email.message.send"], max_calls: 4, currency: "USD", spend_limit_minor: 0 });
    expect(sent.headers["Idempotency-Key"]).toMatch(/^ui-/);
    expect(await screen.findByText(/This permission/)).toBeTruthy();                                   // opens the new permission
    expect(screen.getByText(/0 of 4 messages used/)).toBeTruthy();
  });

  it("shows the app's refusal beside the field it is about, and keeps what was typed", async () => {
    await open("#/permissions");
    fireEvent.click(await screen.findByRole("button", { name: "Allow something new" }));
    const form = await screen.findByRole("form", { name: "Allow something new" });
    await within(form).findByLabelText(/Most messages in total/);
    fireEvent.change(within(form).getByLabelText(/^Channel/), { target: { value: "email" } });
    fireEvent.change(within(form).getByLabelText(/Who it may write to/), { target: { value: "inbound_leads" } });
    fireEvent.click(within(form).getByLabelText(/Asking for a missing detail/));
    fireEvent.click(within(form).getByLabelText(/email\.message\.send/));
    type(within(form).getByLabelText(/Most messages in total/), "4");
    fx.fail("POST /api/integrations/v1/policies", 422, "invalid", "Some answers need another look.", { fields: [{ path: "/max_calls", code: "max", message: "At most 1,000,000." }] });
    fireEvent.click(within(form).getByRole("button", { name: "Allow this" }));
    expect((await screen.findAllByText("At most 1,000,000.")).length).toBeGreaterThan(0);
    expect((within(form).getByLabelText(/Most messages in total/) as HTMLInputElement).value).toBe("4");
  });

  it("changing a permission says it makes a new one and ends this one, then does exactly that", async () => {
    await open("#/permissions/pol-info");
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/A permission is never changed in place\. Saving gives a new permission/)).toBeTruthy();
    const form = screen.getByRole("form", { name: "Change this permission" });
    await within(form).findByLabelText(/Most messages in total/);
    type(within(form).getByLabelText(/Most messages in total/), "25");
    fireEvent.click(within(form).getByRole("button", { name: "Give the new permission and end this one" }));
    await waitFor(() => expect(posts(/pol-info\/revise/)).toHaveLength(1));
    expect(posts(/pol-info\/revise/)[0].body).toMatchObject({ max_calls: 25 });
    expect(posts(/pol-info\/revise/)[0].body.binding_id).toBeUndefined();                              // a connection is not changed by changing a permission
    expect(fx.state.policies.items.find((p: J) => p.policy_id === "pol-info").state).toBe("revoked");
    expect(await screen.findByText(/0 of 25 messages used/)).toBeTruthy();
    expect(screen.getByText("Replaces")).toBeTruthy();
  });

  it("taking a permission back asks first, keeps the reason, and says it ended", async () => {
    await open("#/permissions/pol-info");
    fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
    const ask = screen.getByRole("group", { name: "Take this permission back?" });
    expect(posts(/revoke/)).toHaveLength(0);
    type(within(ask).getByLabelText(/Why/), "no longer needed");
    fireEvent.click(within(ask).getByRole("button", { name: "Yes, take it back" }));
    await waitFor(() => expect(posts(/pol-info\/revoke/)).toHaveLength(1));
    expect(posts(/pol-info\/revoke/)[0].body).toEqual({ reason: "no longer needed" });
    expect(await screen.findByText("Taken back")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull();                         // nothing left to do to it
  });

  it("pauses and resumes one permission, and can watch without allowing", async () => {
    await open("#/permissions/pol-info");
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    expect(await screen.findByText(/Paused\. It allows nothing until you resume it\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await screen.findByRole("button", { name: "Pause" });
    fireEvent.click(screen.getByRole("button", { name: "Only watch" }));
    expect(await screen.findByText("Watching only")).toBeTruthy();
    expect(posts(/pol-info\/mode/)[0].body).toMatchObject({ mode: "shadow" });
    expect(posts(/pol-info\/mode/)[0].body.reason).toBeTruthy();
  });

  it("shows what ran under a permission and opens its record", async () => {
    await open("#/permissions/pol-info");
    expect(await screen.findByText("What ran under it")).toBeTruthy();
    const link = (await screen.findAllByRole("button", { name: /Open the record from/ }))[0];
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: /Message to l\*\*\*@example\.invalid/ })).toBeTruthy();
    expect(window.location.hash).toMatch(/^#\/receipts\/[0-9a-f]{64}$/);
  });
});

describe("what was sent and done", () => {
  it("counts by outcome, shows what went out unconfirmed first, and changes nothing by looking", async () => {
    await open("#/receipts");
    expect(await screen.findByRole("region", { name: "Not confirmed" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Not confirmed" }).textContent).toMatch(/2 items went out but were never confirmed\. Nothing will send them again by itself\./);
    const group = screen.getByRole("group", { name: "Show" });
    expect(within(group).getByRole("button", { name: /Sent, but not confirmed \(2\)/ })).toBeTruthy();
    fireEvent.click(within(group).getByRole("button", { name: /Sent, but not confirmed/ }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Open: / }).length).toBe(2));
    expect(fx.changes()).toHaveLength(0);
  });

  it("an unconfirmed message is checked with the provider once, on request, and nothing is resent", async () => {
    await open("#/receipts");
    const first = fx.state.unknown_effects[0] as string;
    await screen.findByRole("region", { name: "Not confirmed" });
    window.location.hash = `#/receipts/${first}`;
    expect((await screen.findAllByText(/Nothing will send it again\./)).length).toBeGreaterThan(0);
    expect(posts(/reconcile/)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Ask the provider what happened" }));
    expect(await screen.findByText("The provider confirms it went out.")).toBeTruthy();
    expect(posts(/reconcile/)).toHaveLength(1);
    expect(posts(/reconcile/)[0].path).toMatch(/\/receipts\/[0-9a-f]{64}\/reconcile$/);
    expect(screen.queryByRole("button", { name: "Ask the provider what happened" })).toBeNull();
    expect(posts(/send|retry/)).toHaveLength(0);
  });

  it("when the provider has no trace, only a person with a reason lets it be tried again, and that sends nothing", async () => {
    await open("#/receipts");
    const second = fx.state.unknown_effects[1] as string;
    await screen.findByRole("region", { name: "Not confirmed" });
    window.location.hash = `#/receipts/${second}`;
    fireEvent.click(await screen.findByRole("button", { name: "Ask the provider what happened" }));
    expect((await screen.findAllByText(/probably never sent/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Let it be tried again…/ }));
    const ask = screen.getByRole("group", { name: "Let this be tried again" });
    fireEvent.click(within(ask).getByRole("button", { name: "Let it be tried again" }));
    expect(await within(ask).findByText("Give a reason of a few words; it is kept with the record.")).toBeTruthy();
    expect(posts(/release/)).toHaveLength(0);
    type(within(ask).getByLabelText(/Why is it safe to try again/), "the provider has no trace of it");
    fireEvent.click(within(ask).getByRole("button", { name: "Let it be tried again" }));
    expect(await screen.findByText(/Nothing was sent\. The workflow can ask again/)).toBeTruthy();
    expect(posts(/release/)[0].body).toEqual({ reason: "the provider has no trace of it" });
  });

  it("a record says what allowed it and links to the permission, and shows the steps in order", async () => {
    await open("#/receipts");
    const msg = fx.state.receipts.items.find((r: J) => r.state === "sent" && r.authority.kind === "standing_policy");
    window.location.hash = `#/receipts/${msg.effect_id}`;
    expect(await screen.findByText("What happened, step by step")).toBeTruthy();
    expect(screen.getByText("Standing permission pol-info")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    expect(await screen.findByText("What ran under it")).toBeTruthy();
  });

  it("follows one lead from arrival to the message, in words, and links to the records", async () => {
    await open("#/receipts");
    fireEvent.click(await screen.findByRole("tab", { name: "What happened to each one" }));
    fireEvent.click(await screen.findByRole("button", { name: /Open what happened to Ada Example/ }));
    expect(await screen.findByText("The lead arrived")).toBeTruthy();
    expect(screen.getByText(/Scored \d+ of \d+ against your criteria/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Open the record/ }).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/followup_planned|identity_resolved/);
  });

  it("is honest when nothing has happened yet", async () => {
    await open("#/receipts", (s) => { s.receipts.items = []; s.receipts.total = 0; s.timeline_subjects.items = []; });
    expect(await screen.findByText(/Nothing has been sent or changed yet\./)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Not confirmed" })).toBeNull();
  });
});

describe("connections to other services", () => {
  it("lists each connection by what it is, whether it is set up and what is still needed, with no way of connecting preferred", async () => {
    await open("#/services");
    const cards = await screen.findAllByRole("group", { name: /Gmail API/ });
    expect(cards.length).toBe(3);
    const modes = cards.map((c) => c.textContent!.match(/your own account|a server you run|a managed service/i)?.[0].toLowerCase());
    expect(new Set(modes)).toEqual(new Set(["your own account", "a server you run", "a managed service"]));
    expect(screen.getAllByText("Setup needed").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/The product has no connectivity check for this provider/).length).toBeGreaterThan(0);
    expect(screen.getByText(/someone bills for this connection/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/recommended|preferred|best|default/i);
  });

  it("takes a credential in a hidden box, sends it once, and never shows it again", async () => {
    await open("#/services", (s) => { for (const b of s.bindings.items) { b.credential.present = false; } });
    const card = (await screen.findAllByRole("group", { name: /Twenty/ }))[0];
    fireEvent.click(within(card).getByRole("button", { name: "Add the credential" }));
    const box = within(card).getByLabelText(/The credential for/) as HTMLInputElement;
    expect(box.type).toBe("password");
    const secret = "tw-" + "0123456789abcdef";
    type(box, secret);
    fireEvent.click(within(card).getByRole("button", { name: "Store it" }));
    expect(await within(card).findByText("Stored. It is not shown again.")).toBeTruthy();
    expect(posts(/credential/)).toHaveLength(1);
    expect(posts(/credential/)[0].body).toEqual({ value: secret });
    expect(document.body.innerHTML).not.toContain(secret);
    expect(within(card).queryByLabelText(/The credential for/)).toBeNull();
  });

  it("changing an address that permissions depend on says what ends and asks again before it does", async () => {
    await open("#/services");
    const card = (await screen.findAllByRole("group", { name: /Gmail API, your own account/ }))[0];
    fireEvent.click(within(card).getByRole("button", { name: "Change its address" }));
    type(within(card).getByLabelText("Address of the service"), "http://127.0.0.1:9000");
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    const ask = await within(card).findByRole("group", { name: "This ends permissions" });
    expect(within(ask).getByText(/Standing permission pol-info/)).toBeTruthy();
    expect(posts(/PUT .*bindings\/mail-direct$/)[0].body.confirm_voids).toBeUndefined();
    fireEvent.click(within(ask).getByRole("button", { name: "Yes, change it and end these" }));
    await waitFor(() => expect(posts(/PUT .*bindings\/mail-direct$/)).toHaveLength(2));
    expect(posts(/PUT .*bindings\/mail-direct$/)[1].body).toMatchObject({ base_url: "http://127.0.0.1:9000", confirm_voids: true });
  });

  it("adds a connection from the form the app sent; no mode is chosen for the person", async () => {
    await open("#/services");
    fireEvent.click(await screen.findByRole("button", { name: "Add a connection" }));
    const form = await screen.findByRole("form", { name: "Add a connection" });
    const mode = await within(form).findByRole("group", { name: /How it is connected/ });
    expect((within(mode).getAllByRole("radio") as HTMLInputElement[]).some((r) => r.checked)).toBe(false);
    fireEvent.click(within(form).getByRole("button", { name: "Add it" }));
    expect(await screen.findByRole("alert", { name: "Some answers need another look" })).toBeTruthy();
    expect(posts(/POST .*\/bindings$/)).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText(/Service/), { target: { value: "gmail" } });
    fireEvent.click(within(mode).getByLabelText(/A managed service/));
    fireEvent.click(within(form).getByLabelText(/A test account/));
    type(within(form).getByLabelText(/Name of the stored credential/), "ref/new");
    fireEvent.click(within(form).getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(posts(/POST .*\/bindings$/)).toHaveLength(1));
    expect(posts(/POST .*\/bindings$/)[0].body).toMatchObject({ provider: "gmail", mode: "managed", environment: "sandbox", credential_ref: "ref/new" });
  });

  it("switching shows what ends, asks to confirm what was shown, and then names what to give again", async () => {
    await open("#/services");
    fireEvent.click(await screen.findByRole("tab", { name: "Which one is used" }));
    const role = (await screen.findByText("Email to your customers")).closest(".card") as HTMLElement;
    expect(within(role).getByText(/^Using: Gmail API: your own account/)).toBeTruthy();
    fireEvent.click(within(role).getByRole("button", { name: /See what would change if you use: Gmail API: a server you run/ }));
    const prev = await within(role).findByRole("group", { name: "What switching would do" });
    expect(within(prev).getByText(/Standing permission pol-info/)).toBeTruthy();
    expect(within(prev).getByText(/Nothing follows you to the new one/)).toBeTruthy();
    expect(posts(/switch/)).toHaveLength(0);
    fireEvent.click(within(prev).getByRole("button", { name: "Switch" }));
    const done = await screen.findByRole("region", { name: "Switched" });
    expect(within(done).getByText(/ended\./)).toBeTruthy();
    expect(within(done).getByRole("button", { name: "Go to what Sidekick may do on its own" })).toBeTruthy();
    expect(posts(/roles\/messaging\.email\/switch$/)[0].body).toMatchObject({ to_binding_id: "mail-self", preview_digest: expect.stringMatching(/^d-/) });
    expect(fx.state.roles.items.find((r: J) => r.role === "messaging.email").binding_id).toBe("mail-self");
    const carry = within(done).getByLabelText(/Do your customers' consents still hold/);
    type(carry, "same sender, same business");
    fireEvent.click(within(done).getByRole("button", { name: "Their consent still holds" }));
    expect(await within(done).findByText(/Recorded\. Consent given through the old connection now holds/)).toBeTruthy();
    expect(posts(/carry-over/)[0].body).toEqual({ from_binding_id: "mail-direct", to_binding_id: "mail-self", evidence_ref: "same sender, same business" });
  });

  it("a switch whose preview went stale shows the new preview and sends nothing", async () => {
    await open("#/services");
    fireEvent.click(await screen.findByRole("tab", { name: "Which one is used" }));
    const role = (await screen.findByText("Email to your customers")).closest(".card") as HTMLElement;
    fireEvent.click(within(role).getByRole("button", { name: /See what would change if you use: Gmail API: a server you run/ }));
    const prev = await within(role).findByRole("group", { name: "What switching would do" });
    fx.state.policies.items.push({ ...fx.state.policies.items[0], policy_id: "late", binding: fx.state.policies.items[0].binding });           // something changed meanwhile
    fireEvent.click(within(prev).getByRole("button", { name: "Switch" }));
    expect(await within(role).findByText("Things changed while you were looking. Check what would happen now.")).toBeTruthy();
    expect(fx.state.roles.items.find((r: J) => r.role === "messaging.email").binding_id).toBe("mail-direct");
  });

  it("a paid connection is never switched to without a spending limit the person sets", async () => {
    await open("#/services");
    fireEvent.click(await screen.findByRole("tab", { name: "Which one is used" }));
    const role = (await screen.findByText("Email to your customers")).closest(".card") as HTMLElement;
    fireEvent.click(within(role).getByRole("button", { name: /See what would change if you use: Gmail API: a managed service, test account, billed by someone/ }));
    const prev = await within(role).findByRole("group", { name: "What switching would do" });
    expect(within(prev).getByText(/Someone bills for this connection\./)).toBeTruthy();
    fireEvent.click(within(prev).getByRole("button", { name: "Switch" }));
    expect((await within(prev).findAllByText("Give a limit.")).length).toBeGreaterThan(0);
    expect(posts(/roles\/messaging\.email\/switch$/)).toHaveLength(0);
    type(within(prev).getByLabelText(/Most this may cost in total/), "20");
    fireEvent.click(within(prev).getByRole("button", { name: "Switch" }));
    await screen.findByRole("region", { name: "Switched" });
    const body = posts(/roles\/messaging\.email\/switch$/)[0].body;
    expect(body.paid_authorization).toMatchObject({ cost_cap_minor: 2000, currency: "USD" });
    fireEvent.click(screen.getByRole("tab", { name: "Paid connections" }));
    expect(await screen.findByText(/Up to \$20\.00 \(\$0\.00 used\)/)).toBeTruthy();
  });

  it("lists paid authorizations, takes one back, and says nothing is used as a stand-in", async () => {
    await open("#/services", (s) => { s.paid.items = [{ authorization_id: "pa_1", from_binding_id: "mail-direct", to_binding_id: "mail-managed", cost_cap_minor: 1500, spent_minor: 300, currency: "USD", expires_at: "2099-01-01T00:00:00+00:00", authorized_by: "person:local-owner", state: "active" }]; });
    fireEvent.click(await screen.findByRole("tab", { name: "Paid connections" }));
    expect(await screen.findByText(/never used as a stand-in when another connection fails/)).toBeTruthy();
    expect(screen.getByText(/Up to \$15\.00 \(\$3\.00 used\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Take back: from Gmail API: your own account to Gmail API: a managed service/ }));
    expect(await screen.findByText(/Taken back/)).toBeTruthy();
    expect(posts(/pa_1\/revoke/)).toHaveLength(1);
  });
});

describe("the approval card for a message to a person", () => {
  const waitingId = () => fx.state.approvals.waiting[0].id as string;

  it("is typed: who (masked), through what, what it says, when, cost, consent, rules, and what allows it", async () => {
    await open("#/approvals");
    const id = fx.state.approvals.waiting[0].id;
    window.location.hash = `#/approvals/outbound:${id}`;
    const card = await screen.findByText("What it says").then((x) => x.closest("[data-typed]") as HTMLElement);
    expect(card.getAttribute("data-typed")).toBe("external-communication");
    for (const label of ["To", "By", "When it goes", "What it costs", "Their consent", "The provider's rules", "What allows this"]) expect(within(card).getByText(label)).toBeTruthy();
    expect(within(card).getByText("l***@example.invalid")).toBeTruthy();
    expect(within(card).getByText(/Nothing: the provider does not charge for this\./)).toBeTruthy();
    expect(within(card).getByText(/Yes\. They agreed to .* messages by email\./)).toBeTruthy();
    expect(within(card).getByText(/Your approval of this message only\. No standing permission names this kind of message, so it needs you each time\./)).toBeTruthy();
    expect(within(card).getByText(/checked again at the moment it is sent/)).toBeTruthy();
    expect(card.textContent).not.toMatch(/lead4@/);                                                  // the address is masked
    expect(screen.getByText("The same facts as plain rows")).toBeTruthy();                           // the generic rows are still all there
  });

  it("approving sends the digest of exactly what was shown", async () => {
    await open("#/approvals");
    window.location.hash = `#/approvals/outbound:${waitingId()}`;
    const digest = fx.state.approvals.waiting[0].digest;
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(posts(/decision/)).toHaveLength(1));
    expect(posts(/decision/)[0].body).toMatchObject({ decision: "approve", digest });
  });

  it("a card with no typed form shows its rows as before", async () => {
    await open("#/approvals", (s) => { s.approvals.waiting[0].typed = null; });
    window.location.hash = `#/approvals/outbound:${waitingId()}`;
    expect(await screen.findByRole("table", { name: "What is proposed" })).toBeTruthy();
    expect(document.querySelector("[data-typed]")).toBeNull();
  });

  it("a card whose message cannot go as it stands says why and offers no approval", async () => {
    await open("#/approvals", (s) => { const c = s.approvals.waiting[0]; c.typed.blocking = ["consent_suppressed"]; c.typed.sendable_as_it_stands = false; c.decisions = ["reject"]; c.blocked = "It cannot be sent as it stands: consent_suppressed"; });
    window.location.hash = `#/approvals/outbound:${waitingId()}`;
    expect(await screen.findByText("It cannot go as it stands:")).toBeTruthy();
    expect(screen.getByText("They asked not to be contacted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("settings with several parts, in Your context", () => {
  async function ctx() {
    await open("#/context");
    fireEvent.click(await screen.findByRole("tab", { name: "Add or edit" }));
    return screen.findByRole("form", { name: "Add a setting with several parts" });
  }

  it("offers a form for a criterion for a good lead, with the app's own messages beside each field", async () => {
    const form = await ctx();
    fireEvent.change(within(form).getByLabelText("What to set"), { target: { value: "qualify.criteria" } });
    type(within(form).getByLabelText(/Short name/), "Budget!");
    type(within(form).getByLabelText(/Which answer to look at/), "budget");
    fireEvent.change(within(form).getByLabelText(/Compared how/), { target: { value: ">=" } });
    type(within(form).getByLabelText(/Compared with/), "5000");
    type(within(form).getByLabelText(/How much it counts/), "500");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const summary = await screen.findByRole("alert", { name: "Some answers need another look" });
    expect(within(summary).getByText("A weight is from 1 to 100.")).toBeTruthy();
    expect(within(summary).getByText(/Use lowercase letters, digits/)).toBeTruthy();
    expect(fx.calls.some((c) => c.method === "POST" && c.path === "/api/context/entries")).toBe(false);          // nothing saved
  });

  it("saves a valid criterion as one object, and Sidekick's list then reads it in words", async () => {
    const form = await ctx();
    fireEvent.change(within(form).getByLabelText("What to set"), { target: { value: "qualify.criteria" } });
    type(within(form).getByLabelText(/Short name/), "budget");
    type(within(form).getByLabelText(/What to call it/), "Budget");
    type(within(form).getByLabelText(/Which answer to look at/), "budget");
    fireEvent.change(within(form).getByLabelText(/Compared how/), { target: { value: ">=" } });
    type(within(form).getByLabelText(/Compared with/), "5000");
    type(within(form).getByLabelText(/How much it counts/), "3");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fx.calls.filter((c) => c.method === "POST" && c.path === "/api/context/entries")).toHaveLength(1));
    const body = fx.calls.find((c) => c.method === "POST" && c.path === "/api/context/entries")!.body;
    expect(body).toMatchObject({ kind: "convention", key: "qualify.criteria", value: { id: "budget", label: "Budget", when: { field: "budget", op: ">=", value: 5000 }, weight: 3, required: false } });
    fireEvent.click(screen.getByRole("tab", { name: "What Sidekick knows" }));
    expect(await screen.findByText("Budget: budget is at least 5000 (counts 3)")).toBeTruthy();
    expect(screen.getByText("One criterion for a good lead")).toBeTruthy();
  });

  it("edits a saved criterion in the same form, with the entry's version", async () => {
    await open("#/context", (s) => { s.context.entries = [{ id: "uc_1", kind: "convention", level: "global", ref: "", key: "qualify.criteria", value: { id: "budget", label: "Budget", when: { field: "budget", op: ">=", value: 5000 }, weight: 3, required: false }, text: "", enabled: true, source: "user", created: 1, updated: 1, version: 4 }]; });
    fireEvent.click(await screen.findByRole("button", { name: /^Edit: One criterion for a good lead/ }));
    const form = await screen.findByRole("form", { name: "Change: One criterion for a good lead" });
    expect((within(form).getByLabelText(/Short name/) as HTMLInputElement).value).toBe("budget");
    type(within(form).getByLabelText(/How much it counts/), "9");
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fx.calls.some((c) => c.method === "PUT" && c.path === "/api/context/entries/uc_1")).toBe(true));
    const put = fx.calls.find((c) => c.method === "PUT")!;
    expect(put.body).toMatchObject({ version: 4, value: { weight: 9 } });
  });
});

describe("every screen is accessible in every state", () => {
  it("has no axe violations on the lists, the forms, the dialogs and the cards", async () => {
    const spots: [string, () => Promise<void>][] = [
      ["#/permissions", async () => { await screen.findByText(/Send, by email, to people who wrote to you first/); }],
      ["#/permissions", async () => { fireEvent.click(await screen.findByRole("button", { name: "Allow something new" })); await screen.findByLabelText(/Most messages in total/); fireEvent.click(screen.getByRole("button", { name: "Allow this" })); await screen.findByRole("alert", { name: "Some answers need another look" }); }],
      ["#/permissions", async () => { const bar = await screen.findByRole("region", { name: "Stop everything" }); fireEvent.click(within(bar).getByRole("button", { name: "Stop everything" })); }],
      ["#/permissions/pol-info", async () => { fireEvent.click(await screen.findByRole("button", { name: "Take it back" })); }],
      ["#/receipts", async () => { await screen.findByRole("region", { name: "Not confirmed" }); }],
      ["#/services", async () => { await screen.findAllByRole("group", { name: /Gmail API/ }); }],
      ["#/services", async () => { fireEvent.click(await screen.findByRole("tab", { name: "Which one is used" })); const r = (await screen.findByText("Email to your customers")).closest(".card") as HTMLElement; fireEvent.click(within(r).getByRole("button", { name: /a managed service/ })); await within(r).findByRole("group", { name: "What switching would do" }); }],
      ["#/approvals", async () => { window.location.hash = `#/approvals/outbound:${fx.state.approvals.waiting[0].id}`; await screen.findByText("What it says"); }],
      ["#/context", async () => { fireEvent.click(await screen.findByRole("tab", { name: "Add or edit" })); await screen.findByRole("form", { name: "Add a setting with several parts" }); }],
    ];
    for (const [hash, go] of spots) {
      await open(hash);
      await go();
      await act(async () => { await Promise.resolve(); });
      expect(await violations(), `${hash}`).toEqual([]);
      cleanup();
    }
  });
});
