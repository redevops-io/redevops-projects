// @ts-ignore  (no Node typings in this project; Vitest runs in Node)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Text drawn on the accent colour (the person's own question in Sidekick, primary buttons) must meet WCAG AA (4.5:1) in light and dark.
// Found by the installed-desktop dry run: white on the dark-mode accent was 2.11:1.
const css = readFileSync('src/styles.css', 'utf8');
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
