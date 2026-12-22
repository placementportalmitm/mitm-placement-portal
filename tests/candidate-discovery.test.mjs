import test from "node:test";
import assert from "node:assert/strict";
import { discoveryRequest, discoveryRoster, rankApplicants } from "../src/lib/candidate-discovery.ts";
import { filterApplicants, initialApplicantFilters } from "../src/lib/applicant-search.ts";

const job = "7a6f27fd-47ac-4fa6-becb-a3d36b3a4b9d";
const input = { job, query: " React  and C++ " };
const rows = ["SQL", "React", "C++"].map((skills, id) => ({
    id: String(id), match_score: 90 - id, status: "applied",
    student: { extracted_skills_text: skills, cgpa: 8 + id / 2, branch: id === 1 ? "ISE" : "CSE" },
}));
const hits = ["2", "9", "1", "2"].map(id => ({ id }));

test("discovery takes only a drive and a bounded description", () => {
    assert.deepEqual(discoveryRequest(input), { job, query: "React and C++" });
    assert.ok(discoveryRequest({ job, query: "C#, Next.js, .NET 8 + SQL" }));
    for (const query of ["  ", "*", "x".repeat(301), true, null, "name@example.org", "https://site.com", "4MH23CS001", "99999 00000"]) {
        assert.equal(discoveryRequest({ job, query }), null);
    }
    for (const bad of [null, [], {}, { ...input, job: "wrong" }, { ...input, student: "other" }, { ...input, embedding: [] }]) {
        assert.equal(discoveryRequest(bad), null);
    }
});

test("only available profiles in this list appear in server rank order and job scores are preserved", () => {
    const before = structuredClone(rows);
    assert.deepEqual(rankApplicants(rows, hits), [rows[2], rows[1]]);
    assert.deepEqual(rankApplicants([{ id: "2", student: null }], hits), []);
    assert.deepEqual(rankApplicants(rows, []), []);
    assert.deepEqual(rows, before);
});

test("ranked results respect branch, score and academic filters", () => {
    const select = patch => rankApplicants(filterApplicants(rows, { ...initialApplicantFilters, ...patch }, () => true), hits);
    assert.deepEqual(select({ branch: "ISE" }), [rows[1]]);
    assert.deepEqual(select({ cgpa: "9" }), [rows[2]]);
    assert.deepEqual(select({ match: "89" }), [rows[1]]);
    assert.deepEqual(select({ match: "99" }), []);
});

test("invalidate a discovery snapshot on roster or skill changes, preserve it on stage updates", () => {
    const original = discoveryRoster(rows);
    assert.equal(original, discoveryRoster([...rows].reverse()));
    assert.equal(original, discoveryRoster(rows.map(row => ({ ...row, status: "shortlisted" }))));
    assert.notEqual(original, discoveryRoster(rows.slice(1)));
    assert.notEqual(original, discoveryRoster(rows.map(row => ({ ...row, student: { extracted_skills_text: "changed" } }))));
});
