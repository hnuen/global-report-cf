import assert from "node:assert/strict";
import test from "node:test";

import { articleMatchesPrograms, compactPrograms, describePrograms, programsForText, ALL_PROGRAM_KEYS } from "../src/lib/alert-programs.ts";
import {
  ALL_SOURCE_UNITS, alertSourceForArticle, articlesForSubscriber, compactSourceSelection, describeSourceSelection,
  sourceGroupForArticle, sourceUnitsFor, validateSourceGroups,
} from "../src/lib/alert-sources.ts";
import { mergeRecipients } from "../src/lib/alert-categories.ts";
import { validateAlertSettings } from "../src/lib/alert-settings.ts";
import type { ScoredArticle } from "../src/lib/alert-scorer.ts";
import type { Article } from "../src/lib/types.ts";

function article(headline: string, sourceUrl: string, extra: Partial<Article> = {}): Article {
  return {
    id: 1, date: "2026-12-06", headline, body: [headline], source: "Test", sourceUrl,
    section: "sanctions", category: "OFAC", region: "Global", impact: "high", ...extra,
  };
}
const scored = (a: Article, score = 100): ScoredArticle => ({ article: a, score, reasons: [], shouldAlert: true });

// Titles copied from OFAC Recent Actions and OFSI (GOV.UK), May–Dec 2026.
const REAL_TITLES: [string, string[]][] = [
  ["Iran-related Designations", ["iran"]],
  ["Iran Designation Update", ["iran"]],
  ["Counter Narcotics and Counter Terrorism Designations", ["terrorism", "narcotics"]],
  ["Cyber-related and Transnational Criminal Organizations Designations; Cuba Designations; Publication of Cuba-related Determination", ["cuba", "narcotics", "cyber"]],
  ["Counter Narcotics Designations; Cyber-related Designations; Issuance of Illicit Drugs General License; Issuance of Amended Russia-related General License and Frequently Asked Questions", ["russia", "narcotics", "cyber"]],
  ["Hong Kong-related Designations Updates and Removals", ["china"]],
  ["Iran-related Designations; Belarus and North Korea Designations Removals; Issuance of Iran-related and Russia-related General Licenses", ["iran", "russia", "north-korea"]],
  ["Counter Narcotics, Counter Terrorism, Iran-related, and Non-Proliferation Designations", ["iran", "terrorism", "narcotics", "proliferation"]],
  ["Removal of Syria&#039;s designation as a State Sponsor of Terrorism and Associated Sanctions List Updates", ["syria", "terrorism"]],
  ["Issuance of Democratic Republic of the Congo-related General License", ["other-programs"]],
  ["International Criminal Court-related Designations; Venezuela-related Designation", ["venezuela", "other-programs"]],
  ["Protecting American Intellectual Property Act of 2022 (PAIPA) Designations; Issuance of Associated General Licenses", ["other-programs"]],
  ["Penalty issued for breach of Russia Sanctions", ["russia"]],
  ["Suspected Hizballah financier sanctioned under counter-terrorism regulations", ["terrorism"]],
  ["UK cracks down on ransomware actors", ["cyber"]],
  ["UK Statement on Further Economic Sanctions Targeted at the Central Bank of the Russian Federation", ["russia"]],
  // Notices that name no program.
  ["Settlement Agreement between the U.S. Department of the Treasury&#039;s Office of Foreign Assets Control and Bank of America, N.A.", []],
  ["Reminder to File the 2026 Annual Report of Blocked Property", []],
  ["Sanctions List Removals; Sanctions List Updates", []],
  ["New guidance to help charities comply with financial sanctions", []],
];

test("program classifier reads real OFAC and OFSI titles", () => {
  for (const [title, expected] of REAL_TITLES) {
    assert.deepEqual(programsForText(title), expected, title);
  }
});

test("acronyms match only in capitals and words only as whole words", () => {
  assert.deepEqual(programsForText("DPRK IT workers designated"), ["north-korea"]);
  assert.deepEqual(programsForText("Dprk-style headline in lower case tco"), []);
  assert.deepEqual(programsForText("Somalia-related designations"), ["other-programs"]);
  assert.deepEqual(programsForText("Iranian oil network"), ["iran"]);
  assert.deepEqual(programsForText("Ukrainian refugees in Poland"), ["russia"]);
});

