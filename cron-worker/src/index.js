/**
 * Dispatch GitHub refresh and monitor workflows from Cloudflare Cron Triggers.
 * The monitor cadence is set on the admin page (/admin/alerts) and evaluated
 * in America/New_York, so daylight-saving changes do not move the windows.
 */
import { DEFAULT_SCHEDULE, SCHEDULE_KEY, monitorPlan, validateSchedule } from "./schedule.js";

export { monitorPlan };
const GITHUB_OWNER = "hnuen";
const GITHUB_REPO = "global-report-cf";
const GITHUB_REF = "main";
const MONITOR_CRON = "*/5 * * * *";
const DEFAULT_WORKFLOW_FILE = "refresh.yml";

/**
 * Load the admin-configured schedule from the shared D1 database (binding
 * ALERT_DB, table alert_state). Any problem falls back to DEFAULT_SCHEDULE so
 * a storage hiccup never stops monitoring.
 */
export async function loadSchedule(env) {
  try {
    const row = await env.ALERT_DB?.prepare(
      "SELECT value FROM alert_state WHERE key = ?1 AND (expires_at IS NULL OR expires_at > ?2)",
    ).bind(SCHEDULE_KEY, Math.floor(Date.now() / 1000)).first();
    return row?.value ? validateSchedule(JSON.parse(row.value)) : DEFAULT_SCHEDULE;
  } catch (error) {
    console.warn(`[cron-trigger] schedule load failed, using defaults: ${String(error).slice(0, 120)}`);
    return DEFAULT_SCHEDULE;
  }
}

async function triggerWorkflow(env, workflowFile, inputs) {
  if (!env.GITHUB_PAT) throw new Error("Missing GITHUB_PAT secret");
  const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${workflowFile}/dispatches`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_PAT}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "global-report-cron-trigger",
    },
    body: JSON.stringify({ ref: GITHUB_REF, inputs }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`workflow_dispatch failed for ${workflowFile}: ${res.status} ${text}`);
  return res.status;
}

export default {
  async scheduled(event, env) {
    const isMonitor = event.cron === MONITOR_CRON;
    const plan = isMonitor ? monitorPlan(event.scheduledTime, await loadSchedule(env)) : null;
    if (isMonitor && !plan) {
      console.log(`[cron-trigger] skipped monitor tick at ${new Date(event.scheduledTime).toISOString()}`);
      return;
    }

    const workflowFile = isMonitor ? "monitor.yml" : DEFAULT_WORKFLOW_FILE;
    const inputs = isMonitor ? { batches: plan.batches } : { job: "refresh" };
    const status = await triggerWorkflow(env, workflowFile, inputs);
    console.log(`[cron-trigger] dispatched ${workflowFile} HTTP ${status}; ${isMonitor ? `${plan.cadence} batches=${plan.batches}` : "scheduled refresh"}`);
  },
};
