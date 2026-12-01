import assert from "node:assert/strict";
import test from "node:test";
import { emptyIntake } from "./intake.ts";
import { suggestedTotalCents, suggestLines, type PricingRule } from "./pricing.ts";

const rules: PricingRule[] = [
  { service: "Website Development", itemKey: "base", label: "Website", amountCents: 100000, perUnit: "once" },
  { service: "*", itemKey: "page", label: "Page", amountCents: 15000, perUnit: "page" },
  { service: "*", itemKey: "sms", label: "SMS", amountCents: 8000, perUnit: "once" },
];

test("page count and add-ons build an editable estimate", () => {
  const intake = emptyIntake({ service: "Website Development" });
  intake.pages = ["Home", "About"];
  intake.sms = true;
  const lines = suggestLines(intake, rules);
  assert.equal(suggestedTotalCents(lines), 100000 + 15000 * 2 + 8000);
});

test("a custom function is flagged even when its price is manual", () => {
  const intake = emptyIntake({ service: "Software" });
  intake.pages = [];
  intake.customFunction = "Members need a private approval queue.";
  const lines = suggestLines(intake, rules);
  assert.equal(lines.some((line) => line.label.startsWith("Custom function")), true);
  assert.equal(suggestedTotalCents(lines), 0);
});
