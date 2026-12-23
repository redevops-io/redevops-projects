import { describe, expect, it } from "vitest";
import { examplePath } from "./examplePath";

describe("the example folder path", () => {
  it("is in the form of the system the app runs on", () => {
    expect(examplePath({ platform: "Linux aarch64", userAgent: "Mozilla/5.0 (X11; Linux aarch64)" })).toBe("/home/you/Documents/Contracts");
    expect(examplePath({ platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("C:\\Users\\you\\Documents\\Contracts");
    expect(examplePath({ platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" })).toBe("/Users/you/Documents/Contracts");
    expect(examplePath({})).toBe("/home/you/Documents/Contracts");
  });
});
