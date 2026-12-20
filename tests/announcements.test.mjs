import test from "node:test";
import assert from "node:assert/strict";
import { targetLabel, announcementError } from "../src/lib/announcements.ts";

const now = Date.parse("2027-01-08T10:00Z");
const draft = { title: "Workshop", body: "Hall A", audience: "filtered", branches: [], semesters: [],
    drive_label: null, scheduled: false, sendAt: null, deadline: null };

test("a missing audience never defaults to broadcasting to all", () => {
    assert.match(announcementError(draft, now), /branch or semester/);
    assert.equal(announcementError({ ...draft, audience: "all" }, now), null);
    assert.equal(announcementError({ ...draft, semesters: [6] }, now), null);
    assert.match(announcementError({ ...draft, title: " " }, now), /title/);
    assert.match(announcementError({ ...draft, body: "x".repeat(3001) }, now), /message/);
});

test("eligibility schedules must precede the drive deadline", () => {
    const scheduled = { ...draft, audience: "eligible", scheduled: true, deadline: "2027-01-10T10:00Z" };
    for (const sendAt of [null, "invalid", "2027-01-08T10:00Z", scheduled.deadline]) {
        assert.ok(announcementError({ ...scheduled, sendAt }, now));
    }
    assert.equal(announcementError({ ...scheduled, sendAt: "2027-01-09T10:00Z" }, now), null);
    assert.ok(announcementError({ ...draft, audience: "outstanding" }, now));
});

test("review displays every filter and distinguishes outstanding applicants", () => {
    assert.equal(targetLabel({ ...draft, branches: ["CSE","ECE"], semesters: [4,6] }), "CSE, ECE · Semesters 4, 6");
    assert.equal(targetLabel({ ...draft, audience: "outstanding", drive_label: "Acme", semesters: [6] }),
        "Eligible and yet to apply · Acme · Semester 6");
});
