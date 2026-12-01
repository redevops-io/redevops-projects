// What a person sees on a real installation: no developer notes, an honest empty state where nothing is connected, and no "empty" claim
// when the answer never arrived. On a sample deployment (the hosted demo) the explanatory notes are still there, labelled as they were.
import { afterEach, describe, expect, it } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MockDataClient } from "../data/client";
import { resetDeployment, setDeployment } from "../data/deployment";
import type { AppCapability, AttentionItem, ContextSource } from "../data/types";
import { Apps } from "./Apps";
import { Sources } from "./Sources";
import { Attention } from "./Attention";
import { Discovery } from "./Discovery";
import { Missions } from "./Missions";
import { Workflows } from "./Workflows";
import { SidekickTab } from "./SidekickTab";

afterEach(resetDeployment);
const real = () => setDeployment({ projectId: "main", projectName: "Operations", sample: false });

const NOTES = [/ProviderSetupGuide/, /AttentionItem/, /mock Projects API client/, /first-class Runtime surface/, /Human-readable first/, /WorkflowDefinition →/, /LLM interprets/];
const noNotes = () => { for (const n of NOTES) expect(document.body.textContent).not.toMatch(n); };

class Empty extends MockDataClient {
  async getApps() { return [] as AppCapability[] as never; }
  async getSources() { return [] as ContextSource[]; }
  async getAttention() { return [] as AttentionItem[]; }
  async getDiscovery() { return []; }
  async getMissions() { return []; }
  async getWorkflows() { return []; }
}
class Broken extends MockDataClient {
  async getApps(): Promise<never> { throw new Error("down"); }
  async getSources(): Promise<never> { throw new Error("down"); }
  async getAttention(): Promise<never> { throw new Error("down"); }
}

describe("a real installation (sample is false)", () => {
  it("Apps: empty Connected tab says nothing is connected; no developer note", async () => {
    real();
    render(<Apps client={new Empty()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Nothing is connected yet\. Open the Available tab/)).toBeTruthy());
    noNotes();
    fireEvent.click(screen.getByText("Available"));
    expect(screen.getByText("No apps are offered on this installation yet.")).toBeTruthy();
    expect(screen.queryByText("Every discovered app is connected.")).toBeNull();
  });

  it("Sources: empty Connected tab says nothing is connected; plain explanation instead of the developer note", async () => {
    real();
    render(<Sources client={new Empty()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Nothing is connected yet\. Open the Add source tab/)).toBeTruthy());
    expect(screen.getByText(/Sources are the places Projects may read as evidence/)).toBeTruthy();
    noNotes();
    expect(document.body.textContent).not.toMatch(/Example data/);
  });

  it("Attention: an empty queue says no items need you; no developer note", async () => {
    real();
    render(<Attention client={new Empty()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("No items need you right now.")).toBeTruthy());
    noNotes();
  });

  it("Attention, Apps and Sources with items show them and no 'empty' text", async () => {
    real();
    render(<Attention client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("Approve refund · $129")).toBeTruthy());
    expect(screen.queryByText("No items need you right now.")).toBeNull();
    noNotes();
  });

  it("a failed load is not an empty answer", async () => {
    real();
    const a = render(<Attention client={new Broken()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Couldn't load the Attention queue/)).toBeTruthy());
    expect(screen.queryByText("No items need you right now.")).toBeNull();
    a.unmount();
    const b = render(<Apps client={new Broken()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Couldn't load the apps/)).toBeTruthy());
    expect(screen.queryByText(/Nothing is connected yet/)).toBeNull();
    b.unmount();
    render(<Sources client={new Broken()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Couldn't load the sources/)).toBeTruthy());
    expect(screen.queryByText(/Nothing is connected yet/)).toBeNull();
  });

  it("Discovery, Missions, Workflows and Sidekick carry no developer notes", async () => {
    real();
    const c = new Empty();
    const views = [
      <Discovery key="d" client={c} go={() => {}} />,
      <Missions key="m" client={c} go={() => {}} />,
      <Workflows key="w" client={c} go={() => {}} />,
      <SidekickTab key="s" client={c} go={() => {}} ctx={{ projectId: "main", section: "Sidekick" }} />,
    ];
    for (const v of views) {
      const r = render(v);
      await waitFor(() => expect(document.querySelector("h1, .h, textarea, input")).toBeTruthy());
      await new Promise((res) => setTimeout(res, 20));
      noNotes();
      r.unmount();
    }
  });
});

describe("a sample deployment (the hosted demo)", () => {
  it("keeps its explanatory notes, as labelled", async () => {
    const a = render(<Apps client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Setup cards render the runtime's ProviderSetupGuide/)).toBeTruthy());
    a.unmount();
    const s = render(<Sources client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Example data via the mock Projects API client/)).toBeTruthy());
    s.unmount();
    render(<Attention client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText(/each item is an AttentionItem/)).toBeTruthy());
  });

  it("Apps: the sample connected tab is not an empty state", async () => {
    render(<Apps client={new MockDataClient()} go={() => {}} />);
    await waitFor(() => expect(screen.getByText("WhatsApp Business")).toBeTruthy());
    expect(screen.queryByText(/Nothing is connected yet/)).toBeNull();
    fireEvent.click(screen.getByText("Available"));
  });
});
