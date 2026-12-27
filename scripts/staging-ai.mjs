// Optional provider checks on the staging build. Uses synthetic prompts and quota.
// No real student content. Run before staging-cycle and after seeding the demo.
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = name => readFileSync("supabase/local-exports/phase6/"+name,"utf8").trim();
const accounts = JSON.parse(read("accounts.json"));
const [job] = JSON.parse(read("drives.json"));
const sessions = [];
async function login(name) {
    const account = accounts[name];
    assert.equal(account.email,"recruvia-classroom-"+name+"@example.invalid");
    const db = createClient("https://anonuecqvezwckbrriap.supabase.co",read("publishable.txt"),
        {auth:{persistSession:false,autoRefreshToken:false}});
    const {data} = await db.auth.signInWithPassword({email:account.email,password:account.password});
    assert.ok(data.user?.id === account.id && data.user?.app_metadata.demo === "recruvia-classroom");
    sessions.push(db);
    return {db,token:data.session.access_token};
}

async function run(who,path,input,validate) {
    const start = performance.now();
    const res = await fetch("http://127.0.0.1:3217/api/"+path, {
        method:"POST",redirect:"error",signal:AbortSignal.timeout(60000),
        headers:{ Authorization:"Bearer "+who.token,"Content-Type":"application/json" },
        body:JSON.stringify(input),
    });
    const body = await res.json();
    const ok = res.ok && !!validate(body);
    console.log(path,res.status,Math.round(performance.now()-start)+" ms",ok?"passed":"review needed");
    if (!ok) process.exitCode = 1;
    return ok ? body : null;
}
try {
    const student = await login("interview");
    const hr = await login("north");
    const db = student.db;
    const {data:app} = await db.from("applications").select("id").eq("job_id",job).single();
    assert.ok(app?.id);
    await run(hr,"job-description",{title:"Data Analyst",requirements:"Python, SQL, data quality and dashboards"},
        r => r.draft?.requiredSkills?.length && r.draft.responsibilities.length);
    await run(student,"mock-interview",{action:"start",application:app.id,track:"technical"},
        r => r.session?.questions?.length===3);
    await run(student,"ask-recruvia",{question:"Can I apply for another drive after accepting an offer?"},
        r => r.sources?.length && r.sources.every(s=>s.rule));
    const {data:state} = await db.rpc("student_skill_plan",{p_action:"read",p_job:job});
    assert.ok(state?.revision && state.required.includes("Git"));
    await run(student,"skill-plan",{job,id:state.id,revision:state.revision,days:7,minutes:30,notesIndex:state.required.indexOf("Git")},
        r => r.notes?.takeaways?.length && r.notes?.exercise);
    await run(student,"resume-analysis",{job},r => r.report?.suggestions?.length===3);
    const {data:career} = await db.rpc("student_career_guidance",{p_action:"read"});
    assert.ok(career?.skillsVersion);
    await run(student,"career-guidance",{revision:career.revision,skillsVersion:career.skillsVersion,
        interests:["Data analysis","Building apps"],weeks:8,hours:5},r=>!!r.state?.revision);
} finally {
    await Promise.all(sessions.map(s=>s.auth.signOut({scope:"local"})));
}
