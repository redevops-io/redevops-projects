// How the pages name the product they are part of. A hosted or sample deployment is "ReDevOps"; the installed app says its own name
// (`app` in the answer of /api/desktop: "rAIls Apps" in the Mac App Store build), so the wordmark, the tab title and the Settings words
// match the window the person opened them from. Set once by the app shell when the installed app answers.
export interface AppIdentity { name: string; store: boolean; installed: boolean }

export const DEFAULT_BRAND = "ReDevOps";
export const appIdentity: AppIdentity = { name: DEFAULT_BRAND, store: false, installed: false };

export function setAppIdentity(app: { name?: unknown; store?: unknown } | null | undefined): void {
  const name = typeof app?.name === "string" && app.name.trim() && app.name.length <= 60 ? app.name.trim() : DEFAULT_BRAND;
  Object.assign(appIdentity, { name, store: app?.store === true, installed: !!app });
}

export function resetAppIdentity(): void {
  Object.assign(appIdentity, { name: DEFAULT_BRAND, store: false, installed: false });
}

/** The browser tab's title: where the person is, then the product ("Settings · rAIls Apps"); a count of what needs them first. */
export function pageTitle(where: string, count?: number | null, unknown?: boolean): string {
  const base = `${where} · ${appIdentity.name}`;
  return unknown ? `(?) ${base}` : count && count > 0 ? `(${count}) ${base}` : base;
}
