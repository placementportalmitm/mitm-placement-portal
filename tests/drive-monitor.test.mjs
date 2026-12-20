import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { monitorSnapshot, percent } from "../src/lib/drive-monitor.ts";
import { batchLabel, institution } from "../src/lib/placement-report.ts";
import { formatStageTime, stageNames } from "../src/lib/application-history.ts";
import { funnelStages } from "../src/lib/recruitment-funnel.ts";
import { placementExcel } from "../src/lib/placement-report-excel.ts";
import { placementPdf, reportDocument } from "../src/lib/placement-report-pdf.ts";

const labels = { institution, batch:batchLabel, time:formatStageTime, names:stageNames, stages:funnelStages };
const checked = "2027-01-01T05:30Z";
const mark = value => ({ mark:value, revision:1, recorded_at:checked });
const person = (id,stage,events,attendance={}) => ({
    id, stage, events, attendance, branch:"CSE", year:2027, name:"Student "+id, usn:"4MH23CS08"+id,
    interview_at:null,interview_end_at:null,interview_location:null,interview_round:null, remarks:"NOT_FOR_EXPORT",
});
const snapshot = {
    job_id:"J",checked_at:checked,company:"Campus Labs",title:"Analyst",cancelled:false,open:true,
    eligible:3,eligible_applied:2,total:4,students:[
        { ...person("1","interviewing",["applied","shortlisted","aptitude_cleared","shortlisted","interviewing"],
            {checkin:mark("present"),technical:mark("absent")}),
          interview_at:checked,interview_end_at:"2027-01-01T06:00Z",interview_round:"Technical 1",interview_location:"Room 101" },
        person("2","accepted",["applied","offered","accepted"],{checkin:mark("absent")}),
        person("3","absent",["applied","shortlisted","absent"]),
        { ...person("4","rejected",["applied","rejected"]),branch:"ISE",name:"=2+2" },
    ],
};
const read = raw=>monitorSnapshot(raw,"J",labels);
test("stage history de-duplicates repeats and never credits a skipped step",()=>{
    const r=read(snapshot);
    assert.equal(percent(r.applicationRate),"66.7%");
    assert.equal(r.rounds[0].reached,4);
    assert.equal(r.rounds[1].current,0);
    assert.equal(r.rounds[1].reached,2);
    assert.equal(r.rounds[1].conversion,0.5);
    assert.equal(r.rounds[2].conversion,0.5);
    assert.equal(r.rounds[6].reached,1);
    assert.equal(r.rounds[6].converted,0);
    assert.equal(r.rounds[6].conversion,null);
    assert.equal(r.rounds[7].conversion,1);
    assert.equal(r.statuses.reduce((n,row)=>n+row.total,0),4);
    assert.equal(r.branches[0].accepted,1);
});
test("current Absent stage is independent of check-in and unmarked students are excluded from the rate",()=>{
    const r=read(snapshot);
    assert.deepEqual(r.attendance[0],{key:"checkin",name:"Drive check-in",present:1,absent:1,unmarked:2,rate:0.5});
    assert.equal(r.attendance[2].rate,0);
    assert.equal(percent(r.attendance[1].rate),"—");
    assert.equal(percent(r.attendance[2].rate),"0.0%");
});
test("stale, incomplete and duplicated drive results cannot be exported",()=>{
    assert.throws(()=>read({...snapshot,job_id:"other"}));
    assert.throws(()=>read({...snapshot,total:7}));
    assert.throws(()=>read({...snapshot,students:Array(4).fill(snapshot.students[0])}));
    const empty=read({...snapshot,students:[],total:0,eligible_applied:0});
    assert.equal(empty.rounds[1].conversion,null);
    assert.equal(empty.attendance[0].unmarked,0);
});
test("drive PDF and Excel contain full student, stage, branch and attendance details without private fields", async()=>{
    const report=read(snapshot);
    const pdf=await placementPdf(report);
    assert.equal(await pdf.slice(0,5).text(),"%PDF-");
    const book=await placementExcel(report);
    const files=unzipSync(new Uint8Array(await book.arrayBuffer()));
    const xml=Object.keys(files).filter(k=>k.endsWith(".xml")).map(k=>strFromU8(files[k])).join("");
    for(const src of [JSON.stringify(reportDocument(report)),xml]){
        for(const field of ["Room 101","Stage history","Unmarked","4MH23CS084","Batch 27","=2+2","Conversion"]) assert(src.includes(field),field);
        assert.doesNotMatch(src,/NOT_FOR_EXPORT|recorded_by/);
    }
    assert.doesNotMatch(xml,/<f[ >]/);
    assert.equal(Object.keys(files).filter(k=>/^xl\/worksheets\/sheet\d+.xml$/.test(k)).length,7);
});
