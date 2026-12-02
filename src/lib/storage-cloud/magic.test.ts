import assert from "node:assert/strict";
import test from "node:test";
import { checkMagic, escapePreviewCell, svgIsUnsafe } from "./magic.ts";

test("jpeg and png signatures are required", () => {
  assert.equal(checkMagic("image/jpeg", Uint8Array.from([0xff, 0xd8, 0xff, 0x00])).ok, true);
  assert.equal(checkMagic("image/jpeg", Uint8Array.from([0x89, 0x50, 0x4e, 0x47])).ok, false);
  assert.equal(checkMagic("image/png", Uint8Array.from([0x89, 0x50, 0x4e, 0x47])).ok, true);
});

test("a renamed executable is not accepted as a pdf", () => {
  assert.equal(checkMagic("application/pdf", Uint8Array.from([0x4d, 0x5a, 0x00])).ok, false);
});

test("unsafe svg is rejected", () => {
  assert.equal(svgIsUnsafe("<svg><script>alert(1)</script></svg>"), true);
  assert.equal(checkMagic("image/svg+xml", new TextEncoder().encode("<svg><script></script></svg>")).ok, false);
  assert.equal(checkMagic("image/svg+xml", new TextEncoder().encode("<svg></svg>")).ok, true);
  assert.equal(checkMagic("application/rtf", new TextEncoder().encode("{\\rtf1\\ansi hello}")).ok, true);
  assert.equal(checkMagic("application/rtf", new TextEncoder().encode("not rtf")).ok, false);
  assert.equal(checkMagic("text/plain", new TextEncoder().encode("Windows notepad")).ok, true);
  assert.equal(checkMagic("text/plain", Uint8Array.from([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00])).ok, true);
  assert.equal(checkMagic("text/plain", Uint8Array.from([0x4d, 0x5a, 0x00, 0x00])).ok, false);
});

test("csv formulas are escaped", () => {
  assert.equal(escapePreviewCell("=cmd()"), "'=cmd()");
  assert.equal(escapePreviewCell("hello"), "hello");
});
