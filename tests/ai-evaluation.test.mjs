import test from "node:test";
import assert from "node:assert/strict";
import { profiles, queries } from "../scripts/ai-evaluation/cases.mjs";
import { evaluate, position, score } from "../scripts/ai-evaluation/metrics.mjs";
import { discoveryCounts } from "../src/lib/candidate-discovery.ts";
import { descriptionKeywords, parseSkills, matchResumeTerms, scoringKeywords } from "../src/lib/skill-matching.ts";
import { scoreResume, resumeChecks, resumeBody } from "../src/lib/resume-analysis.ts";

test("benchmark covers independent prompts, no-match cases and confirmed evidence",()=>{
    assert.equal(new Set(queries.map(q=>q.text)).size,queries.length);
    assert.deepEqual(new Set(queries.filter(q=>q.group==="challenge" && q.expected).map(q=>q.expected)),new Set(Object.keys(profiles)));
    assert.ok(queries.filter(q=>!q.expected).length>=8);
    for (const q of queries.filter(q=>q.group==="evidence")) assert.ok(profiles[q.expected][1]);
});

test("a tied top result cannot inflate measured quality",()=>{
    const hits=[["web",1,null],["api",null,1]];
    assert.equal(score(hits[0],"hybrid"),score(hits[1],"hybrid"));
    assert.equal(position(hits,"web","hybrid"),2);
    assert.equal(position(hits,"web","semantic"),null);
    assert.equal(position(hits,"api","semantic"),1);
    const row={id:1,hits,profiles:16,indexed:16};
    assert.throws(()=>evaluate([row,row],"hybrid",queries.slice(0,2)));
    assert.throws(()=>evaluate([{...row,indexed:0}],"hybrid",[queries[0]]));
    assert.throws(()=>evaluate([{...row,hits:[hits[0],["api",2,1]]}],"hybrid",[queries[0]]));
    assert.equal(evaluate([{...row,id:2}],"keyword",[{id:2,expected:null}]).empty,0);
});

test("HR signal summaries keep semantic neighbours distinct from keyword matches",()=>{
    assert.deepEqual(discoveryCounts([{fts_rank:1,semantic_rank:2},{fts_rank:2,semantic_rank:null},{fts_rank:null,semantic_rank:1}]),
        {both:1,keywords:1,related:1});
    assert.deepEqual(discoveryCounts([]),{both:0,keywords:0,related:0});
});

test("short forms and punctuation work across departments without credit for substrings",()=>{
    assert.deepEqual(parseSkills("Auto CAD, AutoCAD, ML, machine learning, PowerBI, Power BI, K8s, Kubernetes"),["Auto CAD","ML","PowerBI","K8s"]);
    assert.deepEqual(matchResumeTerms("AutoCAD, Kubernetes, Power BI, ML, scikit-learn",["Auto CAD","K8s","PowerBI","machine learning","sklearn"]).missing,[]);
    assert.deepEqual(matchResumeTerms("JavaScript, C++, Next.js, PostgreSQL, claims",["Java","C","JS","SQL","AI"]).matched,["JS"]);
    assert.deepEqual(matchResumeTerms("Next.js, Vue.js, Node.js",["JS"]).matched,[]);
});

test("same posted skills and same PDF give identical points with and without generated coaching",()=>{
    const role="Use Power BI, SQL, market research and Excel for budgeting.";
    const skills=["PowerBI","SQL"];
    const terms=scoringKeywords(role,skills);
    assert.deepEqual(terms,["Excel","budgeting","market research"]);
    const pdf="MBA · Projects · Skills · SQL · Excel · example@school.invalid";
    const text=resumeBody(pdf);
    const required=matchResumeTerms(text,skills);
    const extras=matchResumeTerms(text,terms);
    const report=scoreResume(required,extras,resumeChecks(pdf),[]);
    const advice=scoreResume(required,extras,resumeChecks(pdf),[{title:"Another suggestion"}]);
    assert.equal(report.score,57);
    assert.deepEqual(report.breakdown,advice.breakdown);
    assert.deepEqual(descriptionKeywords(role,[...skills,...terms],["SQL","Power BI","budgeting","Java"]),[]);
    assert.deepEqual(scoringKeywords("Develop with TypeScript, JavaScript, PostgreSQL and Next.js",["JavaScript","TypeScript"]),["Next.js","PostgreSQL"]);
});
