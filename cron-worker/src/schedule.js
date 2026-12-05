/**
 * Monitor schedule — shared by the cron Worker (decides when to dispatch a
 * monitor run) and the app (admin page validates/saves it to D1).
 *
 * Pure JS, no dependencies: imported by cron-worker/src/index.js and by
 * src/lib/monitor-schedule.ts.
 *
 * Every monitor run fetches ALL of group 1 (OFAC recent-action news + Treasury
 * press releases). Groups 2-4 (Federal Register/State, UK/EU/BIS/OCC/Fed/
 * FinCEN, regional + wire media) rotate through 12 quarter-batches; each run
 * takes enough of them that the full rotation completes about once an hour of
 * schedule time (2 per run at 10-minute spacing, all 12 on a 4-hour run).
 */

export const SCHEDULE_KEY = "admin:monitor-schedule";
export const TICK_MINUTES = 5; // cron fires every 5 minutes; intervals are multiples of this

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const DEFAULT_SCHEDULE = {
  timeZone: "America/New_York",
  businessDays: [1, 2, 3, 4, 5], // Mon-Fri (0 = Sunday)
  businessStartHour: 9,          // inclusive
  businessEndHour: 18,           // exclusive (18 = until 6:00 PM)
  businessIntervalMinutes: 10,
  offHoursIntervalMinutes: 240,
};

export const BUSINESS_INTERVAL_CHOICES = [5, 10, 15, 20, 30, 60];
export const OFF_HOURS_INTERVAL_CHOICES = [15, 30, 60, 120, 180, 240, 360, 480, 720];

const ROTATION = [
  "2:1", "3:1", "4:1", "2:2", "3:2", "4:2",
  "2:3", "3:3", "4:3", "2:4", "3:4", "4:4",
];

/** Validate untrusted input (admin form or stored JSON). Throws with a readable message. */
export function validateSchedule(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Schedule must be an object");
  const days = Array.isArray(value.businessDays) ? [...new Set(value.businessDays.map(Number))].sort() : null;
  if (!days || days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error("Business days must be weekday numbers 0-6");
  const start = Number(value.businessStartHour);
  const end = Number(value.businessEndHour);
  if (!Number.isInteger(start) || start < 0 || start > 23) throw new Error("Start hour must be 0-23");
  if (!Number.isInteger(end) || end < 1 || end > 24) throw new Error("End hour must be 1-24");
  if (end <= start) throw new Error("End hour must be after start hour");
  const business = Number(value.businessIntervalMinutes);
  const off = Number(value.offHoursIntervalMinutes);
  if (!BUSINESS_INTERVAL_CHOICES.includes(business)) throw new Error(`Business-hours interval must be one of ${BUSINESS_INTERVAL_CHOICES.join(", ")} minutes`);
  if (!OFF_HOURS_INTERVAL_CHOICES.includes(off)) throw new Error(`Off-hours interval must be one of ${OFF_HOURS_INTERVAL_CHOICES.join(", ")} minutes`);
  return {
    timeZone: DEFAULT_SCHEDULE.timeZone,
    businessDays: days,
    businessStartHour: start,
    businessEndHour: end,
    businessIntervalMinutes: business,
    offHoursIntervalMinutes: off,
  };
}

function localClock(scheduledTime, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(scheduledTime));
  const get = type => parts.find(p => p.type === type)?.value ?? "";
  return { day: DAY_NAMES.indexOf(get("weekday")), hour: Number(get("hour")), minute: Number(get("minute")) };
}

/**
 * Decide whether the 5-minute tick at `scheduledTime` should dispatch a
 * monitor run, and which source batches it should fetch. Returns null to skip.
 */
export function monitorPlan(scheduledTime, schedule = DEFAULT_SCHEDULE) {
  const s = schedule ?? DEFAULT_SCHEDULE;
  const { day, hour, minute } = localClock(scheduledTime, s.timeZone);
  const business = s.businessDays.includes(day) && hour >= s.businessStartHour && hour < s.businessEndHour;
  const interval = business ? s.businessIntervalMinutes : s.offHoursIntervalMinutes;
  const minuteOfDay = hour * 60 + minute;
  // Align to local midnight so "every 4 hours" means 00:00, 04:00, 08:00, ...
  if (minuteOfDay % interval !== 0) return null;

  const perRun = Math.min(ROTATION.length, Math.max(1, Math.ceil((ROTATION.length * interval) / 60)));
  const runIndex = Math.floor(new Date(scheduledTime).getTime() / (interval * 60_000));
  const rotating = Array.from({ length: perRun }, (_, i) => ROTATION[(runIndex * perRun + i) % ROTATION.length]);
  return {
    batches: ["1", ...new Set(rotating)].join(","),
    cadence: `${business ? "business" : "off-hours"}-${interval}m`,
  };
}

/** Human summary, e.g. "Mon–Fri 9:00–18:00 every 10 min; other times every 4 h (America/New_York)". */
export function describeSchedule(schedule = DEFAULT_SCHEDULE) {
  const s = schedule;
  const fmt = m => (m % 60 === 0 && m >= 60 ? `${m / 60} h` : `${m} min`);
  const days = s.businessDays.length === 5 && [1, 2, 3, 4, 5].every(d => s.businessDays.includes(d))
    ? "Mon–Fri"
    : s.businessDays.map(d => DAY_NAMES[d]).join(", ");
  return `${days} ${s.businessStartHour}:00–${s.businessEndHour}:00 every ${fmt(s.businessIntervalMinutes)}; other times every ${fmt(s.offHoursIntervalMinutes)} (${s.timeZone})`;
}

/**
 * The next `count` times (epoch ms) a monitor run will be dispatched after
 * `fromMs`, by walking the 5-minute cron ticks through monitorPlan(). Used by
 * the admin console's schedule preview; looks at most `maxDays` ahead.
 */
export function nextRuns(schedule = DEFAULT_SCHEDULE, fromMs = Date.now(), count = 6, maxDays = 8) {
  const step = TICK_MINUTES * 60_000;
  let t = Math.floor(fromMs / step) * step + step; // next tick strictly after now
  const end = fromMs + maxDays * 86_400_000;
  const out = [];
  while (t <= end && out.length < count) {
    const plan = monitorPlan(t, schedule);
    if (plan) out.push({ at: t, cadence: plan.cadence, batches: plan.batches });
    t += step;
  }
  return out;
}
