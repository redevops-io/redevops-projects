import { describe, expect, it } from "vitest";
import { inspectionAnswer, inspectionChip, socialSourceChip } from "./provenance";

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

describe("inspectionAnswer", () => {
  const ans = (inspection: unknown, connected: unknown, extra: object = {}) =>
    inspectionAnswer({ boundary: inspection === undefined ? undefined : { inspection }, connected, ...extra });
  it("answers only for a live read that reached the deployment", () => {
    expect(ans("live", true)).toEqual({ state: "answered", reason: "" });
  });
  it("does not answer for a live read that did not reach it, and says why", () => {
    expect(ans("live", false)).toEqual({ state: "not_checked", reason: "the deployment is unreachable" });
  });
  it("does not answer for unavailable, stale, unknown or missing", () => {
    expect(ans("unavailable", false).state).toBe("not_checked");
    expect(ans("unavailable", true).state).toBe("not_checked");
    expect(ans("stale (last read 3 days ago)", true)).toEqual({ state: "not_checked", reason: "last read 3 days ago" });
    expect(ans("something new", true)).toEqual({ state: "not_checked", reason: "something new" });
    expect(ans(undefined, undefined).state).toBe("not_checked");
    expect(ans(42, true).state).toBe("not_checked");
    expect(inspectionAnswer({}).state).toBe("not_checked");
  });
  it("prefers a reason the payload gives", () => {
    expect(ans("unavailable", false, { reason: "no cluster credentials" }).reason).toBe("no cluster credentials");
    expect(ans("unavailable — no cluster credentials", false).reason).toBe("no cluster credentials");
  });
  it("calls a sample snapshot a sample, whatever it says about connection", () => {
    expect(ans("sample (offline fixture snapshot — no deployment was read)", true).state).toBe("sample");
    expect(ans("fixture", false).state).toBe("sample");
  });
});
