import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  addDays, busiestHour, countriesFromCities, datesUpTo, hourKey, hourLabel, hoursFromRows, isDate, reportTimeZone, zonedDate, zonedParts,
} from "../src/lib/analytics-days.ts";

const at = (iso: string) => Date.parse(iso);

test("days and hours follow New York time, including the daylight-saving switches", () => {
  assert.deepEqual(zonedParts(at("2026-12-08T03:30:00Z")), { date: "2026-12-07", hour: 22 }, "10:30 pm the evening before in winter (UTC-5)");
  assert.deepEqual(zonedParts(at("2026-07-04T03:59:00Z")), { date: "2026-07-03", hour: 23 }, "summer is UTC-4");
  assert.deepEqual(zonedParts(at("2026-07-04T04:00:00Z")), { date: "2026-07-04", hour: 0 });
  // Spring forward on 8 March 2026: 1:59 am EST is followed by 3:00 am EDT.
  assert.deepEqual(zonedParts(at("2026-03-08T06:59:00Z")), { date: "2026-03-08", hour: 1 });
  assert.deepEqual(zonedParts(at("2026-03-08T07:00:00Z")), { date: "2026-03-08", hour: 3 });
  // Fall back on 1 November 2026: 1:30 am happens twice and lands in the same hour.
  assert.deepEqual(zonedParts(at("2026-11-01T05:30:00Z")), { date: "2026-11-01", hour: 1 });
  assert.deepEqual(zonedParts(at("2026-11-01T06:30:00Z")), { date: "2026-11-01", hour: 1 });
  assert.equal(zonedDate(at("2026-12-08T03:30:00Z"), "UTC"), "2026-12-08");
});

test("an unknown time zone falls back to New York", () => {
  assert.equal(reportTimeZone("Europe/London"), "Europe/London");
  assert.equal(reportTimeZone("Mars/Olympus_Mons"), "America/New_York");
  assert.equal(reportTimeZone(""), "America/New_York");
  assert.equal(reportTimeZone(undefined), "America/New_York");
});

test("calendar arithmetic crosses months, years and leap days", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addDays("2026-11-01", 1), "2026-11-02", "a 25-hour day is still one day");
  assert.deepEqual(datesUpTo("2026-12-02", 4), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  assert.equal(datesUpTo("2026-12-07", 90).length, 90);
});

test("only real dates pass", () => {
  for (const ok of ["2026-12-07", "2028-02-29"]) assert.equal(isDate(ok), true, ok);
  for (const bad of ["2026-02-30", "2026-13-01", "2026-1-07", "07/12/2026", "", null, 20261207, "2026-12-07; DROP TABLE x"]) assert.equal(isDate(bad), false, String(bad));
});

test("hour rows become 24 buckets; busiest hour and labels", () => {
  assert.equal(hourKey("2026-12-07", 9), "h:2026-12-07T09");
  const hours = hoursFromRows("2026-12-07", [
    { day: "h:2026-12-07T09", visits: 4 }, { day: "h:2026-12-07T14", visits: 7 }, { day: "h:2026-12-06T14", visits: 99 }, { day: "h:2026-12-07Tx", visits: 5 },
  ]);
  assert.equal(hours.length, 24);
  assert.equal(hours[9], 4);
  assert.equal(hours[14], 7);
  assert.equal(hours.reduce((a, b) => a + b, 0), 11, "other days and junk keys are ignored");
  assert.deepEqual(busiestHour(hours), { hour: 14, visits: 7 });
  assert.equal(busiestHour(new Array(24).fill(0)), null);
  assert.equal(busiestHour(null), null);
  assert.deepEqual([0, 1, 11, 12, 13, 23].map(hourLabel), ["12 am", "1 am", "11 am", "12 pm", "1 pm", "11 pm"]);
});

test("countries can be rebuilt from a day's city tallies", () => {
  assert.deepEqual(countriesFromCities([
    { code: "US", visits: 3 }, { code: "GB", visits: 2 }, { code: "US", visits: 4 }, { code: "", visits: 9 },
  ]), [{ code: "US", visits: 7 }, { code: "GB", visits: 2 }]);
});

test("the admin analytics API checks the day it is asked for", () => {
  const route = readFileSync(new URL("../app/api/admin/analytics/route.ts", import.meta.url), "utf8");
  assert.match(route, /isAuthorised\(req\)/);
  assert.match(route, /isDate\(day\)/);
});
