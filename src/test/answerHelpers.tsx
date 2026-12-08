import { render, screen } from "@testing-library/react";
import { DocumentAnswer } from "../components/ContractFacts";
import { factsOf, buildViews } from "../data/contractFacts";
import type { ConfirmationRecord } from "../data/contractFacts";
import type { FactConfirmationApi } from "../data/factConfirmation";

export const NO_VALUE = "No current value is given";
/** Draw a whole document answer (figures + quotations from one set of views), as Sidekick does. */
export function drawAnswer(reply: Record<string, unknown>, opts: { api?: FactConfirmationApi | null; records?: ConfirmationRecord[]; verifierVersion?: string } = {}) {
  return render(<DocumentAnswer reply={reply} api={opts.api ?? null} records={opts.records} verifierVersion={opts.verifierVersion} citations={(Array.isArray(reply.citations) ? reply.citations : undefined) as never}
    extractive={reply.extractive === true} />);
}
export const cells = () => screen.queryAllByTestId("current-value").map((n) => n.textContent ?? "");
export const current = () => screen.getByTestId("current-value").textContent ?? "";
export const lineTexts = () => Array.from(document.querySelectorAll(".sk-linestatus li")).map((li) => `${li.getAttribute("data-status")}|${li.textContent}`);
export const opened = () => Array.from(document.querySelectorAll(".sk-cites details")).map((d) => d.hasAttribute("open"));
export { factsOf, buildViews };
