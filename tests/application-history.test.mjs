import test from "node:test";
import assert from "node:assert/strict";
import { eventTitle, finalStages, stageNames, fromCampusInput, toCampusInput } from "../src/lib/application-history.ts";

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
