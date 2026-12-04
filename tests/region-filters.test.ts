import assert from "node:assert/strict";
import test from "node:test";
import { matchesWorldRegion, worldRegionsFor, WORLD_REGION_TABS } from "../src/lib/region-filters.ts";

// Real Regions-section stories from sanctionnews.com on 2026-12-03 — all labelled "International".
const story = (headline: string, body = "") => ({ region: "International", headline, body: [body] });

test("country names place 'International' stories in the right region tab", () => {
  const cases: [string, string, string][] = [
    ["At Least 30 Civilians Killed in DR Congo Overnight", "", "Africa"],
    ["Ethiopia backs plans for Prime Minister Abiy to become president", "", "Africa"],
    ["Boy drowns and thousands displaced in Gaza as heavy rain causes more flooding", "", "Middle East"],
    ["Houthis say at least 33 killed in Saudi air strike", "", "Middle East"],
    ["Modi's bills to dramatically expand parliament cleared by lawmakers", "", "South Asia"],
    ["Nepal confirms thousands more deaths from August floods", "", "South Asia"],
    ["Why is ex-Philippines president Rodrigo Duterte on trial at the ICC?", "", "Southeast Asia"],
    ["Watch: Blood donors get a Halloween fright in Thailand", "", "Southeast Asia"],
    ["UK cannot 'cherry pick' EU single market deal, Barnier tells BBC", "", "United Kingdom"],
    ["Texas mayor instructs police to limit co-operation with ICE", "", "United States"],
    ["Krakow shooting suspect has died in hospital, police say", "", "Europe"],
    ["Joshua Wong, face of Hong Kong's pro-democracy protests, jailed for 10 years", "", "East Asia"],
    ["Paraguay's president impeached and under house arrest after bank collapse", "", "Latin America"],
  ];
  for (const [headline, body, tab] of cases) {
    assert.ok(matchesWorldRegion(story(headline, body), tab), `${tab}: ${headline}`);
  }
});

test("the first body paragraph counts when the headline has no place name", () => {
  const s = story("Tech companies issue urgent call for advanced security over AI threat",
    "Major tech firms are calling for encryption upgrades after a warning from US security agency the NSA.");
  assert.ok(matchesWorldRegion(s, "United States"));
});

test("acronyms match only in capitals and only as whole words", () => {
  assert.equal(matchesWorldRegion(story("Two dead after bus crashes in France, officials say"), "United States"), false);
  assert.equal(matchesWorldRegion(story("'They told us to leave our homes', say villagers"), "United States"), false);
  assert.equal(matchesWorldRegion(story("Skaters return as lake ice thickens"), "United States"), false);
  assert.ok(matchesWorldRegion(story("U.S. Bans Imports from Three Chinese Biotech Companies"), "United States"));
  assert.ok(matchesWorldRegion(story("U.S. Bans Imports from Three Chinese Biotech Companies"), "East Asia"));
});

test("'Democratic Republic of the Congo' is Africa, not United States", () => {
  const drc = { region: "Democratic Republic of the Congo", headline: "At Least 30 Civilians Killed in DR Congo Overnight",
    body: ["At least 30 civilians were killed overnight on Thursday in Beni Territory, North Kivu, Democratic Republic of the Congo."] };
  assert.deepEqual(worldRegionsFor(drc), ["Africa"]);
});

test("a story can belong to more than one region", () => {
  assert.deepEqual(
    worldRegionsFor(story("Nigerian lawmakers seek audit of Chinese businesses over threat to local jobs")).sort(),
    ["Africa", "East Asia"],
  );
});

test("Global = stories that match no named region", () => {
  assert.ok(matchesWorldRegion(story("Record-breaking El Niño pushes global temperatures to new heights"), "Global"));
  assert.equal(matchesWorldRegion(story("Nepal confirms thousands more deaths from August floods"), "Global"), false);
});

test("tab list includes the new East Asia and Latin America tabs and keeps All/Global", () => {
  assert.equal(WORLD_REGION_TABS[0], "All");
  assert.equal(WORLD_REGION_TABS[WORLD_REGION_TABS.length - 1], "Global");
  assert.ok(WORLD_REGION_TABS.includes("East Asia") && WORLD_REGION_TABS.includes("Latin America"));
});
