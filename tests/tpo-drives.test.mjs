import assert from "node:assert/strict";
import test from "node:test";
import { assignmentOptions, driveReceipt, newDrive } from "../src/lib/tpo-drives.ts";

const available = [
    { id: "a", company_name: "Example Tech" },
    { id: "b", company_name: "  EXAMPLE  tech " },
    { id: "c", company_name: "Example Tech Solutions" },
];

test("create shows the full approved roster and handoff excludes the owner and other companies", () => {
    assert.deepEqual(assignmentOptions(available), available);
    const job = { recruiter_id: "a", recruiters: available[0] };
    assert.deepEqual(assignmentOptions(available, job), [available[1]]);
    assert.deepEqual(assignmentOptions(available, { ...job, recruiters: null }), []);
    assert.deepEqual(assignmentOptions([], job), []);
});

test("new drive uses a fresh ID, starts unpublished and has no preselected branches or deadline", () => {
    const first = newDrive();
    assert.notEqual(first.id, newDrive().id);
    assert.equal(first.revision, 0);
    assert.equal(first.deadline, "");
    assert.deepEqual(first.allowed_departments, []);
    assert.deepEqual(first.required_skills, []);
});

test("action receipts distinguish notifications from unavailable matching", () => {
    assert.equal(driveReceipt("assign", 1, false), "Recruiter changed. 1 student notified.");
    assert.equal(driveReceipt("close", 0, false), "Applications closed early. 0 students notified.");
    assert.match(driveReceipt("create", 5, true), /5 students notified.*AI matching is unavailable/);
});
