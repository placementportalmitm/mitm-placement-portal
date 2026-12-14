import test from "node:test";
import assert from "node:assert/strict";
import { acceptsApplications, filterDrives, initialDriveFilters, packageError } from "../src/lib/drive-search.ts";

const row = (id, days, more = {}, blockReason = null) => ({
    job: {
        id, title: "Software Engineer", company_name: "Cedar Labs", location: "Mysuru", ctc_lpa: 8.5,
        deadline: new Date(Date.UTC(2030, 0, days)).toISOString(), application_status: null, is_active: true, ...more,
    },
    closed: days < 4, blockReason,
});
const drives = [
    row("a", 11),
    row("b", 7, { title: "Data Analyst", location: "Bengaluru · Hybrid", ctc_lpa: 12 }, "CGPA too low"),
    row("c", 9, { title: "Data Engineer", company_name: "Oak", location: "Remote", application_status: "shortlisted" }),
    row("d", 2, { company_name: null, location: null, ctc_lpa: null }),
];
const find = (patch, saved = []) =>
    filterDrives(drives, { ...initialDriveFilters, ...patch }, new Set(saved)).map(item => item.job.id);

test("search is case insensitive and combines with location, package, and saved drives", () => {
    assert.deepEqual(find({ query: "  CEDAR   labs " }), ["b", "a"]);
    assert.deepEqual(find({ query: "data", location: "HYBRID", minimum: "8.5", maximum: "12", savedOnly: true }, ["b", "c"]), ["b"]);
    assert.deepEqual(find({ location: "remote", query: "analyst" }), []);
    assert.deepEqual(find({ query: "engineer", status: "eligible", minimum: "8.5", maximum: "8.50" }), ["a"]);
    assert.deepEqual(find({ savedOnly: true }), []);
});

test("eligible now excludes closed, blocked, and already applied drives", () => {
    assert.deepEqual(find({ status: "eligible" }), ["a"]);
    assert.deepEqual(find({ status: "ineligible" }), ["b"]);
    assert.deepEqual(find({ status: "applied" }), ["c"]);
    assert.deepEqual(find({ status: "open" }), ["b", "c", "a"]);
    assert.deepEqual(find({ status: "closed" }), ["d"]);
    const deadline = Date.parse(drives[0].job.deadline);
    assert.ok(acceptsApplications(drives[0].job, deadline - 1));
    assert.ok(!acceptsApplications(drives[0].job, deadline));
    assert.ok(!acceptsApplications({ ...drives[0].job, is_active: false }, deadline - 1));
});

test("package bounds are inclusive, reject invalid input, and exclude unknown salaries", () => {
    assert.deepEqual(find({ minimum: "0" }), ["b", "c", "a"]);
    assert.deepEqual(find({ maximum: "8.5" }), ["c", "a"]);
    assert.deepEqual(find({ minimum: "12" }), ["b"]);
    for (const patch of [{ minimum: "-1" }, { maximum: "abc" }, { minimum: "12", maximum: "10" }]) {
        assert.ok(packageError({ ...initialDriveFilters, ...patch }));
        assert.deepEqual(find(patch), []);
    }
});

test("deadline sorting does not change dashboard data or float missing dates to the top", () => {
    assert.deepEqual(find({}), ["b", "c", "a", "d"]);
    assert.deepEqual(find({ sort: "earliest" }), ["d", "b", "c", "a"]);
    assert.deepEqual(find({ sort: "latest" }), ["a", "c", "b", "d"]);
    const missing = row("e", 0, { deadline: "invalid" });
    assert.equal(filterDrives([missing, ...drives], { ...initialDriveFilters, sort: "latest" }, new Set()).at(-1), missing);
    assert.deepEqual(drives.map(item => item.job.id), ["a", "b", "c", "d"]);
});
