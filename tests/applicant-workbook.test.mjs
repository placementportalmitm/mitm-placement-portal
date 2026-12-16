import assert from "node:assert/strict";
import test from "node:test";
import { applicantSheet, applicantWorkbook, exportFilename } from "../src/lib/applicant-workbook.ts";

const now = new Date("2026-12-16T19:00:00Z");
const applicant = {
    name: "Asha Rao", usn: "00123", stage: "Shortlisted", score: 80.25,
    cgpa: 8.1, backlogs: 0, branch: "CSE", semester: 6, tenth: 91, twelfth: 85.5,
    matched: "React, SQL", missing: "TypeScript", skills: "SQL, React.js", verified: true,
};

test("workbook emits only the approved fields, with numeric grades and Excel percentages", () => {
    const record = { ...applicant, resume_url: "private", id: "internal", interview_note: "private", email: "private" };
    const rows = applicantSheet([record], "Software Engineer", 40, now);
    assert.equal(rows.length, 4);
    assert.equal(rows[0][6].value, "1 of 40 applicants");
    assert.equal(rows[2].length, rows[3].length);
    assert.deepEqual(rows[3].map(cell => cell.value), [
        "Asha Rao", "00123", "Shortlisted", 0.8025, 8.1, 0, "CSE", "React, SQL",
        "TypeScript", "SQL, React.js", 6, 0.91, 0.855, "Verified",
    ]);
    assert.equal(rows[3][1].type, String);
    assert.equal(rows[3][3].format, "0.00%");
    assert.equal(rows[3][4].format, "0.00");
    assert.doesNotMatch(JSON.stringify(rows), /private|internal/);
});

test("export keeps the filtered order and distinguishes unavailable scores from zero", () => {
    const data = applicantSheet([{ ...applicant, score: 0 }, {
        ...applicant, name: "Dev", stage: "Rejected", score: null, twelfth: null, verified: false,
    }], "Engineer", 4, now).slice(3);
    assert.equal(data[0][3].value, 0);
    assert.equal(data[1][0].value, "Dev");
    assert.equal(data[1][2].value, "Rejected");
    assert.equal(data[1][3].value, "Match unavailable");
    assert.equal(data[1][12].value, "—");
    assert.equal(data[1][13].value, "Pending");
});

test("profile and drive text cannot become formulas or file paths", () => {
    const records = [{ ...applicant, name: "=1+1", usn: "+0012", skills: "@x", matched: "-2+5" }];
    const rows = applicantSheet(records, "=1+1", 1, now);
    assert.equal(rows[0][2].type, String);
    for (const i of [0, 1, 7, 9]) assert.equal(rows[3][i].type, String);
    assert.equal(exportFilename("../../App : Dev?", now), "Recruvia-App-Dev-Applicants-2026-12-17.xlsx");
    assert.equal(exportFilename(" / ", now), "Recruvia-Drive-Applicants-2026-12-17.xlsx");
});

test("generates an XLSX download and rejects an empty export", async () => {
    await assert.rejects(applicantWorkbook([], "Test", 5, now), /No applicants/);
    const { blob, filename } = await applicantWorkbook([applicant], "Developer", 1, now);
    assert.match(filename, /\.xlsx$/);
    assert.equal(blob.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.equal(await blob.slice(0, 2).text(), "PK");
});
