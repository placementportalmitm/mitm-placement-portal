import test from "node:test";
import assert from "node:assert/strict";
import { driveState, actionsFor, deadlineError, noticeTitles } from "../src/lib/drive-management.ts";
import { eventTitle, finalStages, fromCampusInput } from "../src/lib/application-history.ts";
import { moveAction, groupByStage } from "../src/lib/recruitment-board.ts";

const deadline = "2027-02-15T12:00:00Z";
const now = Date.parse(deadline) - 3600000;
const open = { is_active: true, deadline, cancelled_at: null };

test("normal expiry and early closure can reopen, cancellation is permanent", () => {
    assert.equal(driveState(open, now), "Open");
    assert.equal(driveState(open, Date.parse(deadline)), "Closed");
    assert.equal(driveState({ ...open, is_active: false }, now), "Closed");
    const cancelled = driveState({ ...open, is_active: false, cancelled_at: deadline }, now);
    assert.equal(cancelled, "Cancelled");
    assert.deepEqual(actionsFor(cancelled), []);
    assert.deepEqual(actionsFor("Closed"), ["edit", "reopen", "cancel"]);
    assert.deepEqual(actionsFor("Open"), ["edit", "extend", "close", "cancel"]);
});

test("IST extensions must advance the deadline, while a reopening needs a future time", () => {
    assert.match(deadlineError(fromCampusInput("2027-02-15T17:30"), deadline, "extend", now), /later/);
    assert.equal(deadlineError(fromCampusInput("2027-02-15T17:31"), deadline, "extend", now), null);
    assert.equal(deadlineError(fromCampusInput("2027-02-15T17:00"), deadline, "reopen", now), null);
    for (const value of ["bad time", null, new Date(now).toISOString()]) {
        assert.match(deadlineError(value, deadline, "reopen", now), /future/);
    }
});

test("cancellation remains in application history and cannot become a manual move", () => {
    const app = { status: "drive_cancelled", student: {} };
    assert.equal(eventTitle({ kind: "stage", status: app.status }), "Drive cancelled");
    assert(finalStages.has(app.status));
    assert.equal(moveAction(app, "applied"), null);
    assert.equal(moveAction({ ...app, status: "applied" }, app.status), null);
    assert.equal(groupByStage([app]).find(g => g.stage === app.status).rows.length, 1);
    for (const key of ["edit", "close", "reopen", "extend", "cancel", "assign"]) assert.ok(noticeTitles[key]);
});
