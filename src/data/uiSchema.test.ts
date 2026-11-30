import { describe, expect, it } from "vitest";
import { blankValue, checkSchema, majorText, minorFrom, money, parseTyped, summarize, textOf, type UiSchema } from "./uiSchema";
import scenario from "../testing/scenario.json";

const keys = (scenario as unknown as { context_schemas: { keys: { key: string; value: UiSchema; example: unknown; summary: string }[] } }).context_schemas.keys;
const schemaOf = (k: string) => keys.find((x) => x.key === k)!;

describe("the schema checker agrees with the app's own on what the app sent", () => {
  it("accepts the example every key carries", () => {
    for (const k of keys.filter((x) => x.example !== undefined && x.example !== null)) expect(checkSchema(k.value, k.example), k.key).toEqual([]);
  });
  it("names each problem of a criterion at its own path, in the schema's own words", () => {
    const errs = checkSchema(schemaOf("qualify.criteria").value, { id: "Budget!", when: { field: "budget", op: "approx", value: 1 }, weight: 500 });
    const by = Object.fromEntries(errs.map((e) => [e.path, e]));
    expect(by["/weight"]).toMatchObject({ code: "max", message: "A weight is from 1 to 100." });
    expect(by["/id"].code).toBe("pattern");
    expect(by["/when/op"].code).toBe("enum");
  });
  it("asks for what is required and refuses what is not in the schema", () => {
    const errs = checkSchema(schemaOf("qualify.criteria").value, { id: "x", weight: 2, sneaky: 1 });
    expect(errs.map((e) => `${e.path}:${e.code}`).sort()).toEqual(["/sneaky:unknown_field", "/when:required"]);
  });
  it("checks hours: a real zone, ordered times, at least one day", () => {
    const hours = schemaOf("business.hours").value;
    expect(checkSchema(hours, { timezone: "Mars/Base", days: { mon: [["17:00", "09:00"]] } }).map((e) => e.path).sort()).toEqual(["/days/mon/0", "/timezone"]);
    expect(checkSchema(hours, { timezone: "Europe/Berlin", days: {} }).map((e) => e.code)).toEqual(["minItems"]);
    expect(checkSchema(hours, { timezone: "Europe/Berlin", days: { funday: [["09:00", "10:00"]] } })[0].code).toBe("enum");
  });
  it("quiet hours accept a zone or the word recipient", () => {
    const q = schemaOf("comms.quiet_hours").value;
    expect(checkSchema(q, { start: "21:00", end: "08:00", timezone: "recipient" })).toEqual([]);
    expect(checkSchema(q, { start: "9pm", end: "08:00", timezone: "nowhere" }).map((e) => e.path).sort()).toEqual(["/start", "/timezone"]);
  });
  it("whole numbers are whole and bounded", () => {
    const n = schemaOf("comms.max_per_week").value;
    expect(checkSchema(n, 3)).toEqual([]);
    expect(checkSchema(n, 3.5)[0].message).toBe("Enter a whole number.");
    expect(checkSchema(n, 101)[0].message).toBe("At most 100 a week.");
  });
});

describe("what a text box means", () => {
  it("recognises numbers and true/false, and lists for 'is one of'", () => {
    expect(parseTyped("5000")).toBe(5000);
    expect(parseTyped("true")).toBe(true);
    expect(parseTyped("red")).toBe("red");
    expect(parseTyped("a, b ,c", "in")).toEqual(["a", "b", "c"]);
    expect(parseTyped("1, 2", "in")).toEqual([1, 2]);
    expect(textOf(["a", "b"])).toBe("a, b");
  });
  it("turns money typed in whole units into minor units, and refuses what is not an amount", () => {
    expect(minorFrom("2.50", "USD")).toBe(250);
    expect(minorFrom("2,5", "USD")).toBe(250);
    expect(minorFrom("100", "JPY")).toBe(100);
    expect(minorFrom("2.505", "USD")).toBe("2.505");
    expect(minorFrom("abc", "USD")).toBe("abc");
    expect(majorText(250, "USD")).toBe("2.50");
    expect(majorText(100, "JPY")).toBe("100");
    expect(money(0, "USD")).toMatch(/0/);
  });
  it("starts a form from the schema's own defaults and invents nothing", () => {
    expect(blankValue(schemaOf("qualify.criteria").value)).toEqual({ weight: 1, required: false, when: {} });
    expect(summarize("{label}: {when.field} {when.op} {when.value}", { label: "Budget", when: { field: "budget", op: ">=", value: 5000 } }, { ">=": "is at least" })).toBe("Budget: budget is at least 5000");
  });
});
