import assert from "node:assert/strict";
import test from "node:test";
// @ts-ignore — plain JS module
import { monitorPlan } from "../cron-worker/src/index.js";

// 2026-12-01 is a Tuesday (EST, UTC-5); 2026-07-14 is a Tuesday (EDT, UTC-4).
const est = (hhmm: string, day = "2026-12-01") => Date.parse(`${day}T${hhmm}:00-05:00`);

test("weekday priority windows run every 5 minutes", () => {
  for (const t of ["09:00", "09:05", "10:55", "15:30", "16:45"]) {
    const plan = monitorPlan(est(t));
    assert.equal(plan?.cadence, "priority-5m", t);
  }
});

test("weekday daytime runs every 10 minutes, nights every 30", () => {
  assert.equal(monitorPlan(est("12:10"))?.cadence, "daytime-10m");
  assert.equal(monitorPlan(est("12:15")), null);
  assert.equal(monitorPlan(est("02:30"))?.cadence, "offpeak-30m");
  assert.equal(monitorPlan(est("02:10")), null);
  assert.equal(monitorPlan(est("20:00"))?.cadence, "offpeak-30m");
});

test("weekends use the off-peak cadence even during business hours", () => {
  assert.equal(monitorPlan(est("09:05", "2026-12-05")), null);          // Saturday
  assert.equal(monitorPlan(est("09:30", "2026-12-06"))?.cadence, "offpeak-30m"); // Sunday
});

test("Eastern time is respected across daylight saving (EDT)", () => {
  assert.equal(monitorPlan(Date.parse("2026-07-14T09:05:00-04:00"))?.cadence, "priority-5m");
});

test("every run fetches all of group 1 plus two rotating quarter-batches", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const plan = monitorPlan(est("09:00") + i * 5 * 60_000);
    const batches = plan!.batches.split(",");
    assert.equal(batches[0], "1");
    assert.equal(batches.length, 3);
    batches.slice(1).forEach((b: string) => { assert.match(b, /^[2-4]:[1-4]$/); seen.add(b); });
  }
  assert.equal(seen.size, 12, "groups 2-4 fully covered within 30 minutes at peak");
});
