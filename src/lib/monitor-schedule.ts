/**
 * Admin-configurable monitor schedule (how often OFAC/Treasury and the other
 * source groups are checked). Stored in D1 alert_state under SCHEDULE_KEY and
 * read by the cron Worker on every 5-minute tick — no redeploy needed.
 */
import { alertStateGet, alertStateSet } from "./alert-state.ts";
// @ts-ignore — plain JS module shared with the cron Worker
import { DEFAULT_SCHEDULE, SCHEDULE_KEY, validateSchedule, describeSchedule, BUSINESS_INTERVAL_CHOICES, OFF_HOURS_INTERVAL_CHOICES } from "../../cron-worker/src/schedule.js";

export interface MonitorSchedule {
  timeZone: string;
  businessDays: number[];
  businessStartHour: number;
  businessEndHour: number;
  businessIntervalMinutes: number;
  offHoursIntervalMinutes: number;
}

export { DEFAULT_SCHEDULE, describeSchedule, BUSINESS_INTERVAL_CHOICES, OFF_HOURS_INTERVAL_CHOICES };

export function validateMonitorSchedule(value: unknown): MonitorSchedule {
  return validateSchedule(value) as MonitorSchedule;
}

export async function loadMonitorSchedule(): Promise<MonitorSchedule> {
  try {
    const stored = await alertStateGet(SCHEDULE_KEY);
    return stored ? validateMonitorSchedule(JSON.parse(stored)) : DEFAULT_SCHEDULE as MonitorSchedule;
  } catch (error) {
    console.error("[monitor-schedule] Could not load schedule; using defaults", error);
    return DEFAULT_SCHEDULE as MonitorSchedule;
  }
}

export async function saveMonitorSchedule(value: unknown): Promise<MonitorSchedule> {
  const schedule = validateMonitorSchedule(value);
  const saved = await alertStateSet(SCHEDULE_KEY, JSON.stringify(schedule));
  if (saved === false) throw new Error("Could not save the schedule (storage unavailable)");
  return schedule;
}
