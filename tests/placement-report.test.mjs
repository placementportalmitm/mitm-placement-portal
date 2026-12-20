import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { batchLabel, graduationYear, allGroups, buildPlacementReport } from "../src/lib/placement-report.ts";
import { placementPdf, reportDocument } from "../src/lib/placement-report-pdf.ts";
import { placementExcel } from "../src/lib/placement-report-excel.ts";

const filters = { ...allGroups, year: 2027 };
const person = (i) => ({ name: "Student " + i, usn: "4MH23CS08" + i, year: 2027, branch: "CSE" });
const accepted = (i,ctc) => ({ ...person(i), company: "=1+1", title: "Engineer", ctc,
    outcome: "accepted", issued_at: "2025-10-01T06:00Z", private_note: "DO_NOT_EXPORT" });
const data = {
    ...filters, checked_at: "2026-12-20T09:00Z", companies: ["=1+1"], years: [2027], branches: ["CSE"], unassigned: 0,
    student_count: 4, offer_count: 3,
    students: [
        { ...accepted(1,8), applications: 2, result: "accepted" },
        { ...accepted(2,12), applications: 1, result: "accepted" },
        { ...person(3), applications: 0, result: "manual", company: null, title: null, ctc: null },
        { ...person(4), applications: 1, result: "unplaced", company: null, title: null, ctc: null },
    ],
    offers: [accepted(1,8), accepted(2,12), { ...accepted(4,90), outcome: "pending" }],
};

test("batch numbers refer to graduation, including leading zeroes", () => {
    for (const n of ["27","26","25","09"]) {
        assert.equal(graduationYear(n), Number("20" + n));
        assert.equal(batchLabel(graduationYear(n)), "Batch " + n);
    }
    assert.equal(graduationYear("2027"),2027);
    for (const input of ["", "1", "2026-27", "abc", "20000"]) assert.equal(graduationYear(input),null);
    assert.equal(batchLabel(0),"Unassigned batch");
});

test("graduation batch includes offers from earlier years and only accepted packages affect CTC", () => {
    const result = buildPlacementReport(data,filters);
    assert.deepEqual(result.summary,{ students:4,placed:3,manual:1,other:0,unplaced:1,rate:0.75,salaries:2,
        lowest:8,highest:12,average:10,median:10 });
    assert.equal(result.stats.pending,1);
    assert.match(result.scope,/Batch 27/);
    assert.throws(() => buildPlacementReport(data,{ ...filters, year:2026 }));
    assert.throws(() => buildPlacementReport({ ...data,student_count:5 },filters));
    assert.throws(() => buildPlacementReport({ ...data,offers:[accepted(1,15),...data.offers.slice(1)] },filters));
});

test("company scope separates placements elsewhere and avoids counting them as unplaced", () => {
    const scoped = { ...filters, company:"=1+1" };
    const result = buildPlacementReport({ ...data, ...scoped, students:data.students.map(s =>
        s.result === "manual" ? { ...s, result:"unattributed" } : s) },scoped);
    assert.equal(result.summary.placed,2);
    assert.equal(result.summary.other,1);
    assert.equal(result.summary.unplaced,1);
    assert.equal(result.summary.rate,0.5);
    assert.equal(result.tables.find(t=>t.name==="Other placements").rows.length,1);
});

test("PDF and Excel share batch labels and tables without unapproved fields or formula cells", async () => {
    const report=buildPlacementReport(data,filters);
    const doc=JSON.stringify(reportDocument(report));
    const pdf=await placementPdf(report);
    assert.equal(await pdf.slice(0,5).text(),"%PDF-");
    const workbook=await placementExcel(report);
    const files=unzipSync(new Uint8Array(await workbook.arrayBuffer()));
    const xml=Object.keys(files).filter(name=>name.endsWith(".xml")).map(name=>strFromU8(files[name])).join("");
    for (const content of [doc,xml]) {
        for (const title of ["Batch 27","Placed students","Unplaced students","4MH23CS081","4MH23CS084","Offer register","=1+1"]) {
            assert.ok(content.includes(title),title);
        }
        assert.doesNotMatch(content,/DO_NOT_EXPORT|2026–27/);
    }
    assert.doesNotMatch(xml,/<f[ >]/);
    assert.equal(Object.keys(files).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).length,5);
});

test("empty reports never fabricate salaries or percentages", () => {
    const result=buildPlacementReport({ ...data,students:[],student_count:0,offers:[],offer_count:0 },filters);
    assert.equal(result.summary.average,null);
    assert.equal(result.summary.rate,null);
});
