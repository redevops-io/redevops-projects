import { describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex } from "./sha256";

describe("sha256", () => {
  it("matches the FIPS 180-4 vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(sha256Hex("a".repeat(1000))).toBe("41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
  });
  it("canonical JSON: sorted keys, no spaces, NFC, integers only", () => {
    expect(canonicalJson({ b: 1, a: ["x", true, null] })).toBe('{"a":["x",true,null],"b":1}');
    expect(canonicalJson({ a: 1.5 })).toBeNull();
    expect(canonicalJson("e\u0301")).toBe(JSON.stringify("\u00e9"));
  });
  it("gives the bytes runtime-contracts canonical_json gives (vectors computed with it)", () => {
    const body = { contract_version: "aos.resolution-contract/1", fact_ref: "fam:x#slot:monthly fee", as_of: "2026-12-06", snapshot_id: "rcv1:" + "f".repeat(64),
      inputs: { documents: ["a".repeat(64)], extractor_version: "1", linker_version: "1", verifier_version: "2", confirmations: ["b".repeat(64)] } };
    expect(sha256Hex(canonicalJson(body)!)).toBe("98688fa34da77df80b1e8c2784654b3e08cf5ca12d97f1908ef003a557482bae");
    expect(sha256Hex(canonicalJson({ k: "caf\u00e9 \u2028" })!)).toBe("c1851f42491ef04a6198d834714cc22966d0bc46d487613a4678ea22eaf38a81");
  });
});
