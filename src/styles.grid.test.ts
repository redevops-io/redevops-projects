/// <reference types="vite/client" />
// A grid track written as `1fr` is `minmax(auto, 1fr)`: it cannot shrink below the widest unbreakable thing inside it (a pill, a date),
// so with a wider fallback font the whole page became wider than a 390 px window (found on Linux, 14 px). Every flexible track in the
// stylesheet must be able to shrink: `minmax(0, 1fr)`.
import css from './styles.css?raw';
import { beforeAll, describe, expect, it } from 'vitest';

describe('styles.css grid tracks', () => {
  it('has no flexible track that cannot shrink', () => {
    const bare: string[] = [];
    for (const m of css.matchAll(/grid-template-columns:([^;}]+)/g)) {
      const withoutMinmax = m[1].replace(/minmax\([^)]*\)/g, '');
      if (/\d*\.?\d+fr/.test(withoutMinmax)) bare.push(m[0]);
    }
    expect(bare).toEqual([]);
  });
});

// Read from disk: vitest hands an empty string for a `?raw` stylesheet import, which would let these assertions pass on nothing.
describe('styles.css narrow screens', () => {
  let real = '';
  beforeAll(async () => {
    // @ts-expect-error node typings are not installed in this project; the module exists in the test runtime
    const { readFileSync } = await import('node:fs');
    real = readFileSync('src/styles.css', 'utf8')   // vitest runs from the repository root;
  });
  it('keeps the words of a fact label whole and stacks two-column facts below 600 px', () => {
    expect(real.length).toBeGreaterThan(1000);
    expect(real).toMatch(/\.facts th\{[^}]*overflow-wrap:normal/);
    expect(real).toMatch(/@media\(max-width:600px\)\{[^@]*\.facts\.stack[^@]*display:block/);
  });
});
