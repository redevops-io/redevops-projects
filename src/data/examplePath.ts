// An example folder path in the form of the system the app runs on (a macOS path on Linux or Windows reads as wrong).
export function examplePath(nav: { platform?: string; userAgent?: string } = typeof navigator !== "undefined" ? navigator : {}): string {
  const p = `${nav.platform ?? ""} ${nav.userAgent ?? ""}`;
  if (/Mac|iPhone|iPad/.test(p)) return "/Users/you/Documents/Contracts";
  if (/\bWin/.test(p)) return "C:\\Users\\you\\Documents\\Contracts";
  return "/home/you/Documents/Contracts";
}
