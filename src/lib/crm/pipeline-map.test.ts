import assert from "node:assert/strict";
import test from "node:test";
import {
  addBusinessDays,
  assertTransition,
  canTransition,
  columnForStage,
  laneFor,
  lifecycleForSalesStage,
  stageForColumn,
} from "./pipeline-map.ts";

test("quote sent stays pending until the client accepts", () => {
  assert.equal(laneFor({ lifecycle: "quote_sent", stage: "quote_sent" }), "pending");
  assert.equal(laneFor({ lifecycle: "submitted", stage: "new_lead" }), "pending");
  assert.equal(laneFor({ lifecycle: "negotiating", stage: "negotiation" }), "negotiations");
  assert.equal(laneFor({ lifecycle: "accepted", stage: "accepted_pending" }), "approved");
  assert.equal(laneFor({ lifecycle: "denied", stage: "closed_lost" }), "denied");
});

test("sales stages map onto the client lifecycle", () => {
  assert.equal(lifecycleForSalesStage("new_lead", "draft"), "draft");
  assert.equal(lifecycleForSalesStage("new_lead", "denied"), "submitted");
  assert.equal(lifecycleForSalesStage("new_lead", "declined_by_client"), "submitted");
  assert.equal(lifecycleForSalesStage("quote_preparation", "submitted"), "in_review");
  assert.equal(lifecycleForSalesStage("quote_sent", "in_review"), "quote_sent");
  assert.equal(lifecycleForSalesStage("closed_lost", "declined_by_client"), "declined_by_client");
  assert.equal(lifecycleForSalesStage("closed_won", "in_development"), "in_development");
});

test("illegal jumps are rejected and the happy path is allowed", () => {
  assert.equal(canTransition("draft", "submitted"), true);
  assert.equal(canTransition("quote_sent", "accepted"), true);
  assert.equal(canTransition("completed", "draft"), false);
  assert.throws(() => assertTransition("completed", "draft"), /Cannot move/);
  assert.equal(canTransition("in_review", "denied"), true);
});

test("board columns read and write the sales stages", () => {
  assert.equal(columnForStage("new_lead"), "new");
  assert.equal(columnForStage("quote_preparation"), "quote");
  assert.equal(columnForStage("quote_sent"), "quote");
  assert.equal(columnForStage("accepted_pending"), "won");
  assert.equal(columnForStage("closed_won"), "won");
  assert.equal(columnForStage("closed_lost"), "lost");
  assert.equal(columnForStage("not-a-stage"), "new");
  assert.equal(stageForColumn("quote"), "quote_preparation");
  assert.equal(stageForColumn("won"), "accepted_pending");
  assert.equal(stageForColumn("lost"), "closed_lost");
});

test("business days skip weekends and holidays", () => {
  const friday = new Date("2026-11-06T00:00:00.000Z");
  assert.equal(addBusinessDays(friday, 1, []), "2026-11-09");
  assert.equal(addBusinessDays(friday, 1, ["2026-11-09"]), "2026-11-10");
});
