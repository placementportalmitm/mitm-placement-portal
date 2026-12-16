import test from "node:test";
import assert from "node:assert/strict";
import { canDecide, filterApplicants, filterError, initialApplicantFilters, selectedApplicants } from "../src/lib/applicant-search.ts";
import { compareSkills, parseSkills } from "../src/lib/skill-matching.ts";

const applicant = (id, name, branch, cgpa, skills, score) => ({
    id, updated_at: "2026-12-16T12:34:56.000123Z", status: "applied", match_score: score,
    student: { full_name: name, usn: "TEST" + id, branch, department: "ISE", cgpa, extracted_skills_text: skills },
});
const rows = [
    applicant("1", "Asha Rao", "CSE", 9.15, "React.js, SQL, JavaScript", 90.5),
    applicant("2", "Dev Malik", "CSE", 8, "SQL, React", 80),
    applicant("3", "Riya Sen", null, 8.5, "Java, SQL", 0),
    { ...applicant("4", "Nikhil Shah", "ISE", 9.9, null, null), status: "shortlisted" },
];
function find(change = {}) {
    const filters = { ...initialApplicantFilters, ...change };
    const skills = parseSkills(filters.skills);
    return filterApplicants(rows, filters, listed => skills.length && !compareSkills(skills, listed).missing.length).map(row => row.id);
}

test("filters intersect, preserve AI order and include exact cutoffs", () => {
    assert.deepEqual(find({ branch: "CSE", cgpa: "8", match: "80", skills: "react, SQL" }), ["1", "2"]);
    assert.deepEqual(find({ cgpa: "9.15", match: "90.5" }), ["1"]);
    assert.deepEqual(find({ query: "  RAO  ", skills: "js" }), ["1"]);
    assert.deepEqual(find({ query: "test2" }), ["2"]);
    assert.deepEqual(find({ query: "react" }), ["1", "2"]);
    assert.deepEqual(find({ skills: "java" }), ["3"]);
    assert.deepEqual(find({ branch: "ISE", stage: "shortlisted" }), ["4"]);
    assert.deepEqual(find({ branch: "ISE" }), ["3", "4"]);
    assert.deepEqual(find({ branch: "CSE", skills: "Java" }), []);
});

test("missing scores stay distinct from zero and bad thresholds never select a cohort", () => {
    assert.deepEqual(find(), ["1", "2", "3", "4"]);
    assert.deepEqual(find({ match: "0" }), ["1", "2", "3"]);
    assert.deepEqual(find({ unscored: true }), ["4"]);
    for (const change of [{ match: "101" }, { cgpa: "-1" }, { cgpa: "10.1" }, { match: "NaN" }, { cgpa: " " }]) {
        assert.ok(filterError({ ...initialApplicantFilters, ...change }));
        assert.deepEqual(find(change), []);
    }
});

test("selection uses visible IDs and preserves timestamp precision", () => {
    const selection = new Map(rows.map(row => [row.id, row.updated_at]));
    const changed = { ...rows[1], updated_at: "2026-12-16T12:34:56.000124Z" };
    assert.deepEqual(selectedApplicants([rows[0], changed, { ...rows[2], status: "offered" }], selection), [rows[0]]);
    assert.deepEqual(selectedApplicants([], selection), []);
});

test("only new applications can be shortlisted and only active ones can be rejected", () => {
    assert.equal(canDecide(rows[0], "shortlisted"), true);
    for (const status of ["shortlisted", "interviewing", "aptitude_cleared", "technical_cleared", "hr_cleared"]) {
        assert.equal(canDecide({ ...rows[0], status }, "shortlisted"), false);
        assert.equal(canDecide({ ...rows[0], status }, "rejected"), true);
    }
    for (const status of ["offered", "accepted", "declined", "rejected", "absent", "unknown"]) {
        for (const decision of ["shortlisted", "rejected"]) assert.equal(canDecide({ ...rows[0], status }, decision), false);
    }
    assert.equal(canDecide({ ...rows[0], student: null }, "rejected"), false);
});
