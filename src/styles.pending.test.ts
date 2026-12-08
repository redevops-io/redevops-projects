// The layout rules the pending-decisions screens depend on at phone width (jsdom has no layout: real widths are checked in a real-browser run).
/// <reference types="vite/client" />
import css from './styles.css?raw';   // the real stylesheet: vite.config.ts processes `?raw` stylesheet imports in tests
import { describe, expect, it } from 'vitest';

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
