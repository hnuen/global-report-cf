import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";

import { linksIn, mentionsIn, parseInline, parseMarkup, plainText } from "../src/lib/forum-markup.ts";
import {
  badgesFor, blockedDomainIn, canEditOwnPost, cappedAward, cleanText, DEFAULT_FORUM_SETTINGS, DEFAULT_TRUST, findListedWord,
  linkCount, newConversationLimit, periodStart, reactionEarnsPoints, reportWeight, standingOf, trustLevel, validateForumSettings,
  validateHandle,
} from "../src/lib/forum-rules.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const DAY = 86400;
const NOW = 1_800_000_000;

// ── Formatting ───────────────────────────────────────────────────────────────

test("markup never turns typed HTML into HTML", () => {
  const blocks = parseMarkup('<script>alert("x")</script> <img src=x onerror=alert(1)>');
  assert.deepEqual(blocks, [{ t: "p", c: [{ t: "text", v: '<script>alert("x")</script> <img src=x onerror=alert(1)>' }] }]);
});

test("only http and https links become links", () => {
  assert.deepEqual(linksIn("[click](javascript:alert(1)) [ok](https://ofac.treasury.gov/recent-actions)"), ["https://ofac.treasury.gov/recent-actions"]);
  assert.deepEqual(linksIn("data:text/html,<b>hi</b> and ftp://x.org"), []);
  assert.equal(linkCount("see https://home.treasury.gov/news and http://www.state.gov."), 2);
});

test("bare links drop sentence punctuation but keep balanced brackets", () => {
  assert.deepEqual(linksIn("Source: https://ofac.treasury.gov/faqs/1189."), ["https://ofac.treasury.gov/faqs/1189"]);
  assert.deepEqual(linksIn("(see https://en.wikipedia.org/wiki/OFAC_(agency))"), ["https://en.wikipedia.org/wiki/OFAC_(agency)"]);
  assert.deepEqual(linksIn("(https://www.gov.uk/ofsi)"), ["https://www.gov.uk/ofsi"]);
});

test("bold, italic, code, quotes and lists parse", () => {
  assert.deepEqual(parseInline("**GL 8L** and *Iran*"), [
    { t: "b", c: [{ t: "text", v: "GL 8L" }] }, { t: "text", v: " and " }, { t: "i", c: [{ t: "text", v: "Iran" }] },
  ]);
  assert.deepEqual(parseInline("2 * 3 * 4 and snake_case_name"), [{ t: "text", v: "2 * 3 * 4 and snake_case_name" }]);
  assert.deepEqual(parseInline("run `31 CFR 560.204` now"), [{ t: "text", v: "run " }, { t: "code", v: "31 CFR 560.204" }, { t: "text", v: " now" }]);
  const blocks = parseMarkup("> @ana wrote:\n> GL 13 expired\n\n- one\n- two\n\n1. first\n2. second\n\n```\nraw *text*\n```");
  assert.deepEqual(blocks.map(b => b.t), ["quote", "ul", "ol", "pre"]);
  assert.deepEqual(blocks[3], { t: "pre", v: "raw *text*" });
});

test("mentions skip email addresses and quoted text", () => {
  assert.deepEqual(mentionsIn("Thanks @Ana_K and @bob. Mail ops@bank.com.\n> @carol said so"), ["ana_k", "bob"]);
  assert.deepEqual(mentionsIn("@x @ab"), [], "too short to be forum names");
});

test("plain text previews flatten markup and leave out quotes", () => {
  assert.equal(plainText("> quoted\n\n**Bold** point with [a link](https://x.gov/a) and @ana"), "Bold point with a link and @ana");
  assert.equal(plainText("a".repeat(300), 20).length, 20);
});

test("cleanText strips control and direction characters and extra blank lines", () => {
  assert.equal(cleanText("  hi\u0000 there‮\r\n\r\n\r\n\r\nnext\t "), "hi there\n\nnext");
  assert.equal(cleanText(42), "");
});

// ── Names, filters, settings ─────────────────────────────────────────────────

test("forum names: 3 to 24 safe characters, reserved names refused", () => {
  assert.deepEqual(validateHandle("@Ana_K"), { ok: true, handle: "Ana_K", error: "" });
  assert.equal(validateHandle("ab").ok, false);
  assert.equal(validateHandle("-dash").ok, false);
  assert.equal(validateHandle("ends.").ok, false);
  assert.equal(validateHandle("has space").ok, false);
  assert.equal(validateHandle("Admin").ok, false);
  assert.equal(validateHandle("sanction_news").ok, false);
  assert.equal(validateHandle("x".repeat(25)).ok, false);
});

test("word filters match whole words only, in any script", () => {
  assert.equal(findListedWord("A classic case", ["ass"]), null);
  assert.equal(findListedWord("Buy CHEAP pills now", ["cheap pills"]), "cheap pills");
  assert.equal(findListedWord("Это спам!", ["спам"]), "спам");
});

