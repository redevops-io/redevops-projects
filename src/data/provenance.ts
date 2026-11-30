// What a source label means, for the chips that say where a screen's data comes from. The server sends a free-text
// label; the UI only claims "live" for a value it knows to be a real runtime source, and only says "demo corpus" or
// "fixture" for a value that names sample data. Anything else is described as it was sent, never promoted to "live".

export interface SourceChip { text: string; kind: "live" | "sample" | "none" | "unknown" }

const head = (v: string) => v.trim().toLowerCase();

/** The chip for a social-intelligence `data_source`. */
export function socialSourceChip(dataSource: string): SourceChip {
  const h = head(dataSource);
  if (/^(fixture|sample)\b/.test(h)) return { text: "demo corpus", kind: "sample" };
  if (/^(live|runtime)\b/.test(h)) return { text: "live", kind: "live" };
  if (/^(none|unavailable)\b/.test(h)) return { text: "not connected", kind: "none" };
  return { text: dataSource.trim(), kind: "unknown" };
}

/** The chip for a deployment inspection's `boundary.inspection`. */
export function inspectionChip(inspection: string): SourceChip {
  const h = head(inspection);
  if (h === "live") return { text: "live infra · read-only", kind: "live" };
  if (/^(fixture|sample)\b/.test(h)) return { text: "fixture", kind: "sample" };
  if (/^(none|unavailable)\b/.test(h)) return { text: "not connected", kind: "none" };
  return { text: inspection.trim(), kind: "unknown" };
}
