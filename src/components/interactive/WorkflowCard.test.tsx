import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MockDataClient } from "../../data/client";
import type { ViewRef } from "../../data/types";
import { WorkflowCard } from "./WorkflowCard";

const ref: ViewRef = {
  schema: "aos.interactive-view/v1", thread_id: "a".repeat(32), kind: "case", view_id: "b".repeat(32),
};
const view = {
  ...ref, origin: { thread_id: ref.thread_id, ref: "case-0123456789abcdef" },
  revision: "one", availability: "available", title: "Case investigation", status: "pending",
  bindings: { "timeline.0": { name: "Events", rows: [{ event_id: "abc", actor: "operator" }] } },
  steps: [{ id: "timeline", label: "Reconstruct", blocks: [{ kind: "timeline", binding: "timeline.0" }], intents: ["ask_sidekick"] }],
};
const ctx = { projectId: "main", section: "today" };

beforeEach(() => {
  sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

it("reads on demand, asks about the selected record once and stores only an opaque origin", async () => {
  const ask = vi.fn();
  const client = Object.assign(new MockDataClient(), { getInteractive: vi.fn(async () => view) });
  const props = { ask, client, ctx, surface: "drawer" };
  const card = render(<WorkflowCard {...props} source={ref} />);
  expect(client.getInteractive).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Investigate case"));
  fireEvent.click(await screen.findByText("abc"));
  expect(ask).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Question about Reconstruct"), { target: { value: "Why this event?" } });
  fireEvent.click(screen.getByText("Ask Sidekick"));
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith("Why this event?", expect.objectContaining({
    thread_id: ref.thread_id, view_id: ref.view_id, step_id: "timeline", expected_revision: "one",
    selection: { binding: "timeline.0", index: 0 }, kind: "ask_sidekick",
  }));
  expect(JSON.parse(sessionStorage.getItem("aos.view.main.drawer")!)).toEqual(ref);
  card.unmount();
  render(<WorkflowCard {...props} />);
  await screen.findByText("Resume review");
  expect(client.getInteractive).toHaveBeenCalledTimes(2);
  expect(ask).toHaveBeenCalledTimes(1);
});

it("withholds stale data and questions when the thread changes or a block is unknown", async () => {
  const ask = vi.fn();
  const read = vi.fn().mockResolvedValueOnce({ ...view, origin: { ...view.origin, thread_id: "wrong" } })
    .mockResolvedValueOnce({ ...view, steps: [{ ...view.steps[0], blocks: [{ kind: "script", binding: "timeline.0" }] }] });
  const client = Object.assign(new MockDataClient(), { getInteractive: read });
  render(<WorkflowCard ask={ask} client={client} ctx={ctx} surface="tab" source={ref} />);
  fireEvent.click(screen.getByText("Investigate case"));
  await screen.findByText(/View unavailable/);
  fireEvent.click(screen.getByText("Refresh"));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await screen.findByText(/View unavailable/);
  expect(screen.queryByText("abc")).toBeNull();
  expect(screen.queryByText("Ask Sidekick")).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

it("continues in place and drops selection when evidence changes", async () => {
  const read = vi.fn().mockResolvedValue(view);
  const client = Object.assign(new MockDataClient(), { getInteractive: read });
  const ask = vi.fn(async () => ({interactive_view: ref}));
  render(<WorkflowCard ask={ask} client={client} ctx={ctx} surface="tab" source={ref} />);
  fireEvent.click(screen.getByText("Investigate case"));
  fireEvent.click(await screen.findByText("abc"));
  read.mockResolvedValue({...view, conversation: [{question:"Why?", answer:"Because"}]});
  fireEvent.click(screen.getByText("Ask Sidekick"));
  await screen.findByText("Sidekick · Because");
  expect(screen.getByRole("button", {name:"abc"}).getAttribute("aria-pressed")).toBe("true");
  read.mockResolvedValue({...view, revision:"two"});
  fireEvent.click(screen.getByText("Refresh"));
  await screen.findByText(/Source revised/);
  expect(screen.getByRole("button", {name:"abc"}).getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByText("Sidekick · Because")).toBeNull();
});
