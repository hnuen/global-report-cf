import assert from "node:assert/strict";
import test from "node:test";
import { buildKnownSet, isNewRelease, parseEnforcementActionsPage } from "../src/lib/fincen-fetcher.ts";
import { FINCEN_PENALTIES } from "../src/lib/fincen-penalties.ts";

// Verbatim row shape from https://www.fincen.gov/news/enforcement-actions (2026-11-30):
// Drupal emits UNQUOTED href/headers attributes.
const LIVE_ROWS = `<table><tbody>
<tr><td headers=view-title-table-column class="views-field views-field-title"><a href=/system/files/2026-10/BoA-Consent-Order-Execution-Final.pdf target=_blank>In the Matter of Bank of America, N.A.</a></td><td headers=view-field-date-release-table-column class="views-field views-field-field-date-release is-active"><time datetime=2026-10-13T12:00:00Z>10/13/2026</time></td><td headers=view-field-matter-no-table-column class="views-field views-field-field-matter-no">2026-03</td><td headers=view-field-tags-financial-institution-table-column class="views-field views-field-field-tags-financial-institution">Depository Institutions</td></tr>
<tr><td headers=view-title-table-column class="views-field views-field-title"><a href=/system/files/2026-07/UBS-Consent-Order.pdf target=_blank>In the Matter of UBS Financial Services Inc.</a></td><td headers=view-field-date-release-table-column class="views-field views-field-field-date-release is-active"><time datetime=2026-08-03T12:00:00Z>08/03/2026</time></td><td headers=view-field-matter-no-table-column class="views-field views-field-field-matter-no">2026-02</td><td headers=view-field-tags-financial-institution-table-column class="views-field views-field-field-tags-financial-institution">Securities and Futures</td></tr>
<tr><td headers=view-title-table-column class="views-field views-field-title"><a href=/system/files/2026-03/Canaccord-Consent-Order-No-2026-01.pdf target=_blank>In the Matter of Canaccord Genuity LLC</a></td><td headers=view-field-date-release-table-column class="views-field views-field-field-date-release is-active"><time datetime=2026-03-06T12:00:00Z>03/06/2026</time></td><td headers=view-field-matter-no-table-column class="views-field views-field-field-matter-no">2026-01</td><td headers=view-field-tags-financial-institution-table-column class="views-field views-field-field-tags-financial-institution">Securities and Futures</td></tr>
</tbody></table>`;

test("parses FinCEN's live table with unquoted href attributes", () => {
  const rows = parseEnforcementActionsPage(LIVE_ROWS);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    { matter: rows[0].matterNumber, date: rows[0].date, url: rows[0].url, headline: rows[0].headline, type: rows[0].institutionType },
    {
      matter: "2026-03",
      date: "2026-10-13",
      url: "https://www.fincen.gov/system/files/2026-10/BoA-Consent-Order-Execution-Final.pdf",
      headline: "In the Matter of Bank of America, N.A.",
      type: "Depository Institutions",
    },
  );
});

test("Bank of America 2026-03 is in the curated FinCEN list", () => {
  const boa = FINCEN_PENALTIES.find(p => p.id === "F2026-03");
  assert.equal(boa?.institution, "Bank of America, N.A.");
  assert.equal(boa?.penalty, 1_200_000_000);
  assert.equal(boa?.date, "2026-10-13");
  assert.equal(FINCEN_PENALTIES[0].id, "F2026-03", "newest first");
});

test("curated actions are not re-added by the auto-sync; a new matter is", () => {
  const known = buildKnownSet(FINCEN_PENALTIES);
  const now = Date.parse("2026-11-30T00:00:00Z");
  for (const row of parseEnforcementActionsPage(LIVE_ROWS)) {
    assert.equal(isNewRelease(row, known, now), false, row.matterNumber);
  }
  const fresh = parseEnforcementActionsPage(LIVE_ROWS.replace("2026-03</td>", "2026-04</td>")
    .replace("BoA-Consent-Order-Execution-Final", "Example-Order").replace("Bank of America, N.A.", "Example Bank"));
  assert.equal(isNewRelease(fresh[0], known, now), true);
});

test("old table rows are never auto-added (table goes back to 1999)", () => {
  const known = buildKnownSet([]);
  const [row] = parseEnforcementActionsPage(LIVE_ROWS);
  assert.equal(isNewRelease(row, known, Date.parse("2029-01-01T00:00:00Z")), false);
});

import { withoutCuratedDuplicates } from "../src/lib/fincen-fetcher.ts";

test("stored auto-synced copies of curated actions are hidden (BoA showed twice)", () => {
  // Exact shape of the duplicate seen live on 2026-12-01.
  const staleExtra = [{
    id: "F2026-03", date: "2026-10-13", year: 2026, institution: "Bank of America, N.A",
    institutionType: "Depository Institutions", penalty: 0, penaltyDisplay: "See press release",
    agencies: ["FinCEN"], violation: "BSA/AML violation — see press release for full details", program: "BSA / AML",
    voluntaryDisclosure: false, egregious: false,
    sourceUrl: "https://www.fincen.gov/system/files/2026-10/BoA-Consent-Order-Execution-Final.pdf",
  }];
  assert.deepEqual(withoutCuratedDuplicates(staleExtra, FINCEN_PENALTIES), []);
  // Same institution + date under a different id/url is still a duplicate.
  assert.deepEqual(withoutCuratedDuplicates([{ ...staleExtra[0], id: "F2026-auto-01", sourceUrl: "" }], FINCEN_PENALTIES), []);
  // A genuinely new action survives, and copies of it collapse to one.
  const fresh = { ...staleExtra[0], id: "F2026-04", date: "2026-12-01", institution: "Example Bank", sourceUrl: "https://www.fincen.gov/system/files/2026-12/Example.pdf" };
  assert.equal(withoutCuratedDuplicates([fresh, { ...fresh }], FINCEN_PENALTIES).length, 1);
});
