import assert from "node:assert/strict";
import test from "node:test";
// @ts-ignore — plain JS modules shared with the cron Worker
import { monitorPlan, DEFAULT_SCHEDULE, validateSchedule, describeSchedule } from "../cron-worker/src/schedule.js";
// @ts-ignore
import { loadSchedule } from "../cron-worker/src/index.js";

// 2026-12-01 is a Tuesday (EST, UTC-5); 2026-12-05 is a Saturday.
const et = (hhmm: string, day = "2026-12-01") => Date.parse(`${day}T${hhmm}:00-05:00`);

test("default: weekdays 9 AM-6 PM every 10 minutes", () => {
  assert.equal(DEFAULT_SCHEDULE.businessIntervalMinutes, 10);
  assert.equal(DEFAULT_SCHEDULE.offHoursIntervalMinutes, 240);
  for (const t of ["09:00", "09:10", "12:30", "17:50"]) assert.equal(monitorPlan(et(t))?.cadence, "business-10m", t);
  for (const t of ["09:05", "12:35", "17:55"]) assert.equal(monitorPlan(et(t)), null, t);
});

test("default: other times and weekends every 4 hours on the clock", () => {
  assert.equal(monitorPlan(et("18:00")), null, "6 PM is not a 4-hour mark");
  assert.equal(monitorPlan(et("20:00"))?.cadence, "off-hours-240m");
  assert.equal(monitorPlan(et("00:00"))?.cadence, "off-hours-240m");
  assert.equal(monitorPlan(et("04:00"))?.cadence, "off-hours-240m");
  assert.equal(monitorPlan(et("08:00"))?.cadence, "off-hours-240m");
  assert.equal(monitorPlan(et("02:00")), null);
  assert.equal(monitorPlan(et("09:10", "2026-12-05")), null, "Saturday morning");
  assert.equal(monitorPlan(et("12:00", "2026-12-05"))?.cadence, "off-hours-240m");
});

test("Eastern time is respected across daylight saving (EDT)", () => {
  assert.equal(monitorPlan(Date.parse("2026-07-14T09:10:00-04:00"))?.cadence, "business-10m");
});

test("every run fetches all of group 1; rotation covers groups 2-4 within an hour", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const batches = monitorPlan(et("10:00") + i * 10 * 60_000)!.batches.split(",");
    assert.equal(batches[0], "1");
    assert.equal(batches.length, 3);
    batches.slice(1).forEach((b: string) => seen.add(b));
  }
  assert.equal(seen.size, 12);
  const offHours = monitorPlan(et("20:00"))!.batches.split(",");
  assert.equal(offHours.length, 13, "a 4-hourly run fetches everything");
});

test("custom schedules are honoured and validated", () => {
  const custom = validateSchedule({ businessDays: [1, 2, 3, 4, 5, 6], businessStartHour: 7, businessEndHour: 20, businessIntervalMinutes: 5, offHoursIntervalMinutes: 60 });
  assert.equal(monitorPlan(et("07:05", "2026-12-05"), custom)?.cadence, "business-5m");
  assert.equal(monitorPlan(et("21:00"), custom)?.cadence, "off-hours-60m");
  assert.throws(() => validateSchedule({ ...custom, businessIntervalMinutes: 7 }), /interval/);
  assert.throws(() => validateSchedule({ ...custom, businessEndHour: 6 }), /after start/);
  assert.throws(() => validateSchedule({ ...custom, businessDays: [9] }), /weekday/);
  assert.match(describeSchedule(DEFAULT_SCHEDULE), /Mon–Fri 9:00–18:00 every 10 min; other times every 4 h/);
});

test("the cron Worker falls back to defaults when D1 is missing or broken", async () => {
  assert.deepEqual(await loadSchedule({}), DEFAULT_SCHEDULE);
  const broken = { ALERT_DB: { prepare() { throw new Error("D1 down"); } } };
  assert.deepEqual(await loadSchedule(broken), DEFAULT_SCHEDULE);
  const saved = { businessDays: [1, 2, 3], businessStartHour: 8, businessEndHour: 17, businessIntervalMinutes: 15, offHoursIntervalMinutes: 120 };
  const db = { ALERT_DB: { prepare: () => ({ bind: () => ({ first: async () => ({ value: JSON.stringify(saved) }) }) }) } };
  assert.equal((await loadSchedule(db)).businessIntervalMinutes, 15);
});