test("program filter applies to sanctions and penalties only", () => {
  const iran = article("Iran-related Designations", "https://ofac.treasury.gov/recent-actions/20261202");
  const russia = article("Russia-related Designations Updates", "https://ofac.treasury.gov/recent-actions/20260720");
  const penalty = article("OFAC Penalizes Bank of America, N.A. $11,662,930 for Sanctions Violations", "https://ofac.treasury.gov/media/937231/download?inline", { section: "penalties" });
  const economics = article("Russia's central bank raises rates", "https://www.federalreserve.gov/newsevents/pressreleases/x.htm", { section: "economics" });

  assert.equal(articleMatchesPrograms(iran, ["iran"]), true);
  assert.equal(articleMatchesPrograms(russia, ["iran"]), false);
  assert.equal(articleMatchesPrograms(penalty, ["iran"]), false);
  assert.equal(articleMatchesPrograms(penalty, ["iran", "unspecified"]), true);
  assert.equal(articleMatchesPrograms(economics, ["iran"]), true);
  assert.equal(articleMatchesPrograms(russia, null), true);
  assert.equal(articleMatchesPrograms(russia, []), true);
});

test("a program selection is stored compactly", () => {
  assert.equal(compactPrograms(ALL_PROGRAM_KEYS), null);
  assert.equal(compactPrograms([]), null);
  assert.deepEqual(compactPrograms(["cuba", "iran", "bogus", "iran"]), ["iran", "cuba"]);
  assert.equal(describePrograms(null), "All programs");
  assert.equal(describePrograms(["iran", "cuba"]), "Iran, Cuba");
});

test("sources are classified by publisher, with Federal Register documents filed by agency", () => {
  const cases: [Partial<Article>, string, string][] = [
    [{ sourceUrl: "https://ofac.treasury.gov/recent-actions/20261202" }, "ofac", "treasury"],
    [{ sourceUrl: "https://home.treasury.gov/news/press-releases/sb0600" }, "ofac", "treasury"],
    [{ sourceUrl: "https://www.fincen.gov/news/news-releases/x" }, "fincen", "treasury"],
    [{ sourceUrl: "https://www.federalregister.gov/documents/2026/11/25/2026-23/additions-to-the-entity-list", source: "Federal Register — BIS" }, "commerce", "commerce"],
    [{ sourceUrl: "https://www.federalregister.gov/documents/2026/11/25/2026-24/x", source: "Federal Register — OFAC Actions" }, "ofac", "treasury"],
    [{ sourceUrl: "https://www.justice.gov/opa/pr/x" }, "other-us-government", "other-us-government"],
    [{ sourceUrl: "https://www.gov.uk/government/news/penalty-issued" }, "uk", "foreign-government"],
    [{ sourceUrl: "https://finance.ec.europa.eu/news/x_en" }, "eu", "foreign-government"],
    [{ sourceUrl: "https://press.un.org/en/2026/sc1.doc.htm" }, "un", "foreign-government"],
    [{ sourceUrl: "https://www.reuters.com/world/x", source: "Reuters / U.S. Treasury" }, "reuters", "media"],
    [{ sourceUrl: "https://news.google.com/rss/articles/abc", source: "AP News — Sanctions & Finance" }, "ap", "media"],
    [{ sourceUrl: "https://news.google.com/rss/articles/abc", source: "Google News — Iran Sanctions", headline: "US targets Iran oil network - Reuters" }, "reuters", "media"],
    [{ sourceUrl: "https://www.bbc.co.uk/news/articles/x" }, "bbc", "media"],
    [{ sourceUrl: "https://example-news.com/x" }, "other-media", "media"],
  ];
  for (const [fields, source, group] of cases) {
    const a = article(fields.headline ?? "Headline", fields.sourceUrl!, fields);
    assert.equal(alertSourceForArticle(a), source, fields.sourceUrl);
    assert.equal(sourceGroupForArticle(a), group, fields.sourceUrl);
  }
});

