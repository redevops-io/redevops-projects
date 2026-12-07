/// <reference types="vite/client" />
import css from './styles.css?raw';
import { describe, expect, it } from 'vitest';

// Text drawn on the accent colour (the person's own question in Sidekick, primary buttons) must meet WCAG AA (4.5:1) in light and dark.
// Found by the installed-desktop dry run: white on the dark-mode accent was 2.11:1.
// (vite.config.ts processes `?raw` stylesheet imports in tests, so this is the real stylesheet; the first test below fails if it is not)
function blockTokens(start: number): Record<string, string> {
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const light = blockTokens(css.indexOf(':root{'));
const dark = blockTokens(css.indexOf(':root[data-theme="dark"]{'));
const darkAuto = blockTokens(css.indexOf(':root:not([data-theme="light"]){'));
function lum(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const TONES = ['ok', 'warn', 'bad', 'run'];

describe('text on the accent colour', () => {
  it.each([['light', light], ['dark', dark], ['dark (system preference)', darkAuto]])('%s: --on-accent on --accent is at least 4.5:1', (_n, t) => {
    expect(t['on-accent']).toBeTruthy();
    expect(ratio(t['on-accent'], t.accent)).toBeGreaterThanOrEqual(4.5);
  });
  it('the question bubble, primary buttons (and their hover) and the decorative logos use the token, not a fixed colour', () => {
    expect(css).toMatch(/\.msg\.you\{[^}]*color:var\(--on-accent\)/);
    expect(css).toMatch(/\.btn\.pri\{[^}]*color:var\(--on-accent\)/);
    expect(css).toMatch(/\.btn\.pri:hover\{[^}]*color:var\(--on-accent\)/);
    expect(css).toMatch(/\.brand \.logo\{[^}]*color:var\(--on-accent\)/);
    expect(css).toMatch(/\.sk \.hd \.logo\{[^}]*color:var\(--on-accent\)/);
    expect(css).not.toMatch(/\.btn\.pri[^{]*\{[^}]*color:#/);                 // no leftover fixed overrides
  });
});

/** a fixed text colour (hex, rgb()/hsl(), or a named colour) in any rule of ``text`` whose selector matches ``sel`` */
function fixedColours(text: string, sel: RegExp): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!sel.test(m[1])) continue;
    for (const c of m[2].matchAll(/(?:^|;)\s*color:\s*([^;]+)/g)) if (!/^var\(/.test(c[1].trim())) out.push(`${m[1].trim()} { color: ${c[1].trim()} }`);
  }
  return out;
}

const GUARDED = /\.btn\.pri|\.logo|\.msg\.you|\.nav \.badge|\.seg\b/;

describe('no fixed text colour is left on the accent and tone backgrounds', () => {
  it('primary buttons, logos, the question bubble, rail count badges and chart segments use tokens only (hex, rgb() or named such as white)', () => {
    expect(fixedColours(css, GUARDED)).toEqual([]);
  });
  it('the check itself catches named, hex and rgb() colours, and passes a token', () => {
    expect(fixedColours('.nav .badge{color:white}', GUARDED)).toEqual(['.nav .badge { color: white }']);
    expect(fixedColours('.btn.pri:hover{filter:none;color:#fff}', GUARDED)).toEqual(['.btn.pri:hover { color: #fff }']);
    expect(fixedColours('.seg.x{color: rgb(255,255,255)}', GUARDED)).toEqual(['.seg.x { color: rgb(255,255,255) }']);
    expect(fixedColours('.nav .badge{color:var(--on-warn)}', GUARDED)).toEqual([]);
  });
});

describe('rail count badges', () => {
  it.each([['light', light], ['dark', dark], ['dark (system preference)', darkAuto]])('%s: the badge text is at least 4.5:1 on --warn and on --muted', (_n, t) => {
    expect(ratio(t['on-warn'], t.warn)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t['on-muted'], t.muted)).toBeGreaterThanOrEqual(4.5);
  });
  it('the badges take the tokens', () => {
    expect(css).toMatch(/\.nav \.badge\{[^}]*color:var\(--on-warn\)/);
    expect(css).toMatch(/\.nav \.badge\.unknown\{[^}]*color:var\(--on-muted\)/);
  });
});

describe('a chart segment of a tone the app does not know', () => {
  it.each([['light', light], ['dark', dark], ['dark (system preference)', darkAuto]])('%s: it falls back to readable text on its own background (--ink on --panel-2)', (_n, t) => {
    expect(css).toMatch(/\.seg\{[^}]*color:var\(--ink\)[^}]*background:var\(--panel-2\)/);
    expect(ratio(t.ink, t['panel-2'])).toBeGreaterThanOrEqual(4.5);
  });
  it.each([['light', light], ['dark', dark], ['dark (system preference)', darkAuto]])('%s: its shape is outlined at 3:1 or more against the card and its own fill (WCAG 1.4.11)', (_n, t) => {
    expect(css).toMatch(/\.seg\{[^}]*outline:1px solid var\(--muted\)/);
    expect(ratio(t.muted, t.panel)).toBeGreaterThanOrEqual(3);
    expect(ratio(t.muted, t['panel-2'])).toBeGreaterThanOrEqual(3);
  });
});

describe('chart segment shapes and focus', () => {
  it('the stylesheet was read', () => expect(css.length).toBeGreaterThan(10000));
  it.each([['light', light], ['dark', dark], ['dark (system preference)', darkAuto]])('%s: an unknown-tone or muted segment is outlined at 3:1 or more against the card', (_n, t) => {
    expect(css).toMatch(/\.seg\.mut\{[^}]*outline:1px solid var\(--muted\)/);
    expect(ratio(t.muted, t.panel)).toBeGreaterThanOrEqual(3);
    expect(ratio(t.muted, t['line-2'])).toBeGreaterThanOrEqual(3);
  });
  it('the focus ring of a segment comes after every rule that sets a segment outline, so none removes it', () => {
    const ring = css.lastIndexOf('.seg:focus-visible');
    expect(ring).toBeGreaterThan(0);
    expect(css.slice(ring, css.indexOf('}', ring))).toMatch(/outline:2px solid var\(--accent\)/);
    for (const m of css.matchAll(/\.seg[^{}]*\{[^}]*outline[^}]*\}/g)) if (!m[0].includes(':focus-visible')) expect(m.index!).toBeLessThan(ring);
  });
});

describe('chart segment labels on the tone colours', () => {
  it.each([['light', light], ['dark', dark], ['dark (system preference)', darkAuto]])('%s: every --on-<tone> on its --<tone> is at least 4.5:1', (_n, t) => {
    for (const tone of TONES) {
      expect(t[`on-${tone}`], tone).toBeTruthy();
      expect(ratio(t[`on-${tone}`], t[tone]), tone).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('each segment tone takes its token', () => {
    for (const tone of TONES) expect(css).toMatch(new RegExp(`\\.seg\\.${tone}\\{color:var\\(--on-${tone}\\)\\}`));
  });
});
