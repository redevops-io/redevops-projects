import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { WorkflowTemplates } from "./WorkflowTemplates";
import { Workflows } from "./Workflows";
import { MockDataClient } from "../data/client";
import { resetAppIdentity, setAppIdentity } from "../data/appIdentity";
import { makeWorkflowTemplatesApi, WorkflowError, type Preview, type Run, type WorkflowTemplate, type WorkflowTemplatesApi } from "../data/workflowTemplates";

const LEAD: WorkflowTemplate = {
  id: "lead_followup", title: "Lead to follow-up", summary: "A new lead gets a follow-up.", subject: "a lead in Twenty",
  needs: [{ app: "twenty", why: "", required: true, connected: true }, { app: "chatwoot", why: "", required: true, connected: true },
    { app: "listmonk", why: "", required: false, connected: false }],
  steps: [{ id: "send", title: "Send", kind: "write", app: "chatwoot", does: "", context: [] }],
  model: { need: "none", why: "" }, ready: true, missing: [], sample_hint: "example domains",
};
const CORRECTION: WorkflowTemplate = {
  id: "payment_correction", title: "Month-end payment correction", summary: "A payment the bank contradicts is corrected.", subject: "a payment",
  needs: [{ app: "erpnext", why: "", required: true, connected: false }],
  steps: [{ id: "correct", title: "Correct", kind: "write", app: "erpnext", does: "", context: [], separation_of_duties: true }],
  model: { need: "none", why: "" }, ready: false, missing: ["erpnext"],
};
const PREVIEW: Preview = {
  template: "lead_followup", subject: { id: "p1", label: "Dana Lead", sample: true },
  facts: [{ step: "read_lead", app: "twenty", label: "Lead", value: "Dana Lead <dana.lead@example.invalid>", link: "http://127.0.0.1:3000/object/person/p1" },
    { step: "read_lead", app: "twenty", label: "Evil", value: "x", link: "javascript:alert(1)" }],
  context: [{ key: "lead_followup.offer", value: "a walkthrough", entry: "e1" }],
  draft: { text: "Hello Dana, we would like to arrange a walkthrough." }, digest: "d".repeat(64), can_launch: true, blocked: [], notes: [],
  stages: [{ stage: "follow_up", title: "Lead to follow-up: Dana Lead", action: "workflows.request_steps", inputs: {}, business_key: [], steps: [] }],
};
const RUN: Run = {
  run_id: "wr_1", template: "lead_followup", title: "Lead to follow-up", state: "waiting_approval", note: "", launched_by: "local-owner", sample: true,
  subject: { id: "p1", label: "Dana Lead" }, created_at: 1, updated_at: 1, facts: [], draft: {}, notes: [],
  stages: [{ stage: "follow_up", title: "Lead to follow-up: Dana Lead", state: "waiting_approval", request_id: "r1", approve_at: "/#/approvals/writes:r1",
    separation_of_duties: false, result: {}, links: [] }],
};

function fakeApi(over: Partial<WorkflowTemplatesApi> = {}): WorkflowTemplatesApi {
  return {
    templates: vi.fn(async () => [LEAD, CORRECTION]),
    candidates: vi.fn(async () => [{ id: "p1", label: "Dana Lead", detail: "dana.lead@example.invalid", sample: true }]),
    preview: vi.fn(async () => PREVIEW),
    launch: vi.fn(async () => RUN),
    runs: vi.fn(async () => []),
    run: vi.fn(async () => RUN),
    refresh: vi.fn(async () => RUN),
    cancel: vi.fn(async () => ({ ...RUN, state: "cancelled" })),
    ...over,
  };
}

