// SHA-256 (FIPS 180-4) over UTF-8 text, synchronously, for recomputing a decision's resolution_version on the screen (defence in depth;
// the server's validation is the gate). Tested against the standard vectors in sha256.test.ts.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const len = bytes.length;
  const total = ((len + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(total);
  m.set(bytes); m[len] = 0x80;
  const bits = len * 8;
  const dv = new DataView(m.buffer);
  dv.setUint32(total - 4, bits >>> 0); dv.setUint32(total - 8, Math.floor(bits / 2 ** 32));
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

/** runtime-contracts `canonical_json`, for the inputs this screen recomputes digests over (a decision's inputs, a confirmation binding).
 *  Sorted keys (by code point), no spaces, NFC text, members whose value is null dropped (as the server's canonicalize drops None),
 *  integers only. It is NOT identical to `canonical_json` for every input; where they would differ, this side refuses (null), so a
 *  digest cannot match by accident (fail closed):
 *  - two keys that become the same after NFC: the server keeps the last, this refuses;
 *  - a lone surrogate: the server raises, this refuses;
 *  - a float, NaN, or an integer beyond 2^53: the server raises (floats) or keeps it (big integers), this refuses both;
 *  - JSON numbers written as 1.0 or 1e3 arrive here as the integers 1 and 1000 (JSON.parse), where the server would raise; the screen
 *    never reads numbers in these inputs, and the verdict is the gate either way. */
export function canonicalJson(v: unknown, depth = 0): string | null {
  if (depth > 32) return null;
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : null;
  if (typeof v === "string") return LONE_SURROGATE.test(v) ? null : JSON.stringify(v.normalize("NFC"));
  if (Array.isArray(v)) { const p = v.map((x) => canonicalJson(x, depth + 1)); return p.includes(null) ? null : `[${p.join(",")}]`; }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys: [string, string][] = [];
    const seen = new Set<string>();
    for (const k of Object.keys(o)) {
      if (o[k] === null || o[k] === undefined) continue;                                   // canonicalize drops None members
      if (LONE_SURROGATE.test(k)) return null;
      const n = k.normalize("NFC");
      if (seen.has(n)) return null;                                                         // NFC-colliding keys: refuse
      seen.add(n); keys.push([n, k]);
    }
    keys.sort((x, y) => byCodePoint(x[0], y[0]));
    const p = keys.map(([n, k]) => { const c = canonicalJson(o[k], depth + 1); return c === null ? null : `${JSON.stringify(n)}:${c}`; });
    return p.includes(null) ? null : `{${p.join(",")}}`;
  }
  return null;
}
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
function byCodePoint(a: string, b: string): number {
  const x = Array.from(a, (c) => c.codePointAt(0)!), y = Array.from(b, (c) => c.codePointAt(0)!);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}
