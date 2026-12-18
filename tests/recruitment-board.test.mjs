import test from "node:test";
import assert from "node:assert/strict";
import { columns, groupByStage, moveAction } from "../src/lib/recruitment-board.ts";
import { stageNames } from "../src/lib/application-history.ts";

const candidate = { status: "applied", student: { academic_verified_at: "2026-11-01" } };

test("board includes each stage once and groups every filtered applicant in ranking order", () => {
    assert.deepEqual(columns.map(([key]) => key).sort(), Object.keys(stageNames).sort());
    const rows = Array.from({ length: 110 }, (_, i) => ({ id: i, status: i % 3 ? "applied" : "accepted" }));
    const groups = groupByStage(rows);
    assert.equal(groups.flatMap(group => group.rows).length, 110);
    assert.deepEqual(groups.find(group => group.stage === "applied").rows, rows.filter(row => row.status === "applied"));
    assert.ok(groups.some(g => g.stage === "offered" && !g.rows.length));
    assert.ok(!groups.some(g => g.stage === "offer_expired"));
});

test("ordinary moves, interview scheduling and offer issuance use different paths", () => {
    assert.equal(moveAction(candidate, "applied"), null);
    assert.equal(moveAction(candidate, "shortlisted"), "move");
    assert.equal(moveAction(candidate, "interviewing"), "schedule");
    assert.equal(moveAction(candidate, "offered"), "offer");
    for (const status of ["rejected", "absent"]) {
        assert.equal(moveAction(candidate, status), "confirm");
        assert.equal(moveAction({ ...candidate, status }, "offered"), null);
        assert.equal(moveAction({ ...candidate, status }, "shortlisted"), "confirm");
    }
    assert.equal(moveAction({ ...candidate, interview_at: "2027-07-10" }, "technical_cleared"), "confirm");
});

test("students decide offers and the system owns expiration", () => {
    for (const status of ["accepted", "declined", "offer_expired", "other"]) {
        assert.equal(moveAction(candidate, status), null);
        assert.equal(moveAction({ ...candidate, status }, "applied"), null);
    }
    assert.equal(moveAction({ ...candidate, status: "offered" }, "rejected"), null);
    for (const patch of [{ academic_verified_at: null }, { has_pending_offer: true }, { is_placed: true }, { is_blacklisted: true }]) {
        assert.equal(moveAction({ ...candidate, student: { ...candidate.student, ...patch } }, "offered"), null);
    }
    assert.equal(moveAction({ ...candidate, student: null }, "shortlisted"), null);
});
