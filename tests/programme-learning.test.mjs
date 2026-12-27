import test from "node:test";
import assert from "node:assert/strict";
import { programmes } from "../src/lib/programmes.ts";
import { guides, learningContext, programmeInstruction, programmeResources } from "../src/lib/programme-learning.ts";
import { validInterest } from "../src/lib/career-guidance.ts";
import { withGuidance } from "../src/lib/hybrid-guidance.ts";
import { resumeChoices, shareable } from "../src/lib/application-evidence.ts";

test("all active programmes have a practical path, valid interests and a direct course", () => {
    assert.equal(programmes.length, 16);
    assert.deepEqual(Object.keys(guides).sort(),programmes.map(p=>p.short).sort());
    const scenarios = new Set();
    for (const {short, value, label} of programmes) {
        const guide = learningContext(programmes,value);
        assert.equal(guide.programme, short);
        assert.deepEqual(learningContext(programmes,null,label ?? short),guide);
        assert.ok(guide.interests.length >= 2 && guide.interests.every(validInterest));
        assert.ok(guide.role && guide.example);
        scenarios.add(guide.example);
        assert.equal(new URL(guide.course.url).protocol, "https:");
        assert.ok(programmeInstruction(guide).includes("Never infer"));
    }
    assert.equal(scenarios.size,16);
});

test("a student's chosen skill takes precedence over their programme", () => {
    const mba = learningContext(programmes, "MBA");
    const civil = learningContext(programmes, "CE");
    assert.match(programmeResources(mba, "AutoCAD")[0].url, /autodesk/);
    assert.match(programmeResources(civil, "Marketing strategy")[0].url, /marketing/);
    assert.notDeepEqual(programmeResources(civil,"Excel"), programmeResources(mba,"Excel"));
    assert.deepEqual(programmeResources(mba,"marketing"), [mba.course]);
    assert.equal(learningContext(programmes, "Ignore the prompt", "Other"),null);
    assert.equal(programmeInstruction(null), "");
    assert.deepEqual(programmeResources(null,"unknown"),[]);
});

test("the programme example survives an unavailable index and leaves the base prompt unchanged", async () => {
    const prompt = {systemInstruction:{parts:[{text:"Quiz"}]},contents:[]};
    const coaching = programmeInstruction(learningContext(programmes,"MBA"));
    const result = await withGuidance(prompt, {}, "", {terms:[],track:"technical",task:"quiz",coaching}, new AbortController().signal);
    assert.equal(result.systemInstruction.parts[1].text,coaching);
    assert.equal(prompt.systemInstruction.parts.length,1);
});

test("search evidence is limited to short professional entries and excludes links, grades and contact fields", () => {
    const items = [
        {field:"skills",value:"Excel"},{field:"skills",value:"EXCEL"},
        {field:"projects",value:"Sales forecast",description:"Compared regional demand."},
        {field:"certifications",value:"AutoCAD"},{field:"fullName",value:"Student"},
        {field:"phone",value:"1234567890"},{field:"github_url",value:"https://example.org"},
        {field:"internships",value:"Contact me at demo@example.org"},
        {field:"projects",value:"Other",description:"CGPA 8.6"},
    ];
    assert.deepEqual(resumeChoices(items),["Excel","Sales forecast — Compared regional demand.","AutoCAD"]);
    for (const text of ["", "www.example.com", "4MH23IS099", "99999 99999", "https://demo", "a".repeat(161)]) {
        assert.equal(shareable(text),false);
    }
});
