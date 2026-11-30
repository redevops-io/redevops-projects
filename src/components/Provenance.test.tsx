import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidekick } from "./Sidekick";
import { SidekickTab } from "../views/SidekickTab";
import type { DataClient } from "../data/client";

// The kind of result a reply is, drawn above the answer with the app's own label.
const CTX = { projectId: "p", section: "Today" };
const clientOf = (reply: Record<string, unknown>) => ({ askSidekick: vi.fn(async () => ({ text: "The answer text.", ...reply })), getTemplates: vi.fn(async () => []) }) as unknown as DataClient;
async function ask(reply: Record<string, unknown>) {
  render(<Sidekick open ctx={CTX} client={clientOf(reply)} onClose={() => {}} seed={{ text: "what does it say", send: true, nonce: 1 }} />);
  await screen.findByText(/The answer text\./);
}
const badge = () => document.querySelector(".sk-prov") as HTMLElement | null;
afterEach(cleanup);

describe("the kind of result", () => {
  it("a model's reading is labelled unverified, says what was and was not checked, and never reads as verified or as evidence", async () => {
    await ask({
      text: "A model's reading of your documents (not verified: nothing was compared with the pages).\nThe answer text.",
      provenance: { class: "model_interpretation", label: "A model's reading of your documents. Not verified", checked: ["the file names"], not_checked: ["the wording", "the numbers"] },
    });
    const b = badge()!;
    expect(b.className).toContain("sk-prov-model_interpretation");
    expect(b.textContent).toContain("A model's reading of your documents. Not verified");
    expect(b.textContent).toContain("Checked: the file names; not checked: the wording, the numbers.");
    expect(b.className).not.toMatch(/evidence|deterministic/);
    expect(b.textContent).not.toMatch(/Quoted from|Worked out|✓|✔|☑/);
    // "verified" appears only as part of "not verified", anywhere on the reply
    const reply = b.closest(".msg")!.textContent!;
    expect(reply.replace(/not verified/gi, "").toLowerCase()).not.toContain("verified");
    // the badge comes before the answer
    expect(reply.indexOf("Not verified")).toBeLessThan(reply.indexOf("The answer text."));
  });

  it("evidence and a worked-out answer each say so, in words and in their own shape", async () => {
    await ask({ provenance: { class: "evidence", label: "Quoted from your documents" } });
    expect(badge()!.className).toContain("sk-prov-evidence");
    expect(badge()!.querySelector(".sk-prov-kind")!.textContent).toBe("Evidence");
    expect(badge()!.textContent).toContain("Quoted from your documents");
    cleanup();
    await ask({ provenance: { class: "deterministic", label: "Worked out by the app from your records and your rules" }, followups: { proposals: [] } });
    expect(badge()!.className).toContain("sk-prov-deterministic");
    expect(badge()!.textContent).toContain("Worked out by the app from your records and your rules");
    expect(badge()!.textContent).not.toMatch(/Quoted|reading/i);
  });

  it("a reply without it shows no badge, and a label of an unknown kind is still shown as sent", async () => {
    await ask({});
    expect(badge()).toBeNull();
    cleanup();
    await ask({ provenance: { class: "something_new", label: "Made another way" } });
    expect(badge()!.textContent).toBe("Made another way");
  });

  it("the Sidekick tab shows it too", async () => {
    render(<SidekickTab client={clientOf({ provenance: { class: "model_interpretation", label: "A model's reading of your documents. Not verified" } })} go={() => {}} ctx={CTX} />);
    fireEvent.change(screen.getByLabelText("Ask Sidekick"), { target: { value: "q" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(badge()).not.toBeNull());
    expect(badge()!.textContent).toContain("Not verified");
  });
});
