import { describe, expect, it } from "vitest";
import { inspectionChip, socialSourceChip } from "./provenance";

describe("socialSourceChip", () => {
  it("says demo corpus only for a fixture or sample source", () => {
    expect(socialSourceChip("fixture corpus (no live social provider is enabled)")).toEqual({ text: "demo corpus", kind: "sample" });
    expect(socialSourceChip("sample")).toMatchObject({ text: "demo corpus" });
  });
  it("says live only for a source it knows is live", () => {
    expect(socialSourceChip("live")).toEqual({ text: "live", kind: "live" });
    expect(socialSourceChip("runtime (reddit)")).toMatchObject({ text: "live" });
  });
  it("says not connected for none / unavailable, never live", () => {
    expect(socialSourceChip("none (no social provider is connected)")).toEqual({ text: "not connected", kind: "none" });
    expect(socialSourceChip("unavailable")).toEqual({ text: "not connected", kind: "none" });
  });
  it("shows a value it does not know as sent, never as live", () => {
    expect(socialSourceChip("somewhere else")).toEqual({ text: "somewhere else", kind: "unknown" });
  });
});

describe("inspectionChip", () => {
  it("keeps the live wording for live", () => expect(inspectionChip("live")).toEqual({ text: "live infra · read-only", kind: "live" }));
  it("keeps fixture for a sample or fixture snapshot", () => {
    expect(inspectionChip("sample (offline fixture snapshot — no deployment was read)")).toEqual({ text: "fixture", kind: "sample" });
    expect(inspectionChip("fixture")).toMatchObject({ text: "fixture" });
  });
  it("says not connected for unavailable", () => {
    expect(inspectionChip("unavailable")).toEqual({ text: "not connected", kind: "none" });
  });
  it("shows a value it does not know as sent, never as fixture or live", () => {
    expect(inspectionChip("mystery")).toEqual({ text: "mystery", kind: "unknown" });
  });
});
