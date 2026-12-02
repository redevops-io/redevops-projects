// What a source label means, for the chips that say where a screen's data comes from. The server sends a free-text
// label; the UI only claims "live" for a value it knows to be a real runtime source, and only says "demo corpus" or
// "fixture" for a value that names sample data. Anything else is described as it was sent, never promoted to "live".

export interface SourceChip { text: string; kind: "live" | "sample" | "none" | "unknown" }

const head = (v: string) => (typeof v === "string" ? v : "").trim().toLowerCase();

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
  return { text: (typeof inspection === "string" ? inspection : "").trim(), kind: "unknown" };
}

/** What a deployment inspection may be said to have established. Only `answered` allows a statement about findings, and
 *  only a live read that reached the deployment answers; a sample snapshot is a demonstration; everything else was not checked. */
export interface InspectionAnswer {
  state: "answered" | "sample" | "not_checked";
  /** Why nothing was checked, when the payload or the connection says. Empty when it does not. */
  reason: string;
}

const BARE = /^(live|unavailable|none|unknown|stale|unreachable|not connected|n\/a)$/;

function reasonFrom(raw: string): string {
  const t = raw.trim();
  const paren = t.match(/\(([^()]+)\)/);
  if (paren) return paren[1].trim();
  const dash = t.match(/^[a-z ]+?\s*(?:—|-|:)\s+(.+)$/i);
  if (dash) return dash[1].trim();
  return BARE.test(t.toLowerCase()) ? "" : t;
}

/** The answer a `/deployment-inspection` payload gives. Missing or malformed fields are treated as "not checked",
 *  never as "nothing found". */
export function inspectionAnswer(p: { boundary?: { inspection?: unknown } | null; connected?: unknown; reason?: unknown }): InspectionAnswer {
  const raw = typeof p?.boundary?.inspection === "string" ? p.boundary.inspection : "";
  const chip = inspectionChip(raw);
  const given = typeof p?.reason === "string" ? p.reason.trim() : "";
  if (chip.kind === "sample") return { state: "sample", reason: "" };
  if (chip.kind === "live" && p?.connected === true) return { state: "answered", reason: "" };
  const named = (p as { target?: unknown } | null | undefined)?.target !== "";           // `""`: nothing is named for inspection
  const reason = given || reasonFrom(raw) || (p?.connected === false ? (named ? "the deployment is unreachable" : "no deployment is named for inspection") : "");
  return { state: "not_checked", reason };
}
