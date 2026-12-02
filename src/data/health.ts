// What the deployment's health indicator says. Four states, never a bare "…": nothing was checked, a check is running, the check could not
// be done, or it was checked, which then carries the result. It is green only for a check that ran and passed.
import type { Health, ProjectRef } from "./types";

export type HealthState = "unchecked" | "checking" | "unavailable" | "checked";
export interface HealthCheck { state: HealthState; result?: "ok" | "degraded" | "error" | null; detail?: string }
export interface HealthView { state: HealthState; label: string; tone: Health; detail: string }

/** "Checking" has an end: a check that has not finished after this long is said to be unavailable (the app goes on asking). */
export const CHECKING_LIMIT_MS = 20_000;
export const CHECKING_POLL_MS = 3_000;

const view = (state: HealthState, label: string, tone: Health, detail: string): HealthView => ({ state, label, tone, detail });

/** `project`: what the app last answered (null: no answer yet). `failed`: the latest read failed. `overdue`: it has been checking too long. */
export function healthView(project: ProjectRef | null, failed = false, overdue = false): HealthView {
  if (failed) return view("unavailable", "Health: unavailable", "warn", "The app could not be asked about its health just now.");
  if (!project) return view("checking", "Health: checking…", "mut", "Asking the app.");
  const said = project.health_check;
  // a runtime that predates `health_check`: it says ok, degraded or error only after a check ran, and anything else means none did
  const word = String(project.health);
  const check: HealthCheck = said ?? (word === "ok" || word === "degraded" || word === "error"
    ? { state: "checked", result: word, detail: project.health_detail } : { state: "unchecked", detail: project.health_detail });
  const detail = check.detail ?? project.health_detail ?? "";
  if (check.state === "checking") return overdue
    ? view("unavailable", "Health: unavailable", "warn", `The check did not finish in time. ${detail}`.trim())
    : view("checking", "Health: checking…", "mut", detail || "A check is running.");
  if (check.state === "unavailable") return view("unavailable", "Health: unavailable", "warn", detail || "The check could not be done.");
  if (check.state === "checked" && check.result === "ok") return view("checked", "Health: checked, OK", "ok", detail);
  if (check.state === "checked" && check.result === "degraded") return view("checked", "Health: checked, needs attention", "warn", detail);
  if (check.state === "checked" && check.result === "error") return view("checked", "Health: checked, failing", "bad", detail);
  return view("unchecked", "Health: not checked", "mut", detail || "No health check has run on this installation.");
}
