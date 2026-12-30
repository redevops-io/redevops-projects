import type { Egress, Endpoint, KeyState, ModelProblem } from "./context";
import type { Health } from "./types";

// One reading of the model status for every screen that shows it (Settings › Models, Your context, the Set up card on Today and Summary).
// A selected model is not necessarily one that can answer: the app says which is selected and, separately, whether its key can be read.
// Nothing here probes the address. An older app that does not send the new fields keeps working, but what it does not say is "not known",
// and "not known" is never drawn as usable or as done.

export interface EndpointStatus {
  /** undefined: the app does not say */
  selected: boolean | undefined;
  /** undefined: not known (an older app, a saved key while the store is open) */
  key: KeyState | undefined;
  /** undefined: not known */
  usable: boolean | undefined;
  problem: ModelProblem | null | undefined;
}

/** an app that keeps the key saved for an address when it is authorized again without one (it sends the new fields) */
export function keepsKeysByDefault(eg: Egress | null | undefined): boolean {
  return !!eg && (eg.answering !== undefined || eg.selected !== undefined || eg.endpoints.some((e) => typeof e.key === "string"));
}

function selectedId(eg: Egress): string | null | undefined {
  return eg.selected !== undefined ? eg.selected : eg.serving;
}

function isSelected(eg: Egress, e: Endpoint): boolean | undefined {
  if (typeof e.selected === "boolean") return e.selected;
  const id = selectedId(eg);
  if (id !== undefined) return id === e.id;
  // the oldest app said only this, and then it meant selected
  if (typeof e.in_use === "boolean") return e.in_use;
  if (typeof e.serves_questions === "boolean") return e.serves_questions;
  return undefined;
}

function keyState(eg: Egress, e: Endpoint): KeyState | undefined {
  if (e.key) return e.key;
  // an older app: only what it says for sure. A saved key while its store is closed cannot be read; otherwise it is not known.
  if (e.key_stored) return eg.credentials && eg.credentials.available === false ? "inaccessible" : undefined;
  if (e.key_env) return undefined;
  return "none_needed";
}

export function endpointStatus(eg: Egress, e: Endpoint): EndpointStatus {
  const selected = isSelected(eg, e);
  const key = keyState(eg, e);
  let problem: ModelProblem | null | undefined;
  if (e.problem !== undefined) problem = e.problem ?? null;
  else if (e.needs_consent) problem = "needs_consent";
  else if (key === "inaccessible") problem = "key_inaccessible";
  else if (key === "missing") problem = "key_missing";
  else problem = key === undefined ? undefined : null;
  const usable = typeof e.usable === "boolean" ? e.usable : problem ? false : problem === null ? true : undefined;
  return { selected, key, usable, problem };
}

/** the pill of an authorized address; undefined when the app does not say which is selected */
export function statusPill(s: EndpointStatus): { label: string; tone: Health } | undefined {
  if (s.selected === undefined) return undefined;
  if (!s.selected) return { label: "Allowed, not selected", tone: "mut" };
  if (s.usable === true) return { label: "Selected", tone: "ok" };
  if (s.problem === "key_missing") return { label: "Selected · key missing", tone: "warn" };
  if (s.problem === "needs_consent") return { label: "Selected · needs your confirmation", tone: "warn" };
  if (s.usable === false) return { label: "Selected · cannot answer now", tone: "warn" };
  return { label: "Selected", tone: "mut" };               // whether it can answer is not known
}

const nameOf = (e: Endpoint) => `${e.url}${e.model ? ` (${e.model})` : ""}`;

/** the one sentence about the selected model: the app's own words when it sends them */
export function selectedWords(eg: Egress): string {
  if (eg.selected_words) {
    const remedy = eg.selected_remedy && !eg.selected_words.includes(eg.selected_remedy) ? ` ${eg.selected_remedy}` : "";
    return `${eg.selected_words}${remedy}`;
  }
  const id = selectedId(eg);
  if (id === undefined) return "";
  const e = id ? eg.endpoints.find((x) => x.id === id) : undefined;
  if (!e) return eg.endpoints.length > 0 ? "None of the authorized addresses is selected to answer your questions." : "";
  const s = endpointStatus(eg, e);
  const name = nameOf(e);
  if (s.usable === true) return `Your questions go to ${name}.`;
  if (s.problem === "key_inaccessible") {
    const remedy = eg.selected_remedy || eg.credentials?.remedy;
    return `${name} is selected, but it cannot answer now: its key cannot be read (the app's credential store is not open).${remedy ? ` ${remedy}` : ""}`;
  }
  if (s.problem === "key_missing") {
    return e.key_env && !e.key_stored
      ? `${name} is selected, but its key is missing: the variable ${e.key_env} is not set for this app.`
      : `${name} is selected, but its key is missing: enter it again in Settings › Models.`;
  }
  if (s.problem === "needs_consent") return `${name} is selected, but it needs your confirmation again: nothing is sent there until you confirm it in Settings › Models.`;
  if (s.usable === false) return `${name} is selected, but it cannot answer now.${e.problem_words ? ` ${e.problem_words}` : ""}`;
  return `${name} is selected to answer your questions.`;
}

/** the Set up card's first step: done only when the selected model can answer; null when that is not known */
export function modelAnswering(eg: Egress): boolean | null {
  if (eg.answering !== undefined) return !!eg.answering;
  const chosen = eg.endpoints.filter((x) => isSelected(eg, x) === true);
  if (chosen.length === 0) return selectedId(eg) ? null : false;        // selected, but not among the addresses listed: not known
  const usable = chosen.map((x) => endpointStatus(eg, x).usable);
  return usable.some((u) => u === true) ? true : usable.every((u) => u === false) ? false : null;
}

/** whether a model is selected at all (then the Set up card says what keeps it from answering) */
export function modelSelected(eg: Egress): boolean {
  return !!selectedId(eg) || eg.endpoints.some((x) => isSelected(eg, x) === true);
}
