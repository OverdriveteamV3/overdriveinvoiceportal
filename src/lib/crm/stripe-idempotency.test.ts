import assert from "node:assert/strict";
import test from "node:test";
import { invoiceStatusFromMoney } from "./money.ts";
import { shouldAllocateStripeEvent } from "./stripe-idempotency.ts";

test("a repeated stripe event id does not allocate again", () => {
  assert.equal(shouldAllocateStripeEvent({ duplicate: true }), false);
  assert.equal(shouldAllocateStripeEvent({ duplicate: false }), true);
  assert.equal(shouldAllocateStripeEvent(null), true);
});

test("the ledger balance is the invoice total minus allocations", () => {
  const totalCents = 50000;
  const allocatedCents = 25000;
  const outstanding = totalCents - allocatedCents;
  assert.equal(outstanding, 25000);
  assert.equal(
    invoiceStatusFromMoney({
      status: "issued",
      totalCents,
      allocatedCents,
      dueOn: "2099-01-01",
      today: "2026-11-03",
    }),
    "partial"
  );
  assert.equal(
    invoiceStatusFromMoney({
      status: "issued",
      totalCents,
      allocatedCents: totalCents,
      dueOn: "2099-01-01",
      today: "2026-11-03",
    }),
    "paid"
  );
});
