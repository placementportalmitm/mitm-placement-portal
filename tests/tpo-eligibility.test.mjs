import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { checkRoster, filterRoster, sameRoster } from "../src/lib/tpo-eligibility.ts";
import { eligibilityWorkbook } from "../src/lib/eligibility-workbook.ts";

const profile = { full_name: "Demo", usn: "4MH23CS001", branch: "CSE", cgpa: 8, active_backlogs: 0,
    application_status: "applied", reasons: [] };
const students = [
    profile, { ...profile, usn: "4MH23CS002", full_name: "Asha Rao", application_status: null },
    { ...profile, usn: "4MH23IS003", branch: "ISE", reasons: ["Pending offer", "Branch not eligible"] },
];
const roster = {
    students,
    checked_at: "2026-12-20T20:00:00Z",
    counts: { total: 3, eligible: 2, ineligible: 1, applied: 2, eligible_applied: 1, outstanding: 1 },
    drive: { id: "job", title: "Engineer", company: "Example", state: "Open",
        deadline: "2026-12-23T14:00:00Z", min_cgpa: 8, max_backlogs_allowed: 0, allowed_departments: ["CSE"] },
};

test("application history and current eligibility overlap without double counting", () => {
    assert.equal(checkRoster(roster, "job"), roster);
    assert.deepEqual(filterRoster(students, "applied", ""), [students[0], students[2]]);
    assert.deepEqual(filterRoster(students, "outstanding", ""), [students[1]]);
    assert.deepEqual(filterRoster(students, "eligible", "  RAO "), [students[1]]);
    assert.deepEqual(filterRoster(students, "ineligible", "ise"), [students[2]]);
    assert.deepEqual(filterRoster(students, "total", "is003"), [students[2]]);
});

test("incomplete results and mismatched job IDs cannot be exported", () => {
    assert.throws(() => checkRoster(roster, "another"));
    assert.throws(() => checkRoster({ ...roster, students: students.slice(0, 2) }, "job"));
    assert.throws(() => checkRoster({ ...roster, counts: { ...roster.counts, outstanding: 2 } }, "job"));
    assert.throws(() => checkRoster(null, "job"));
    assert(sameRoster(roster, { ...roster, checked_at: "2026-12-20T21:00:00Z" }));
    assert(!sameRoster(roster, { ...roster, drive: { ...roster.drive, state: "Closed" } }));
    assert(!sameRoster(roster, { ...roster, students: [{ ...profile, reasons: ["Pending offer"] }, ...students.slice(1)] }));
});

test("Excel includes the complete filtered group, literal text, numeric grades and no private fields", async () => {
    const many = Array.from({ length: 123 }, (_, i) => ({
        ...students[2], full_name: "=1+1", usn: "001" + i, id: "PRIVATE", resume_url: "PRIVATE", interview_note: "PRIVATE",
    }));
    const { blob, filename } = await eligibilityWorkbook({ ...roster, counts: { ...roster.counts, total: 125 } },
        many, "Ineligible", { applied: "Applied" });
    assert.equal(filename, "Recruvia-Example-Engineer-Eligibility-2026-12-21.xlsx");
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    const xml = sheet + (files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]) : "");
    assert.equal(sheet.match(/<row /g).length, 126);
    assert.match(sheet, /<autoFilter ref="A3:I126"/);
    assert.match(sheet, /r="D4"[^>]*><v>8<\/v>/);
    assert.match(xml, /Pending offer/);
    assert.match(xml, /001122/);
    assert.match(xml, /123 of 125/);
    assert.match(xml, /=1\+1/);
    assert.doesNotMatch(xml, /<f[ >]|PRIVATE/);
    await assert.rejects(eligibilityWorkbook(roster, [], "All students", {}), /No students/);
});
