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

// @ts-ignore — plain JS module
import { nextRuns } from "../cron-worker/src/schedule.js";

test("nextRuns previews upcoming checks with the same rules as the Worker", () => {
  // Friday 11:20 PM ET → off-hours until Monday 9 AM (default schedule).
  const fri = Date.parse("2026-12-04T23:20:00-05:00");
  const runs = nextRuns(DEFAULT_SCHEDULE, fri, 3);
  assert.deepEqual(runs.map((r: any) => new Date(r.at).toISOString()), [
    "2026-12-05T05:00:00.000Z", // Sat 12:00 AM ET
    "2026-12-05T09:00:00.000Z", // Sat 4:00 AM ET
    "2026-12-05T13:00:00.000Z", // Sat 8:00 AM ET
  ]);
  // Monday 9:03 AM → 9:10, 9:20 (every 10 min in business hours).
  const mon = Date.parse("2026-12-07T09:03:00-05:00");
  const busy = nextRuns(DEFAULT_SCHEDULE, mon, 2);
  assert.deepEqual(busy.map((r: any) => r.cadence), ["business-10m", "business-10m"]);
  assert.equal(new Date(busy[0].at).toISOString(), "2026-12-07T14:10:00.000Z");
});

test("nextRuns is strictly after 'now' and bounded", () => {
  const exactly = Date.parse("2026-12-07T10:00:00-05:00");
  assert.ok(nextRuns(DEFAULT_SCHEDULE, exactly, 1)[0].at > exactly);
  const never = { ...DEFAULT_SCHEDULE, businessDays: [], offHoursIntervalMinutes: 720 };
  assert.ok(nextRuns(never, exactly, 50, 1).length <= 2);
});
