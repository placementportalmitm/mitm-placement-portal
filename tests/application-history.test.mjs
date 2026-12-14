import test from "node:test";
import assert from "node:assert/strict";
import { activeInterviews, formatInterviewTime, suggestedEnd, eventTitle, finalStages, stageNames, fromCampusInput, toCampusInput } from "../src/lib/application-history.ts";

test("interview inputs use IST even across UTC date boundaries", () => {
    const iso = "2027-01-31T19:00:00.000Z";
    assert.equal(fromCampusInput("2027-02-01T00:30"), iso);
    assert.equal(toCampusInput(iso), "2027-02-01T00:30");
    for (const value of ["", "invalid", "2027-02-29T15:30", "2027-11-01T24:30", "2027-09-31T00:00"]) {
        assert.equal(fromCampusInput(value), null);
    }
});

test("interview edits and cancellations stay distinct from a change in stage", () => {
    const title = kind => eventTitle({ kind, status: "interviewing" });
    assert.deepEqual(["scheduled", "rescheduled", "updated", "cancelled", "stage"].map(title), [
        "Interview scheduled", "Interview rescheduled", "Interview details updated", "Interview cancelled", "Interviewing",
    ]);
    assert.match(title("snapshot"), /tracking started/);
});

test("an outstanding offer is actionable, decisions are final", () => {
    assert.equal(finalStages.has("offered"), false);
    assert.equal(stageNames.offered, "Offer pending");
    for (const status of ["declined", "accepted", "absent", "rejected"]) {
        assert.ok(finalStages.has(status));
        assert.ok(stageNames[status]);
    }
});

test("HR starts with 30 minutes and preserves an edited duration when rescheduling", () => {
    assert.equal(suggestedEnd("2027-01-31T23:45", "", ""), "2027-02-01T00:15");
    assert.equal(suggestedEnd("2027-01-31T10:00", "2026-12-01T15:15", "2026-12-01T16:00"), "2027-01-31T10:45");
    assert.equal(suggestedEnd("", "", ""), "");
    const label = formatInterviewTime("2027-01-31T04:30:00Z", "2027-01-31T05:00:00Z");
    assert.match(label, /10:00.*10:30.*IST/);
});

test("the student schedule includes ongoing and future interviews in time order", () => {
    const time = hour => "2027-01-31T" + hour + ":00:00Z";
    const booking = (id, start, end) => ({
        id, status: "interviewing", interview_at: time(start), interview_end_at: time(end),
    });
    const apps = [booking(1, "13", "14"), booking(2, "09", "10"), booking(3, "10", "11"),
        { ...booking(4, "11", "12"), status: "rejected" }, { status: "interviewing", interview_at: null }];
    assert.deepEqual(activeInterviews(apps, Date.parse(time("10"))).map(app => app.id), [3, 1]);
    assert.equal(apps[0].id, 1);
});
