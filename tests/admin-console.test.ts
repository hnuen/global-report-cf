import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const SECTIONS = ["Overview", "Alerts", "Schedule", "Subscribers", "Members", "Forum", "Visitors", "Sources", "System"];

test("old admin pages redirect into the console", () => {
  for (const [page, hash] of [["alerts", "alerts"], ["analytics", "visitors"], ["subscribers", "subscribers"]]) {
    const src = read(`app/admin/${page}/page.tsx`);
    assert.match(src, new RegExp(`redirect\\("/admin#${hash}"\\)`), page);
  }
});

test("console renders every section and each exists", () => {
  const page = read("app/admin/page.tsx");
  const files = readdirSync(new URL("../app/admin/_sections/", import.meta.url));
  for (const name of SECTIONS) {
    assert.ok(files.includes(`${name}.tsx`), `${name}.tsx exists`);
    assert.match(page, new RegExp(`from "\\./_sections/${name}"`), `${name} imported`);
  }
});

test("browser code never imports server-only modules", () => {
  const serverOnly = /alert-state|alert-settings"|analytics"|storage-manager|orchestrator|subscribers"|@opennextjs\/cloudflare|\/kv(\.ts)?"/;
  for (const file of ["app/admin/page.tsx", "app/admin/_ui.tsx", ...SECTIONS.map(s => `app/admin/_sections/${s}.tsx`)]) {
    const imports = read(file).split("\n").filter(l => /^\s*import /.test(l)).join("\n");
    assert.doesNotMatch(imports, serverOnly, file);
    assert.match(read(file), /^"use client";/, `${file} is a client component`);
  }
});

test("every admin API the console calls is protected by ADMIN_SECRET", () => {
  const sources = ["app/admin/page.tsx", ...SECTIONS.map(s => `app/admin/_sections/${s}.tsx`)].map(read).join("\n");
  const adminCalls = [...sources.matchAll(/adminFetch(?:<[^>]*>)?\(\s*secret,\s*[`"](\/api\/[a-z/-]+)/g)].map(m => m[1]);
  assert.ok(adminCalls.length >= 6, `found ${adminCalls.length} admin calls`);
  for (const path of new Set(adminCalls)) {
    const route = read(`app${path}/route.ts`);
    assert.match(route, /ADMIN_SECRET/, `${path} checks ADMIN_SECRET`);
  }
});

test("the admin console is not counted as a reader", () => {
  const badge = read("app/components/PresenceBadge.tsx");
  assert.match(badge, /startsWith\("\/admin"\)/);
  assert.match(badge, /if \(isAdmin\) return;/);
});

test("the password is kept for this browser tab only", () => {
  const page = read("app/admin/page.tsx");
  assert.match(page, /sessionStorage/);
  assert.doesNotMatch(page, /localStorage/);
});

test("the public site no longer shows a 'reading now' count, but still sends the heartbeat", () => {
  const badge = read("app/components/PresenceBadge.tsx");
  assert.doesNotMatch(badge, /reading now`|reading now<|\{online\.toLocaleString\(\)\}/);
  assert.match(badge, /fetch\("\/api\/presence"/);
  assert.match(badge, /return null;\s*\}\s*$/);
});

test("every section has subsection tabs and the tab is part of the address", () => {
  for (const name of SECTIONS) {
    const src = read(`app/admin/_sections/${name}.tsx`);
    assert.match(src, /<Tabs label=/, `${name} has a tab bar`);
    assert.match(src, /<TabPanel tab=/, `${name} has a tab panel`);
    assert.match(src, /onChange=\{[^}]*setTab/, `${name} tabs update the address`);
  }
  const page = read("app/admin/page.tsx");
  assert.match(page, /h\.split\("\/"\)/, "parses #section/tab");
  assert.match(page, /replaceState\(null, "", `#\$\{section\}\/\$\{nextTab\}`\)/);
});
