/**
 * Dispatch GitHub refresh and monitor workflows from Cloudflare Cron Triggers.
 * Monitor cadence is evaluated in America/New_York so daylight-saving changes
 * do not move the 9-11 AM and 3-5 PM priority windows.
 */
const GITHUB_OWNER = "hnuen";
const GITHUB_REPO = "global-report-cf";
const GITHUB_REF = "main";
const MONITOR_CRON = "*/5 * * * *";
const DEFAULT_WORKFLOW_FILE = "refresh.yml";

// Every monitor run fetches ALL of group 1 (OFAC recent-action news +
// Treasury's newest press releases: 6 sources) in one batch — the
// time-critical sanctions signal. Workers Paid lifts the old 50-subrequest
// ceiling that forced group 1 into quarter-batches. The remaining groups
// (2 = Federal Register/State/OFAC news, 3 = UK/EU/BIS/OCC/Fed/FinCEN,
// 4 = regional + wire media) rotate two quarter-batches per run.
const ROTATION = [
  "2:1,3:1", "2:2,3:2", "2:3,3:3", "2:4,3:4",
  "4:1,4:2", "4:3,4:4",
];

function easternClock(scheduledTime) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(scheduledTime));
  const value = type => parts.find(part => part.type === type)?.value ?? "";
  return { weekday: value("weekday"), hour: Number(value("hour")), minute: Number(value("minute")) };
}

/**
 * Cadence (America/New_York):
 *   weekday 9-11 AM and 3-5 PM  -> every 5 minutes  ("priority-5m")
 *   weekday 7 AM - 8 PM         -> every 10 minutes ("daytime-10m")
 *   nights and weekends         -> every 30 minutes ("offpeak-30m")
 * A full rotation of groups 2-4 therefore completes every 30 min at peak,
 * every hour in the daytime, and every 3 hours off-peak.
 */
export function monitorPlan(scheduledTime) {
  const { weekday, hour, minute } = easternClock(scheduledTime);
  const weekend = weekday === "Sat" || weekday === "Sun";
  const peak = !weekend && ((hour >= 9 && hour < 11) || (hour >= 15 && hour < 17));
  const daytime = !weekend && hour >= 7 && hour < 20;
  const interval = peak ? 5 : daytime ? 10 : 30;
  if (minute % interval !== 0) return null;

  const slot = Math.floor(new Date(scheduledTime).getTime() / (interval * 60_000)) % ROTATION.length;
  return {
    batches: `1,${ROTATION[slot]}`,
    cadence: peak ? "priority-5m" : daytime ? "daytime-10m" : "offpeak-30m",
  };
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
    const plan = isMonitor ? monitorPlan(event.scheduledTime) : null;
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
