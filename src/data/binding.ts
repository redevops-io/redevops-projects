// The confirmation binding, in ONE place (runtime-contracts #55 `analysis.binding_of`, recipe aos.confirmation-binding/v3). The screen
// recomputes it only as defence in depth: what makes a confirmation authentic is the approvals layer's signature, which the server checks;
// the server's verdict is the gate. The next recipe changes BINDING_RECIPE and bindingOf here, nowhere else.
import { canonicalJson, sha256Hex } from "./sha256";

export const BINDING_RECIPE = "aos.confirmation-binding/v3";
/** What resolution assigns to an evidence item rather than what a person confirmed (`resolved.ITEM_LABEL_FIELDS`). */
export const ITEM_LABEL_FIELDS = ["role", "status", "superseded_by", "verification", "confirmation"];
/** What resolution assigns to a chain step rather than what a person confirmed (`resolved.STEP_LABEL_FIELDS`). */
export const STEP_LABEL_FIELDS = ["verification", "precedence", "confirmation"];

const without = (o: unknown, fields: string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (typeof o === "object" && o !== null && !Array.isArray(o))
    for (const k of Object.keys(o)) if (!fields.includes(k)) out[k] = (o as Record<string, unknown>)[k];
  return out;
};
/** `resolved.item_content`: the item's wire form without its label fields. */
export const itemContent = (item: unknown) => without(item, ITEM_LABEL_FIELDS);
/** `resolved.step_content`: a chain step's wire form without its label fields. */
export const stepContent = (step: unknown) => without(step, STEP_LABEL_FIELDS);

/** sha256 (hex) of the canonical JSON of {recipe, slot (the slot's wire form), item (the confirmed item's content), relation (the
 *  confirmed chain step's content, or null), verifier_version, documents (sorted, unique)}; null when it cannot be canonicalised. */
export function bindingOf(b: { slot: unknown; item: unknown; relation: unknown; verifierVersion: unknown; documents: string[] }): string | null {
  const body = { recipe: BINDING_RECIPE, slot: b.slot, item: itemContent(b.item), relation: b.relation ?? null, verifier_version: b.verifierVersion,
    documents: [...new Set(b.documents)].sort() };
  const c = canonicalJson(body);
  return c === null ? null : sha256Hex(c);
}

/** Whether every chain step that applies the confirmed item is exactly the confirmed relation (a confirmation with no relation applies to
 *  no step). */
export function stepsMatchRelation(chain: unknown[], itemRef: string, relation: unknown): boolean {
  const want = relation === null || relation === undefined ? null : canonicalJson(relation);
  for (const st of chain) {
    if (typeof st !== "object" || st === null || (st as Record<string, unknown>).change !== itemRef) continue;
    if (want === null || canonicalJson(stepContent(st)) !== want) return false;
  }
  return true;
}
