import { describe, expect, it } from "vitest";
// @ts-ignore  (no Node typings in this project; Vitest runs in Node, from the project folder)
import { readFileSync, readdirSync } from "node:fs";

// The parity guard of the pages (the app's own guard is agentic-os tests/test_edition_parity.py and docs/EDITIONS.md): every place the
// pages ask "is this the Mac App Store build?" is listed here with the number of times it asks and why. A new question, or one that
// moved, fails until it is listed, so a difference between the editions is always a decision someone wrote down.
//
// The question is `appIdentity.store` (the app's own answer, data/appIdentity.ts) or the `store` flag of the folder answer
// (`folders.store` / `folders?.store`). `credentials.store` is where a key is kept (a keychain or a key file), not the edition.

const ROOT = "src";
const ASKS = /\bappIdentity\s*\.\s*store\b|\bfolders\s*\??\s*\.\s*store\b|\bapp\s*\??\s*\.\s*store\b/g;

const EXPECTED: Record<string, { uses: number; why: string }> = {
  "data/appIdentity.ts": { uses: 1, why: "reads the app's answer (`app.store` of /api/desktop) once; every other page asks appIdentity" },
  "components/SetupChecklist.tsx": { uses: 1, why: "the folder step says where a folder is allowed: the Store build's own window, or a data source" },
  "views/Sources.tsx": { uses: 1, why: "the Store build reads only folders the person allowed in its window; the list says so" },
  "views/ContextPlaces.tsx": { uses: 2, why: "a remembered place gives no access (in the Store build access is given in the app's window); "
    + "and the Store build, which writes no model.env outside its own folder, shows the Suite services card with the lines to put there (#81 F-2)" },
};

// a comment that only talks about the build is not a question
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

function sources(dir: string): string[] {
  return (readdirSync(dir, { withFileTypes: true }) as { name: string; isDirectory(): boolean }[]).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

function uses(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of sources(ROOT)) {
    const n = (code(readFileSync(f, "utf8")).match(ASKS) ?? []).length;
    if (n) out[f.slice(ROOT.length + 1)] = n;
  }
  return out;
}

describe("edition parity of the pages", () => {
  it("every Store question is listed with its count and its reason", () => {
    expect(uses()).toEqual(Object.fromEntries(Object.entries(EXPECTED).map(([f, e]) => [f, e.uses])));
    for (const [f, e] of Object.entries(EXPECTED)) expect(e.why.length, f).toBeGreaterThan(20);
  });

  it("sees a question in code, an alias of it, and not one in a comment", () => {
    const count = (t: string) => (code(t).match(ASKS) ?? []).length;
    expect(count("const s = appIdentity.store;\nif (s) x();")).toBe(1);
    expect(count("{folders?.store ? a : b}")).toBe(1);
    expect(count("// appIdentity.store decides this\n/* folders.store */ const k = eg?.credentials?.store;")).toBe(0);
  });
});
