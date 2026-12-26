import test from "node:test";
import assert from "node:assert/strict";
import { programmes, programmeGroups, semesterCount, extraBranches } from "../src/lib/programmes.ts";
import { applicationBlockReason } from "../src/lib/drive-eligibility.ts";

const values = programmes.map(p => p.value);
const key = short => programmes.find(p => p.short === short).value;

test("the profile and drive catalogue has unique names within the drive field limit", () => {
    assert.deepEqual(programmeGroups.map(g => g.programmes.length), [11, 5]);
    assert.equal(new Set(programmes.map(p => p.short)).size, values.length);
    assert.equal(new Set(values.map(v => v.trim().toLowerCase())).size, values.length);
    assert.ok(values.every(v => v.trim() === v && v.length > 0 && v.length <= 160));
    assert.equal(semesterCount(key("MBA")), 4);
    assert.equal(semesterCount(key("MCA")), 4);
    assert.equal(semesterCount(key("Civil Engineering")), 8);
    assert.equal(semesterCount(key("M.Tech (Civil)")), 4);
});

test("new programmes preserve old eligibility keys and retain nonstandard saved choices", () => {
    assert.deepEqual(["ISE", "CSE", "ECE", "Mechanical Engineering"].map(key), [
        "Information Science and Engineering", "Computer Science and Engineering",
        "Electronics and Communication", "Mechanical Engineering",
    ]);
    assert.deepEqual(extraBranches([...values, "ISE", "ISE", ""]), ["ISE"]);
});

test("AI, AI/ML, other specialisations and PG courses only match their own drive criteria", () => {
    const student = {cgpa: 9, active_backlogs: 0, is_blacklisted: false, academic_verified_at: "verified"};
    for (const branch of values) {
        for (const allowed of values) {
            const reason = applicationBlockReason({...student, branch},
                {min_cgpa: 7, max_backlogs_allowed: 0, allowed_departments: [allowed]});
            assert.equal(reason === null, branch === allowed, branch + " vs " + allowed);
        }
    }
});