test("blocked sites include their subdomains", () => {
  assert.equal(blockedDomainIn("see https://promo.spam.example/x", ["spam.example"]), "spam.example");
  assert.equal(blockedDomainIn("see https://notspam.example/x", ["spam.example"]), null);
});

test("settings default to off and keep defaults for missing fields", () => {
  assert.equal(DEFAULT_FORUM_SETTINGS.mode, "off");
  const s = validateForumSettings({ mode: "open", blockedDomains: "https://www.Spam.example/path, bad.test" });
  assert.equal(s.mode, "open");
  assert.equal(s.messages, true);
  assert.deepEqual(s.blockedDomains, ["spam.example", "bad.test"]);
  assert.deepEqual(s.trust, DEFAULT_TRUST);
  assert.throws(() => validateForumSettings({ mode: "public" }), /Forum mode/);
  assert.throws(() => validateForumSettings({ autoHideWeight: 0 }), /Report weight/);
  assert.throws(() => validateForumSettings({ blockedDomains: ["not a site"] }), /web address/);
});

// ── Trust, standing, points, badges ──────────────────────────────────────────

const facts = (over: Partial<Parameters<typeof trustLevel>[0]> = {}) => ({
  joinedAt: NOW - 100 * DAY, postCount: 10, points: 400, lastRemovalAt: null, lastWarningAt: null, leaderConfirmed: false, override: null, ...over,
});

test("trust levels follow the roadmap thresholds", () => {
  assert.equal(trustLevel(facts({ joinedAt: NOW - 2 * DAY }), DEFAULT_TRUST, NOW), 0, "under 3 days");
  assert.equal(trustLevel(facts({ postCount: 2 }), DEFAULT_TRUST, NOW), 0, "under 3 posts");
  assert.equal(trustLevel(facts({ lastRemovalAt: NOW - 5 * DAY }), DEFAULT_TRUST, NOW), 0, "recent removal");
  assert.equal(trustLevel(facts({ joinedAt: NOW - 10 * DAY }), DEFAULT_TRUST, NOW), 1);
  assert.equal(trustLevel(facts({ points: 49 }), DEFAULT_TRUST, NOW), 1, "under 50 points");
  assert.equal(trustLevel(facts({ lastWarningAt: NOW - DAY }), DEFAULT_TRUST, NOW), 1, "warned this month");
  assert.equal(trustLevel(facts(), DEFAULT_TRUST, NOW), 2, "Leader needs an admin's confirmation");
  assert.equal(trustLevel(facts({ leaderConfirmed: true }), DEFAULT_TRUST, NOW), 3);
  assert.equal(trustLevel(facts({ override: 1, leaderConfirmed: true }), DEFAULT_TRUST, NOW), 1, "an admin's setting wins");
  assert.equal(trustLevel(facts({ joinedAt: null }), DEFAULT_TRUST, NOW), 0);
});

test("standing: banned, then suspended, then muted, then waiting", () => {
  assert.equal(standingOf({ status: "banned", mutedUntil: NOW + 1, suspendedUntil: NOW + 1 }, NOW), "banned");
  assert.equal(standingOf({ status: "pending", mutedUntil: NOW + 1, suspendedUntil: NOW + 1 }, NOW), "suspended");
  assert.equal(standingOf({ status: "active", mutedUntil: NOW + 1, suspendedUntil: NOW - 1 }, NOW), "muted");
  assert.equal(standingOf({ status: "pending", mutedUntil: null, suspendedUntil: null }, NOW), "pending");
  assert.equal(standingOf({ status: "active", mutedUntil: NOW - 1, suspendedUntil: null }, NOW), "active");
});

test("reactions earn points only from established members, within the daily cap", () => {
  assert.equal(reactionEarnsPoints({ trust: 0, joinedAt: NOW - 30 * DAY, staff: false }, NOW), false);
  assert.equal(reactionEarnsPoints({ trust: 1, joinedAt: NOW - 2 * DAY, staff: false }, NOW), false);
  assert.equal(reactionEarnsPoints({ trust: 1, joinedAt: NOW - 3 * DAY, staff: false }, NOW), true);
  assert.equal(reactionEarnsPoints({ trust: 0, joinedAt: NOW, staff: true }, NOW), true);
  assert.equal(cappedAward(2, 19, 20), 1);
  assert.equal(cappedAward(2, 20, 20), 0);
  assert.equal(cappedAward(1, 0, 5), 1);
});

test("leaderboard periods start on Monday and on the 1st (UTC)", () => {
  const thursday = Date.UTC(2026, 11, 10, 15, 30) / 1000;
  assert.equal(periodStart("week", thursday), Date.UTC(2026, 11, 7) / 1000);
  assert.equal(periodStart("month", thursday), Date.UTC(2026, 11, 1) / 1000);
  assert.equal(periodStart("week", Date.UTC(2026, 11, 13, 23) / 1000), Date.UTC(2026, 11, 7) / 1000, "Sunday belongs to the week that began Monday");
  assert.equal(periodStart("all", thursday), 0);
});

