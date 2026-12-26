import test from "node:test";
import assert from "node:assert/strict";
import { extractResume, draftFromForm, mergeResume, alreadyListed } from "../src/lib/resume-import.ts";
import { skillKey } from "../src/lib/skill-matching.ts";
import { parseProfileLink } from "../src/lib/professional-profile.ts";

const rules = {skillKey, parseProfileLink};
const sample = [
    "Riya Rao\n+91 98765 43210 | riya@example.invalid\ngithub.com/riya\nhttps://www.linkedin.com/in/riya\nPortfolio: https://riya.example.org\nEducation\nUSN 4MH23IS001\nSemester 7\nCGPA 9.5\nTECHNICAL SKILLS\nPython · Excel · React.js\nTools: Git, SQL, Python\nINTERNSHIPS\nFinance intern — Created financial models",
    "Academic Projects\nConcrete study — Compared building materials\nCertifications\n• SQL Foundation\nAchievements\nDesign prize\nLanguages: English, Kannada\nReferences\nOther Person\n9876543210",
];
const rows = extractResume(sample);
const values = field => rows.filter(row => row.field === field).map(row=>row.value);
const draft = () => {
    const form = new FormData();
    for (const [name, value] of Object.entries({
        fullName:"Original Name", phone:"9123456789", skills:"React, Git", languages:"Hindi",
        projects_title:"Unfinished", projects_description:"Unsaved note", github_url:"https://github.com/old",
        certifications:"Certificate 1\nCertificate 2", achievements:"One\nTwo",
    })) form.set(name, value);
    return draftFromForm(form);
};

test("résumé extracts named sections, contact details, links and pages without academic or account fields", () => {
    assert.deepEqual(values("skills"), ["Python","Excel","React.js","Git","SQL"]);
    assert.deepEqual(values("phone"),["9876543210"]);
    assert.deepEqual(values("fullName"),["Riya Rao"]);
    assert.deepEqual(values("github_url"),["https://github.com/riya"]);
    assert.deepEqual(values("linkedin_url"),["https://www.linkedin.com/in/riya"]);
    assert.deepEqual(values("portfolio_url"),["https://riya.example.org"]);
    assert.deepEqual(values("internships"),["Finance intern"]);
    assert.equal(rows.find(r=>r.field==="projects").page,2);
    assert.deepEqual(values("languages"),["English","Kannada"]);
    assert.deepEqual(values("achievements"),["Design prize"]);
    assert.deepEqual(values("certifications"),["SQL Foundation"]);
    assert.doesNotMatch(JSON.stringify(rows), /4MH|semester|CGPA|@|9\.5|Other Person/i);
});

test("no selections are a no-op and confirmed entries append without overwriting unsaved work", () => {
    const base = draft();
    assert.deepEqual(mergeResume(base, [], rules),base);
    const approved = rows.filter(r=>["skills","languages","projects"].includes(r.field));
    const result = mergeResume(base, approved, rules);
    assert.equal(result.skills,"React, Git, Python, Excel, SQL");
    assert.deepEqual(result.professional.languages,["Hindi","English","Kannada"]);
    assert.deepEqual(result.professional.projects,[
        {title:"Unfinished",description:"Unsaved note"},
        {title:"Concrete study",description:"Compared building materials"},
    ]);
    assert.equal(result.professional.github_url,base.professional.github_url);
    assert.equal(result.fullName,base.fullName);
    assert.equal(result.phone,base.phone);
    assert.deepEqual(base,draft());
    assert.deepEqual(mergeResume(result, approved, rules),result);
    assert.ok(alreadyListed(result,{field:"skills",value:"ReactJS"},rules));
});

test("only explicit edits replace single fields and invalid input does not change the original", () => {
    const base = draft();
    const checked = [{field:"fullName",value:"Edited Name"},{field:"github_url",value:"https://github.com/new"}];
    assert.equal(mergeResume(base,checked,rules).fullName,"Edited Name");
    for(const item of [{field:"phone",value:"123"},{field:"github_url",value:"https://example.org/me"},
        {field:"languages",value:"a".repeat(301)},{field:"projects",value:"b".repeat(121)},
        {field:"skills",value:"   "},{field:"achievements",value:"x".repeat(2001)}]) {
        assert.throws(()=>mergeResume(base,[...checked,item],rules));
        assert.deepEqual(base,draft());
    }
});

test("missing text, references, job objectives and academic headings never turn into skill evidence", () => {
    assert.deepEqual(extractResume([""]),[]);
    assert.deepEqual(extractResume(["Summary\nInterested in Python and SQL\nEducation\nCGPA: 9.8"]),[]);
    const terms = extractResume(["Skills: C++, C#, .NET, Power BI\nEducation\nCivil Engineering\nUSN 4MH23IS012"]);
    assert.deepEqual(terms.map(s=>s.value),["C++","C#",".NET","Power BI"]);
});

test("programming and spoken languages are separated in skills sections", () => {
    const rows = extractResume(["Skill Set\nLanguages: C++, Python\nFrameworks: React\nLanguages: English, Kannada"]);
    assert.deepEqual(rows.map(x => [x.field, x.value]), [
        ["skills", "C++"], ["skills", "Python"], ["skills", "React"], ["languages", "English"], ["languages", "Kannada"],
    ]);
});

test("Recruvia letter-spaced headings work and referee contacts stay out of the draft", () => {
    const items = extractResume(["T E C H N I C A L S K I L L S\nSQL · Excel\nP R O J E C T S\nAudit — Reviewed expenses\nC E R T I F I C AT I O N S\nExcel Basics\nReferences\n9123456789 | github.com/reference"]);
    assert.deepEqual(items.map(x=>x.value), ["SQL", "Excel", "Audit", "Excel Basics"]);
    assert.equal(items[2].description, "Reviewed expenses");
});
