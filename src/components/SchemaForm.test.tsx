import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ErrorSummary, SchemaForm } from "./SchemaForm";
import { blankValue, checkSchema, type FieldError, type UiSchema } from "../data/uiSchema";
import scenario from "../testing/scenario.json";
import { violations } from "../testing/axe";

const sc = scenario as unknown as { context_schemas: { keys: { key: string; value: UiSchema }[] }; binding_form: { form: UiSchema }; policy_form_policy: { form: UiSchema } };
const schemaOf = (k: string) => sc.context_schemas.keys.find((x) => x.key === k)!.value;
afterEach(cleanup);

function Harness({ schema, start, show }: { schema: UiSchema; start?: unknown; show?: boolean }) {
  const [v, setV] = useState<unknown>(start ?? blankValue(schema));
  const [errs, setErrs] = useState<FieldError[]>([]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); setErrs(checkSchema(schema, v)); }} aria-label="test form">
      <ErrorSummary errors={errs} prefix="t" />
      <SchemaForm schema={schema} value={v} onChange={setV} errors={errs} prefix="t" />
      <button type="submit">Save</button>
      {show !== false && <output data-testid="value">{JSON.stringify(v)}</output>}
    </form>
  );
}
const value = () => JSON.parse(screen.getByTestId("value").textContent || "null");
const type = (el: HTMLElement, text: string) => fireEvent.change(el, { target: { value: text } });

describe("a form built from a schema the app sent", () => {
  it("renders a criterion with a label for every control, units and help, and writes the shape the app accepts", () => {
    render(<Harness schema={schemaOf("qualify.criteria")} />);
    type(screen.getByLabelText(/Short name/), "budget");
    type(screen.getByLabelText(/What to call it/), "Budget of 5,000");
    type(screen.getByLabelText(/Which answer to look at/), "budget");
    fireEvent.change(screen.getByLabelText(/Compared how/), { target: { value: ">=" } });
    type(screen.getByLabelText(/Compared with/), "5000");
    type(screen.getByLabelText(/How much it counts/), "3");
    fireEvent.click(screen.getByLabelText(/Must be met/));
    expect(value()).toEqual({ id: "budget", label: "Budget of 5,000", when: { field: "budget", op: ">=", value: 5000 }, weight: 3, required: true });
    expect(checkSchema(schemaOf("qualify.criteria"), value())).toEqual([]);
    expect(screen.getAllByText(/\(required\)/).length).toBeGreaterThan(2);
  });

  it("turns 'is one of' into a list, and keeps what is being typed (a trailing comma is not lost)", () => {
    render(<Harness schema={schemaOf("qualify.criteria")} start={{ id: "region", label: "", when: { field: "region", op: "in", value: [] }, weight: 1, required: false }} />);
    const box = screen.getByLabelText(/Compared with/) as HTMLInputElement;
    type(box, "north, south,");
    expect(box.value).toBe("north, south,");
    expect(value().when.value).toEqual(["north", "south"]);
  });

  it("shows each message at its own field, links a summary to the fields, and moves focus there", () => {
    render(<Harness schema={schemaOf("qualify.criteria")} start={{ id: "Bad id", when: { field: "budget", op: ">=", value: 1 }, weight: 500 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const summary = screen.getByRole("alert", { name: "Some answers need another look" });
    expect(within(summary).getAllByRole("link").map((a) => a.textContent)).toContain("A weight is from 1 to 100.");
    const weight = screen.getByLabelText(/How much it counts/);
    expect(weight.getAttribute("aria-invalid")).toBe("true");
    const errId = weight.getAttribute("aria-describedby")!.split(" ").find((x) => x.endsWith("-err"))!;
    expect(document.getElementById(errId)?.textContent).toBe("A weight is from 1 to 100.");
    fireEvent.click(within(summary).getByText("A weight is from 1 to 100."));
    expect(document.activeElement).toBe(weight);
  });

  it("builds a week from a map keyed by day: add a day, give its hours, remove it", async () => {
    render(<Harness schema={schemaOf("business.hours")} />);
    type(screen.getByLabelText(/Time zone/), "Europe/Berlin");
    fireEvent.change(screen.getByLabelText(/Choose one to add to days and hours/), { target: { value: "tue" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(value().days).toEqual({ tue: [["", ""]] });
    const opens = screen.getByLabelText(/Opens/) as HTMLInputElement, closes = screen.getByLabelText(/Closes/) as HTMLInputElement;
    expect(opens.type).toBe("time");
    type(opens, "09:00"); type(closes, "17:00");
    expect(value().days).toEqual({ tue: [["09:00", "17:00"]] });
    expect(checkSchema(schemaOf("business.hours"), value())).toEqual([]);
    expect(await violations()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Tuesday" }));
    expect(value().days).toEqual({});
  });

  it("offers a choice of a few as radio buttons with their explanation, none chosen for you, and a longer one as a select", () => {
    render(<Harness schema={sc.binding_form.form} />);
    const mode = screen.getByRole("group", { name: /How it is connected/ });
    const radios = within(mode).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.length).toBe(3);
    expect(radios.some((r) => r.checked)).toBe(false);
    expect(within(mode).getByText(/You hold the account/)).toBeTruthy();
    expect(screen.getByLabelText(/Service/).tagName).toBe("SELECT");
  });

  it("money is typed in whole units and sent in minor units", () => {
    render(<Harness schema={sc.policy_form_policy.form} start={{ currency: "USD", spend_limit_minor: 0 }} />);
    type(screen.getByLabelText(/Most it may spend in total/), "12.50");
    expect(value().spend_limit_minor).toBe(1250);
    expect(screen.getAllByText("in USD").length).toBeGreaterThan(0);
  });

  it("shows what can never be chosen beside a list of kinds, and lets the routine kinds be ticked", () => {
    render(<Harness schema={sc.policy_form_policy.form} />);
    const g = screen.getByRole("group", { name: /What kinds of message/ });
    expect(within(g).getByText(/Always needs you, so it cannot be chosen here/).textContent).toMatch(/discount/i);
    fireEvent.click(within(g).getByLabelText(/Asking for a missing detail/));
    expect(value().message_classes).toEqual(["missing_info_request"]);
  });

  it("has no accessibility violations for the criterion, the policy and the connection forms, empty and with errors", async () => {
    for (const s of [schemaOf("qualify.criteria"), sc.policy_form_policy.form, sc.binding_form.form]) {
      const { container, unmount } = render(<Harness schema={s} show={false} />);
      expect(await violations(container)).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await violations(container)).toEqual([]);
      unmount();
    }
  });
});
