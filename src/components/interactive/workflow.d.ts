import type { ViewQuestion } from "../../data/types";
export function viewCard(label: string, load: () => Promise<unknown>, handlers: {
  route: string; initialStep?: string;
  actions: Record<string, {label: string; run: () => void}>;
  ask: (question: Omit<ViewQuestion, "thread_id">) => void;
}): HTMLButtonElement;
export function valid(view: unknown): boolean;
export function closeWorkspace(source?: HTMLButtonElement): void;
