import assert from "node:assert/strict";
import test from "node:test";
import { applicationBlockReason } from "../src/lib/drive-eligibility.ts";

const student = {
    cgpa: 7.5,
    active_backlogs: 1,
    branch: "Mechanical Engineering",
    department: "Computer Science and Engineering",
    is_blacklisted: false,
    is_placed: false,
    has_pending_offer: false,
    academic_verified_at: "2026-12-05T00:00:00Z",
};
const drive = {
    min_cgpa: 7.5,
    max_backlogs_allowed: 1,
    allowed_departments: ["Mechanical Engineering"],
};

test("a pending or accepted offer locks every tier, and a decline restores normal eligibility", () => {
    for (const tier of ["Mass", "Core", "Dream", "Super Dream", "dream", "non_dream", "mass_recruitment"]) {
        const job = { ...drive, tier };
        const pending = { ...student, has_pending_offer: true };
        assert.match(applicationBlockReason(pending, job), /pending offer/);
        assert.match(applicationBlockReason({ ...student, is_placed: true }, job), /already placed/);
        assert.equal(applicationBlockReason({ ...pending, has_pending_offer: false }, job), null);
    }
});

test("eligible grades still require TPO verification", () => {
    assert.match(applicationBlockReason({ ...student, academic_verified_at: null }, drive), /TPO verification/);
});

test("the saved profile check must succeed and be complete before applying", () => {
    assert.match(applicationBlockReason(student, drive, null), /Retry/);
    for (const item of ["Class 10 percentage", "Class 12 marks card", "Degree marks cards", "Résumé"]) {
        assert.match(applicationBlockReason(student, drive, [item]), /missing items/);
    }
    assert.match(applicationBlockReason({ ...student, has_pending_offer: true }, drive, ["Résumé"]), /pending offer/);
    assert.match(applicationBlockReason({ ...student, academic_verified_at: null }, drive, []), /TPO verification/);
    assert.equal(applicationBlockReason(student, drive, []), null);
});

test("CGPA and backlog cutoffs are inclusive, including 10.00 and zero backlogs", () => {
    assert.equal(applicationBlockReason(student, drive), null);
    assert.equal(applicationBlockReason(
        { ...student, cgpa: 10, active_backlogs: 0 },
        { ...drive, min_cgpa: 10, max_backlogs_allowed: 0 },
    ), null);
});

test("each academic requirement can independently block an application", () => {
    assert.match(applicationBlockReason({ ...student, cgpa: 7.49 }, drive), /CGPA/);
    assert.match(applicationBlockReason({ ...student, active_backlogs: 2 }, drive), /backlog/);
    assert.match(applicationBlockReason(student, { ...drive, allowed_departments: [student.department] }), /branch/);
});

test("older profiles can qualify through their department when the branch is blank", () => {
    assert.equal(applicationBlockReason(
        { ...student, branch: " ", department: " mechanical engineering " }, drive,
    ), null);
});

test("incomplete records and restricted profiles cannot qualify", () => {
    for (const changes of [{ cgpa: null }, { active_backlogs: null }, { branch: null, department: null }, { is_blacklisted: true }]) {
        assert.ok(applicationBlockReason({ ...student, ...changes }, drive));
    }
    for (const allowed_departments of [null, []]) {
        assert.ok(applicationBlockReason(student, { ...drive, allowed_departments }));
    }
});
