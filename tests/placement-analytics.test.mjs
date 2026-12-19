import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { checkAnalytics, analyticsView, asPercent, monthLabel, asLpa } from "../src/lib/placement-analytics.ts";
import { analyticsWorkbook } from "../src/lib/placement-analytics-workbook.ts";

const empty = {
    checked_at: "2026-11-30T19:00:00Z", branches: [], companies: [], months: [], tiers: [],
    summary: { students: 0, placed: 0, manual: 0, salaries: 0, average: null, median: null, highest: null, lowest: null },
    offers: { issued: 0, accepted: 0, declined: 0, pending: 0, expired: 0 },
};
const summary = { students: 8, placed: 3, manual: 1, salaries: 2, average: 9.25, median: 9.25, highest: 11, lowest: 7.5 };
const offers = { issued: 7, accepted: 2, declined: 1, pending: 3, expired: 1 };
const data = {
    checked_at: empty.checked_at, summary, offers,
    branches: [{ label: "CSE", ...summary }],
    companies: [{ ...offers, label: "=2+2", drives: 3, applicants: 6, applications: 8, average: 9.25, highest: 11, private_note: "PRIVATE" }],
    months: [{ ...offers, label: "2026-12" }], tiers: [{ ...offers, label: "Core" }],
};

test("placement percentage counts manual placements and decisions exclude open and expired offers", () => {
    const view = analyticsView(checkAnalytics(data));
    assert.equal(asPercent(view.summary.placement), "37.5%");
    assert.equal(view.branches[0].unplaced, 5);
    assert.equal(asPercent(view.offers.acceptance), "66.7%");
    assert.equal(asPercent(view.companies[0].decline), "33.3%");
    assert.equal(view.months[0].acceptance, view.offers.acceptance);
    assert.equal(view.tiers[0].decline, view.offers.decline);
    assert.equal(monthLabel("2026-12"), "Dec 2026");
});

test("unavailable rates and CTC are distinct from real zero", async () => {
    const view = analyticsView(checkAnalytics(empty));
    assert.equal(asPercent(view.summary.placement), "—");
    assert.equal(asPercent(view.offers.decline), "—");
    assert.equal(asLpa(view.summary.highest), "—");
    assert.equal(asPercent(0), "0%");
    const { blob } = await analyticsWorkbook(view);
    assert(blob.size > 0);
});

test("totals must reconcile before displaying or exporting", () => {
    for (const field of ["companies", "branches", "months", "tiers"]) {
        assert.throws(() => checkAnalytics({ ...data, [field]: [] }), /verified/);
    }
    assert.throws(() => checkAnalytics({ ...data, summary: { ...summary, placed: 2 } }));
    assert.throws(() => checkAnalytics({ ...data, offers: { ...offers, issued: 1 } }));
    assert.throws(() => checkAnalytics(null));
});

test("Excel has five sheets, numerical percentages, literal names and no private attributes", async () => {
    const { filename, blob } = await analyticsWorkbook(analyticsView(checkAnalytics(data)));
    assert.equal(filename, "Recruvia-Placement-Analytics-2026-12-01.xlsx");
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const paths = Object.keys(files).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k));
    assert.equal(paths.length, 5);
    const xml = paths.map(k => strFromU8(files[k])).join("") +
        (files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]) : "");
    assert.match(xml, /<v>0\.375<\/v>/);
    assert.match(xml, /<v>9\.25<\/v>/);
    assert.match(xml, /=2\+2/);
    assert.doesNotMatch(xml, /PRIVATE|<f[ >]|#DIV\/0!/);
    assert.match(xml, /Dec 2026/);
});