test("source selections mix whole groups and single sources, and old keys keep their meaning", () => {
  assert.deepEqual(compactSourceSelection(sourceUnitsFor(["ofac", "fincen", "bbc"], [])), ["treasury", "bbc"]);
  assert.deepEqual(sourceUnitsFor(["treasury"], []), ["ofac", "fincen"]);
  assert.deepEqual(validateSourceGroups(["international-government", "nope"]), ["international-government"]);
  const legacy = sourceUnitsFor(["international-government"], []);
  assert.ok(legacy.includes("uk") && legacy.includes("eu") && legacy.includes("other-us-government"));
  assert.equal(describeSourceSelection(null), "Government sources");
  assert.equal(describeSourceSelection(ALL_SOURCE_UNITS), "All sources");

  const reuters = scored(article("Treasury sanctions coverage", "https://www.reuters.com/world/x"));
  const bbc = scored(article("Russia sanctions coverage", "https://www.bbc.co.uk/news/x"));
  const picked = articlesForSubscriber([reuters, bbc], { sourceGroups: ["reuters"] });
  assert.deepEqual(picked.map(item => item.article.sourceUrl), ["https://www.reuters.com/world/x"]);
});

test("subscriber programs and sources combine", () => {
  const iranOfac = scored(article("Iran-related Designations", "https://ofac.treasury.gov/recent-actions/20261202"));
  const cubaOfac = scored(article("Cuba Designations", "https://ofac.treasury.gov/recent-actions/20261105"));
  const iranUk = scored(article("New sanctions on Iranian officials", "https://www.gov.uk/government/news/iran"));
  const picked = articlesForSubscriber([iranOfac, cubaOfac, iranUk], { sourceGroups: ["treasury"], programs: ["iran"] });
  assert.deepEqual(picked.map(item => item.article.sourceUrl), ["https://ofac.treasury.gov/recent-actions/20261202"]);
});

test("the owner's own program and source choices apply to env-var recipients", () => {
  const iran = scored(article("Iran-related Designations", "https://ofac.treasury.gov/recent-actions/20261202"));
  const russia = scored(article("Russia-related Designations Updates", "https://ofac.treasury.gov/recent-actions/20260720"));
  const reuters = scored(article("US targets Iran oil network", "https://www.reuters.com/world/x"));

  const [owner] = mergeRecipients(["owner-chat"], [], 65, { programs: ["iran"], sourceGroups: ["treasury"] });
  assert.deepEqual(articlesForSubscriber([iran, russia, reuters], owner).map(i => i.article.headline), ["Iran-related Designations"]);

  // No choices saved: the owner still gets everything, public news included.
  const [everything] = mergeRecipients(["owner-chat"], [], 65);
  assert.equal(articlesForSubscriber([iran, russia, reuters], everything).length, 3);

  // Owner chat that is also a subscriber with no program filter: the wider choice wins.
  const [merged] = mergeRecipients(["same"], [{ to: "same" }], 65, { programs: ["iran"] });
  assert.equal(merged.programs, null);
});

test("routing tests reach every subscriber of the category", () => {
  const testAlert: ScoredArticle = { ...scored(article("Test Alert — Sanctions", "https://sanctionnews.com", { section: "sanctions" })), test: true };
  const [subscriber] = mergeRecipients([], [{ to: "sub", sections: ["sanctions"], programs: ["cuba"], sourceGroups: ["dhs"] }], 65);
  assert.equal(articlesForSubscriber([testAlert], subscriber).length, 1);
  const [other] = mergeRecipients([], [{ to: "sub2", sections: ["bis"] }], 65);
  assert.equal(articlesForSubscriber([testAlert], other).length, 0);
});

test("owner settings refuse an empty choice and store 'everything' as null", () => {
  const base = { threshold: 65, maxAgeHours: null, maxAlertsPerRun: 5 };
  assert.throws(() => validateAlertSettings({ ...base, ownerPrograms: [] }), /at least one sanctions program/);
  assert.throws(() => validateAlertSettings({ ...base, ownerSources: [] }), /at least one source/);
  assert.equal(validateAlertSettings({ ...base, ownerPrograms: ALL_PROGRAM_KEYS }).ownerPrograms, null);
  assert.equal(validateAlertSettings({ ...base, ownerSources: ALL_SOURCE_UNITS }).ownerSources, null);
  assert.deepEqual(validateAlertSettings({ ...base, ownerSources: ["ofac", "fincen", "uk"] }).ownerSources, ["treasury", "uk"]);
  assert.deepEqual(validateAlertSettings({ ...base, ownerPrograms: ["russia", "iran"] }).ownerPrograms, ["iran", "russia"]);
});
