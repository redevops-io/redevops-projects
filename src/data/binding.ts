// The confirmation binding, in ONE place (runtime-contracts #55 `analysis.binding_of`, recipe aos.confirmation-binding/v2). The screen
// recomputes it only as defence in depth: what makes a confirmation authentic is the approvals layer's signature, which the server checks;
// the server's verdict is the gate. TODO(#55): the recipe moves to v3; change BINDING_RECIPE and bindingOf here, nowhere else.
import { canonicalJson, sha256Hex } from "./sha256";

export const BINDING_RECIPE = "aos.confirmation-binding/v2";

/** sha256 (hex) of the canonical JSON of {recipe, slot, value (full wire, raw included, or null), span {locator, quote_hash},
 *  text {start, end} or null, content_hash, extractor {kind, id, version}, verifier_version, documents (sorted, unique)}; null when the
 *  inputs cannot be canonicalised. */
export function bindingOf(b: { slot: string; value: unknown; locator: unknown; quoteHash: unknown; textStart: unknown; textEnd: unknown;
  contentHash: unknown; extractor: unknown; verifierVersion: unknown; documents: string[] }): string | null {
  const ex = typeof b.extractor === "object" && b.extractor !== null ? b.extractor as Record<string, unknown> : {};
  const body = { recipe: BINDING_RECIPE, slot: b.slot, value: b.value ?? null, span: { locator: b.locator, quote_hash: b.quoteHash },
    text: b.textStart === undefined || b.textStart === null ? null : { start: b.textStart, end: b.textEnd }, content_hash: b.contentHash,
    extractor: { kind: ex.kind, id: ex.id, version: ex.version }, verifier_version: b.verifierVersion, documents: [...new Set(b.documents)].sort() };
  const c = canonicalJson(body);
  return c === null ? null : sha256Hex(c);
}
