import { readFileSync, writeFileSync } from "node:fs";
import { profiles, queries } from "./cases.mjs";
import { evaluate } from "./metrics.mjs";
import assert from "node:assert/strict";

const [file, review] = process.argv.slice(2);
if (!file) throw Error("Pass a JSON result export or --review to create a blind worksheet.");
if (file==="--review") {
    const sheet = {
        instructions:"Use only the fictional evidence. Replace each ? with the single strongest profile ID or null if none fits. Do not include real applicant information.",
        profiles, labels:queries.map(({id,text})=>({id,text,target:"?"})),
    };
    writeFileSync("supabase/local-exports/phase6/review.json",JSON.stringify(sheet,null,2),{flag:"wx"});
} else {
    const rows = JSON.parse(readFileSync(file,"utf8").replace(/^\uFEFF/,""));
    let cases=queries;
    if(review) {
        const sheet=JSON.parse(readFileSync(review,"utf8"));
        assert.deepEqual(sheet.profiles,profiles);
        assert.equal(sheet.labels.length,queries.length);
        cases=queries.map((q,i)=>{
            const {id,text,target}=sheet.labels[i];
            assert.ok(id===q.id && text===q.text && (target===null || Object.hasOwn(profiles,target)), "Incomplete review");
            return {...q,expected:target};
        });
    }
    console.log(review ? "Reviewer labels supplied" : "Synthetic reference labels only");
    for(const group of ["all","challenge"]) {
        const subset=cases.filter(q=>group==="all" || q.group===group);
        console.log(group);
        for(const method of ["keyword","semantic","hybrid"]) {
            console.log(JSON.stringify(evaluate(rows.filter(row=>subset.some(q=>q.id===row.id)),method,subset)));
        }
    }
}
