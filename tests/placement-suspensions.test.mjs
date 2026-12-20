import assert from "node:assert/strict";
import test from "node:test";
import { placementNotice, suspensionRequest } from "../src/lib/placement-suspensions.ts";
import { fromCampusInput } from "../src/lib/application-history.ts";

const now = Date.parse("2027-01-09T10:00Z");
const open = { id: "first", ended_at: null };
const closed = { ...open, ended_at: "2027-01-08T14:00Z" };
const until = fromCampusInput("2027-01-09T16:30");

test("timed suspensions use campus time, require a future expiry and a student-facing reason", () => {
    assert.deepEqual(suspensionRequest("A", [], "  Missed round  ", true, until, now).payload, {
        p_action: "suspend", p_student_id: "A", p_reason: "Missed round", p_expected_id: null, p_expires_at: "2027-01-09T11:00:00.000Z",
    });
    for (const expiry of [fromCampusInput("2027-01-09T15:30"), "invalid", null]) {
        assert.ok(suspensionRequest("A", [], "Review", true, expiry, now).error);
    }
    for (const reason of ["  ", "x".repeat(501)]) {
        for (const history of [[], [open]]) assert.ok(suspensionRequest("A", history, reason, false, null, now).error);
    }
});

test("restoration targets the reviewed case and does not carry a draft deadline", () => {
    assert.deepEqual(suspensionRequest("A", [open], "Appeal accepted", true, until, now).payload, {
        p_action: "restore", p_student_id: "A", p_reason: "Appeal accepted", p_expected_id: "first", p_expires_at: null,
    });
    const next = suspensionRequest("A", [closed], "Review", false, until, now).payload;
    assert.equal(next.p_action, "suspend");
    assert.equal(next.p_expected_id, closed.id);
    assert.equal(next.p_expires_at, null);
});

test("the notification centre distinguishes manual restoration from expiry", () => {
    assert.match(placementNotice("suspended"), /suspended/);
    assert.match(placementNotice("restored"), /lifted/);
    assert.match(placementNotice("expired"), /expired/);
});