describe("WorkflowTemplates", () => {
  afterEach(() => resetAppIdentity());

  it("lists each template with what it needs, and only a ready one can run", async () => {
    render(<WorkflowTemplates api={fakeApi()} go={() => {}} />);
    const lead = await screen.findByText("Lead to follow-up", { selector: ".t" });
    const card = lead.closest("[data-template-id]") as HTMLElement;
    expect(within(card).getByText(/Listmonk \(lists\) \(optional\) · not connected/)).toBeTruthy();
    expect(within(card).getByText(/No model is used/)).toBeTruthy();
    const corr = (await screen.findByText("Month-end payment correction", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    expect((within(corr).getByRole("button", { name: "Run" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(corr).getByText(/different person/)).toBeTruthy();
  });

  it("says beside the disabled buttons which apps to connect, and that a sample run then uses only their sample records", async () => {
    const two: WorkflowTemplate = { ...LEAD, id: "two", title: "Two apps", ready: false, missing: ["twenty", "chatwoot"],
      sample_hint: "leads whose address is under an example domain (example.com, .invalid)" };
    const go = vi.fn();
    render(<WorkflowTemplates api={fakeApi({ templates: vi.fn(async () => [two, CORRECTION, LEAD]) })} go={go} />);
    const card = (await screen.findByText("Two apps", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    const why = card.querySelector("[data-not-ready]") as HTMLElement;
    expect(why.textContent).toBe('Connect Twenty (CRM) and Chatwoot (support) to run this. "Run with sample data" then runs only on the sample records in '
      + "those apps: leads whose address is under an example domain (example.com, .invalid).");
    const sample = within(card).getByRole("button", { name: "Run with sample data" }) as HTMLButtonElement;
    expect(sample.disabled).toBe(true);
    expect(sample.getAttribute("aria-describedby")).toBe(why.id);
    fireEvent.click(within(card).getByRole("button", { name: "Connect apps" }));
    expect(go).toHaveBeenCalledWith("apps");
    // no hint from the app: plain words about example domains
    const corr = (await screen.findByText("Month-end payment correction", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    expect(corr.querySelector("[data-not-ready]")?.textContent).toBe('Connect ERPNext to run this. "Run with sample data" then runs only on the sample records in '
      + "that app: records whose address is under an example domain.");
    // a ready template has nothing to explain
    const lead = (await screen.findByText("Lead to follow-up", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    expect(lead.querySelector("[data-not-ready]")).toBeNull();
  });

  it("on a hosted deployment a template that needs a second approver offers no Run, and says it is for team deployments", async () => {
    const teamOnly: WorkflowTemplate = { ...CORRECTION, ready: false, missing: [], availability: "team_only", second_approver: true,
      unavailable_title: "Needs a second approver \u2014 available on team deployments",
      unavailable_why: "Another person must approve this change, and on this app you are the only person." };
    const api = fakeApi({ templates: vi.fn(async () => [LEAD, teamOnly]) });
    render(<WorkflowTemplates api={api} go={() => {}} />);
    const corr = (await screen.findByText("Month-end payment correction", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    expect(within(corr).getByText("Needs a second approver \u2014 available on team deployments")).toBeTruthy();
    expect(within(corr).getByText(/only person/)).toBeTruthy();
    expect(within(corr).queryByRole("button", { name: "Run" })).toBeNull();
    expect(within(corr).queryByRole("button", { name: "Run with sample data" })).toBeNull();
    expect(within(corr).queryByRole("button", { name: "Connect apps" })).toBeNull();
    const lead = (await screen.findByText("Lead to follow-up", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    expect((within(lead).getByRole("button", { name: "Run" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(lead).getByRole("button", { name: "Run with sample data" })).toBeTruthy();
    expect(api.candidates).not.toHaveBeenCalled();
  });

  it("the installed app does not show a template that needs a second approver, nor the hosted deployment's tenant sentence", async () => {
    setAppIdentity({ name: "rAIls Apps", store: true });
    const teamOnly: WorkflowTemplate = { ...CORRECTION, ready: false, missing: [], availability: "team_only", second_approver: true };
    const { container } = render(<WorkflowTemplates api={fakeApi({ templates: vi.fn(async () => [LEAD, teamOnly]) })} go={() => {}} />);
    expect(await screen.findByText("Lead to follow-up", { selector: ".t" })).toBeTruthy();
    expect(screen.queryByText("Month-end payment correction", { selector: ".t" })).toBeNull();
    expect(screen.queryByText(/team deployments/)).toBeNull();
    expect(container.querySelector("[data-tenant-note]")).toBeNull();
  });

  it("names cancelled and withdrawn stages in words, says a hosted deployment serves one tenant, and shows a connection problem", async () => {
    const cancelled: Run = { ...RUN, state: "cancelled",
      stages: [{ ...RUN.stages[0], state: "cancelled" }, { ...RUN.stages[0], stage: "second", title: "Second", state: "withdrawn" }] };
    const broken: WorkflowTemplate = { ...LEAD, ready: false, missing: ["chatwoot"],
      problems: ["Chatwoot is connected without a usable account id: connect it again with its account id."] };
    render(<WorkflowTemplates api={fakeApi({ templates: vi.fn(async () => [broken]), runs: vi.fn(async () => [cancelled]) })} go={() => {}} />);
    expect(await screen.findByText(/Cancelled: withdrawn from Approvals, nothing was changed/)).toBeTruthy();
    expect(screen.getByText(/Withdrawn from Approvals: nothing was changed/)).toBeTruthy();
    expect(screen.getByText(/own tenant and its people only/)).toBeTruthy();
    expect(screen.getByRole("note").textContent).toMatch(/account id/);
  });

  it("runs with sample data: shows what was read, the context and the draft, then launches with the digest shown", async () => {
    const api = fakeApi();
    const go = vi.fn();
    render(<WorkflowTemplates api={api} go={go} />);
    const card = (await screen.findByText("Lead to follow-up", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Run with sample data" }));
    await screen.findByTestId("workflow-preview");
    expect(api.candidates).toHaveBeenCalledWith("lead_followup", true);
    expect(screen.getByText(/we would like to arrange a walkthrough/)).toBeTruthy();
    expect(screen.getByText("lead_followup.offer")).toBeTruthy();
    expect(screen.getByText("Dana Lead <dana.lead@example.invalid>").closest("a")?.getAttribute("href")).toBe("http://127.0.0.1:3000/object/person/p1");
    expect(screen.getByText("x").closest("a")).toBeNull();                              // never a javascript: link
    expect(screen.queryAllByRole("button", { name: /^run$/i })).toHaveLength(0);       // one button to press: Launch
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() => expect(api.launch).toHaveBeenCalledWith("lead_followup", "p1", "d".repeat(64), true));
    const runCard = await screen.findByLabelText("Run of Lead to follow-up");
    expect(within(runCard).getAllByText("Waiting for approval").length).toBeGreaterThan(0);
    fireEvent.click(within(runCard).getByRole("button", { name: "Open Approvals" }));
    expect(go).toHaveBeenCalledWith("approvals");
  });

  it("a blocked plan cannot be launched, and says why", async () => {
    const api = fakeApi({ preview: vi.fn(async () => ({ ...PREVIEW, can_launch: false, blocked: ["Listmonk says this address is blocklisted"] })) });
    render(<WorkflowTemplates api={api} go={() => {}} />);
    const card = (await screen.findByText("Lead to follow-up", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Run" }));
    expect(await screen.findByText(/blocklisted/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Launch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a refused launch shows the app's words", async () => {
    const api = fakeApi({ launch: vi.fn(async () => { throw new WorkflowError(409, "duplicate", "already done or under way for this record"); }) });
    render(<WorkflowTemplates api={api} go={() => {}} />);
    const card = (await screen.findByText("Lead to follow-up", { selector: ".t" })).closest("[data-template-id]") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Run" }));
    await screen.findByTestId("workflow-preview");
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    expect(await screen.findByText(/already done or under way/)).toBeTruthy();
  });

  it("is not shown where the app has no templates, and the patterns stay", async () => {
    render(<Workflows client={new MockDataClient()} go={() => {}} templatesApi={fakeApi({ templates: vi.fn(async () => null) })} />);
    await waitFor(() => expect(screen.getByText("Customer Refund Handling")).toBeTruthy());
    expect(screen.queryByText("Workflow templates")).toBeNull();
  });
});

describe("makeWorkflowTemplatesApi", () => {
  it("says null for a server without the routes, and keeps the app's refusal words", async () => {
    const f404 = vi.fn(async () => new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 }));
    expect(await makeWorkflowTemplatesApi("http://x", f404 as unknown as typeof fetch).templates()).toBeNull();
    const f409 = vi.fn(async () => new Response(JSON.stringify({ detail: { error: "conflict", detail: "preview it again" } }), { status: 409 }));
    const e = await makeWorkflowTemplatesApi("http://x", f409 as unknown as typeof fetch).launch("t", "s", "d", false).catch((x) => x);
    expect(e).toBeInstanceOf(WorkflowError);
    expect([e.status, e.code, e.message]).toEqual([409, "conflict", "preview it again"]);
    const call = f409.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("http://x/api/workflows/runs");
    expect(JSON.parse(String(call[1].body))).toEqual({ template_id: "t", subject_id: "s", digest: "d", sample: false });
  });

  it("reads a run with GET and follows it only with a POST", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ run_id: "wr_1", state: "waiting_approval" }), { status: 200 }));
    const api = makeWorkflowTemplatesApi("http://x", f as unknown as typeof fetch);
    await api.run("wr_1");
    await api.refresh("wr_1");
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([u, i]) => [u, i.method ?? "GET"])).toEqual([["http://x/api/workflows/runs/wr_1", "GET"], ["http://x/api/workflows/runs/wr_1/refresh", "POST"]]);
  });

  it("gives up a screen's read that never answers after 15 s, like every other read, and a record's read after 30 s", async () => {
    vi.useFakeTimers();
    try {
      const hang = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }));
      const api = makeWorkflowTemplatesApi("http://x", hang as unknown as typeof fetch);
      const settled = (p: Promise<unknown>) => { const s = { done: false, e: undefined as unknown }; p.catch((e) => { s.e = e; }).finally(() => { s.done = true; }); return s; };
      const list = settled(api.templates()), runs = settled(api.runs()), one = settled(api.run("wr_1")), cands = settled(api.candidates("t", false));
      await vi.advanceTimersByTimeAsync(14_999);
      expect([list.done, runs.done, one.done, cands.done]).toEqual([false, false, false, false]);
      await vi.advanceTimersByTimeAsync(2);
      expect([list.done, runs.done, one.done, cands.done]).toEqual([true, true, true, false]);
      expect((list.e as WorkflowError).code).toBe("timeout");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(cands.done).toBe(true);
      expect((cands.e as WorkflowError).code).toBe("timeout");
    } finally { vi.useRealTimers(); }
  });
});
