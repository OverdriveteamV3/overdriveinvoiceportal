import assert from "node:assert/strict";
import test from "node:test";
import { commitFits, decideReserve, quotaBand, usagePercent } from "./quota.ts";

const MB = 1_000_000;

const open = {
  quotaBytes: 50 * MB,
  usedBytes: 0,
  reservedBytes: 0,
  maxFileBytes: 10 * MB,
  suspended: false,
};

test("a file inside the allowance is reserved", () => {
  assert.deepEqual(decideReserve(open, 5 * MB), { ok: true });
});

test("a file over the allowance is rejected", () => {
  assert.equal(decideReserve({ ...open, usedBytes: 45 * MB }, 6 * MB).ok, false);
  assert.equal(decideReserve({ ...open, usedBytes: 45 * MB }, 6 * MB).reason, "quota_exceeded");
});

test("reserved bytes from another upload count against the allowance", () => {
  const decision = decideReserve({ ...open, reservedBytes: 45 * MB }, 6 * MB);
  assert.equal(decision.ok, false);
});

test("an unlimited account accepts a file inside the file size cap", () => {
  assert.equal(decideReserve({ ...open, quotaBytes: null, maxFileBytes: 50 * MB }, 40 * MB).ok, true);
});

test("suspension and oversize files are rejected", () => {
  assert.equal(decideReserve({ ...open, suspended: true }, MB).reason, "suspended");
  assert.equal(decideReserve(open, 11 * MB).reason, "file_too_large");
});

test("usage bands skip unlimited accounts", () => {
  assert.equal(usagePercent(10, null), null);
  assert.equal(quotaBand(null), "unlimited");
  assert.equal(quotaBand(75), "approaching");
  assert.equal(quotaBand(90), "near");
  assert.equal(quotaBand(100), "full");
});

test("committing the actual size still respects the allowance", () => {
  assert.equal(commitFits({ ...open, reservedBytes: 4 * MB, usedBytes: 40 * MB }, 4 * MB, 4 * MB), true);
  assert.equal(commitFits({ ...open, reservedBytes: 4 * MB, usedBytes: 47 * MB }, 4 * MB, 4 * MB), false);
});
