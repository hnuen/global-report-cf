import assert from "node:assert/strict";
import test from "node:test";
import { scoreArticle } from "../src/lib/alert-scorer.ts";
import { validateAlertSettings, DEFAULT_ALERT_SETTINGS } from "../src/lib/alert-settings.ts";
import type { Article } from "../src/lib/types.ts";

const now = new Date().toISOString();
const media = (headline: string, extra: Partial<Article> = {}): Article => ({
  id: 1, date: now, section: "sanctions", category: "News", region: "Middle East", impact: "medium",
  // Body modelled on the real Al Jazeera story (scored 43 in the Nov 23 snapshot).
  headline, body: [`${headline}. The Treasury sanctions action targets networks that move Iranian oil revenue, officials said on Monday.`],
  source: "Al Jazeera", sourceUrl: "https://www.aljazeera.com/news/2026/11/23/us-escalates-sanctions-on-iran-shadow-banking",
  ...extra,
});
// Same settings /api/monitor uses: score with threshold 0, deliver at 65.
const monitor = { threshold: 0, deliveryThreshold: 65, maxAgeHours: 48, mediaAlerts: true, mediaMinScore: 40 };

test("a sanctions-relevant public news story is lifted to the delivery threshold", () => {
  const s = scoreArticle(media("US escalates sanctions on Iran, targets 'shadow banking' networks"), monitor);
  assert.equal(s.shouldAlert, true, s.reasons.join("; "));
  assert.equal(s.score, 65);
  assert.ok(s.reasons.some(r => r.includes("lifted to 65")));
});

test("low-scoring public news without a sanctions headline is not lifted (keyword noise)", () => {
  const s = scoreArticle(media("Russian tourist killed in South Africa hippo attack", {
    body: ["A Russian tourist was killed in a hippo attack in South Africa, officials said."],
    sourceUrl: "https://www.bbc.co.uk/news/articles/hippo-attack",
  }), monitor);
  assert.ok(s.score < 65, `score ${s.score}`);
  assert.ok(s.reasons.some(r => r.includes("not lifted")));
});

test("a major world story that already clears the bar still alerts without a sanctions headline", () => {
  const s = scoreArticle(media("Putin's Crimean Bridge partly collapses after attack", {
    impact: "high",
    body: ["Putin's Crimean Bridge partly collapsed after an attack and explosion, officials said; the conflict escalated with a missile strike and military response."],
    sourceUrl: "https://www.bbc.co.uk/news/articles/crimean-bridge",
  }), monitor);
  assert.ok(s.score >= 65, `score ${s.score}: ${s.reasons.join("; ")}`);
  assert.equal(s.shouldAlert, true, s.reasons.join("; "));
});

test("the admin switch turns public news alerts off", () => {
  const s = scoreArticle(media("US escalates sanctions on Iran, targets 'shadow banking' networks"), { ...monitor, mediaAlerts: false });
  assert.equal(s.shouldAlert, false);
});

test("a media story below the media minimum is not lifted", () => {
  const s = scoreArticle(media("US escalates sanctions on Iran, targets 'shadow banking' networks"), { ...monitor, mediaMinScore: 90 });
  assert.ok(s.score < 65);
});

test("AI-rewritten media still never alerts", () => {
  const s = scoreArticle({ ...media("US escalates sanctions on Iran, targets 'shadow banking' networks"), aiGenerated: true } as Article, monitor);
  assert.equal(s.shouldAlert, false);
});

test("government sources are unaffected by the media rules", () => {
  const s = scoreArticle(media("Treasury Sanctions Iranian Shadow Banking Network", {
    source: "U.S. Treasury", sourceUrl: "https://home.treasury.gov/news/press-releases/sb0123",
  }), { ...monitor, mediaAlerts: false });
  assert.equal(s.shouldAlert, true, s.reasons.join("; "));
  assert.equal(s.score, 100);
});

test("alert settings saved before the media fields existed keep working", () => {
  const legacy = validateAlertSettings({ threshold: 70, maxAgeHours: null, maxAlertsPerRun: 3 });
  assert.equal(legacy.mediaAlerts, DEFAULT_ALERT_SETTINGS.mediaAlerts);
  assert.equal(legacy.mediaMinScore, 40);
  assert.throws(() => validateAlertSettings({ ...legacy, mediaMinScore: 101 }), /Public news/);
});

import { mergeRecipients } from "../src/lib/alert-categories.ts";
import { articlesForSubscriber } from "../src/lib/alert-sources.ts";

test("the site owner's own Telegram/ntfy recipient receives public news alerts", () => {
  const mediaAlert = scoreArticle(media("US escalates sanctions on Iran, targets 'shadow banking' networks"), monitor);
  const [owner] = mergeRecipients(["owner-chat"], [], 65);
  assert.equal(articlesForSubscriber([mediaAlert], owner).length, 1);
});

test("subscribers without a source selection still get government sources only (media opt-in)", () => {
  const mediaAlert = scoreArticle(media("US escalates sanctions on Iran, targets 'shadow banking' networks"), monitor);
  const [, subscriber] = mergeRecipients(["owner-chat"], [{ to: "sub-chat" }], 65);
  assert.equal(articlesForSubscriber([mediaAlert], subscriber).length, 0);
  const [optedIn] = mergeRecipients([], [{ to: "sub2", sourceGroups: ["media"] }], 65);
  assert.equal(articlesForSubscriber([mediaAlert], optedIn).length, 1);
});

test("owner who is also a default subscriber keeps media after the merge", () => {
  const mediaAlert = scoreArticle(media("US escalates sanctions on Iran, targets 'shadow banking' networks"), monitor);
  const [merged] = mergeRecipients(["same-chat"], [{ to: "same-chat" }], 65);
  assert.equal(articlesForSubscriber([mediaAlert], merged).length, 1);
});