test("editing, report weight and conversation limits by trust level", () => {
  assert.equal(canEditOwnPost({ trust: 1, staff: false, createdAt: NOW - 2 * DAY }, NOW), false);
  assert.equal(canEditOwnPost({ trust: 1, staff: false, createdAt: NOW - 3600 }, NOW), true);
  assert.equal(canEditOwnPost({ trust: 2, staff: false, createdAt: NOW - 90 * DAY }, NOW), true);
  assert.deepEqual([0, 1, 2, 3].map(t => reportWeight(t as 0 | 1 | 2 | 3, false)), [1, 1, 2, 3]);
  assert.equal(reportWeight(0, true), 3);
  assert.equal(newConversationLimit(0, false), 5);
  assert.equal(newConversationLimit(1, false), 20);
});

test("badges come from activity, roles and admin grants", () => {
  const keys = (over: Partial<Parameters<typeof badgesFor>[0]>) => badgesFor({
    postCount: 0, answers: 0, reactionsReceived: 0, founding: false, verifiedTitle: null, role: "member", trust: 0, specialistIn: [], ...over,
  }).map(b => b.key);
  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ postCount: 1, answers: 1, reactionsReceived: 55 }), ["helpful-50", "first-answer", "first-post"]);
  assert.deepEqual(keys({ role: "moderator", verifiedTitle: "Sanctions lead, Example Bank", founding: true, trust: 3, specialistIn: ["Iran"] }),
    ["moderator", "verified", "founding", "leader", "specialist:Iran"]);
});

// ── Wiring ───────────────────────────────────────────────────────────────────

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    const path = `${dir}/${name}`;
    if (statSync(new URL(`../${path}`, import.meta.url)).isDirectory()) out.push(...routeFiles(path));
    else if (name === "route.ts") out.push(path);
  }
  return out;
}

test("every forum write refuses other sites; staff routes check the admin password or a staff role", () => {
  const files = routeFiles("app/api/forum");
  assert.ok(files.length >= 13, `found ${files.length} forum routes`);
  for (const file of files) {
    const src = read(file);
    for (const method of ["POST", "PATCH", "DELETE", "PUT"]) {
      const at = src.indexOf(`function ${method}(`);
      if (at < 0) continue;
      const body = src.slice(at, src.indexOf("\n}\n", at));
      assert.match(body, /write: true/, `${file} ${method} uses the same-site check`);
    }
  }
  const mod = read("app/api/forum/mod/route.ts");
  assert.match(mod, /handleStaff\(request, process\.env\.ADMIN_SECRET/);
  assert.match(read("src/lib/forum-http.ts"), /if \(!viewer\.staff \|\| !viewer\.joined\) throw new ForumError\("Only moderators can do that\.", 403\)/);
  const admin = read("app/api/admin/forum/route.ts");
  for (const method of ["GET", "PUT", "POST"]) assert.match(admin, new RegExp(`function ${method}\\(req: NextRequest\\) \\{\\n  if \\(!isAuthorised\\(req\\)\\)`), `admin ${method} checks ADMIN_SECRET`);
});

test("the migration keeps posts when an account is deleted and removes private data", () => {
  const sql = read("migrations/0004_forum.sql");
  assert.match(sql, /forum_post \([\s\S]*?author_id\s+TEXT REFERENCES member \(id\) ON DELETE SET NULL/);
  assert.match(sql, /forum_message \([\s\S]*?sender_id\s+TEXT NOT NULL REFERENCES member \(id\) ON DELETE CASCADE/);
  assert.match(sql, /forum_conversation \([\s\S]*?a_id\s+TEXT NOT NULL REFERENCES member \(id\) ON DELETE CASCADE/);
  assert.match(sql, /forum_member \([\s\S]*?member_id\s+TEXT PRIMARY KEY REFERENCES member \(id\) ON DELETE CASCADE/);
  assert.equal((sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length, 16);
  assert.doesNotMatch(sql, /DROP TABLE|DELETE FROM/);
});

test("forum pages are browser components that render posts without raw HTML", () => {
  const root = new URL("../app/forum/", import.meta.url);
  if (!existsSync(root)) return;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
      const path = `${dir}/${name}`;
      if (statSync(new URL(`../${path}`, import.meta.url)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk("app/forum");
  const serverOnly = /forum-(store|content|points|messages|moderation|http)|members"|alert-state|@opennextjs\/cloudflare/;
  for (const file of files) {
    const src = read(file);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, `${file} renders no raw HTML`);
    const imports = src.split("\n").filter(l => /^\s*import /.test(l)).join("\n");
    assert.doesNotMatch(imports, serverOnly, `${file} imports no server-only code`);
  }
});
