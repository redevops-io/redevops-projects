// The layout rules the pending-decisions screens depend on at phone width (jsdom has no layout: the real 400 px run is e2e/pending-decisions.mjs).
// @ts-ignore  (no Node typings in this project; Vitest runs in Node)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles.css', 'utf8');   // read from disk: Vitest's `?raw` css import is empty

describe('styles.css at phone width', () => {
  it('is read', () => { expect(css.length).toBeGreaterThan(1000); });
  it('the compact rail hides labels but keeps the count: no rule hides .nav .badge', () => {
    const hidden = [...css.matchAll(/([^{}]+)\{[^{}]*display:none[^{}]*\}/g)].map((m) => m[1]);
    expect(hidden.filter((sel) => /\.badge/.test(sel))).toEqual([]);
    expect(css).toMatch(/@media\(max-width:820px\)\{[\s\S]*?\.nav \.badge\{position:absolute/);
  });
  it('rows that carry a pill and a button can wrap instead of widening the page', () => {
    expect(css).toMatch(/\.row\.wrap\{flex-wrap:wrap\}/);
    expect(css).toMatch(/\.row\.wrap \.grow\{flex:1 1 13rem\}/);
  });
});
