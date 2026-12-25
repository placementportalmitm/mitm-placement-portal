// Run once after staging-check.mjs. These five users and both drives must
// belong to the dedicated, synthetic staging cohort. No privileged API key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pdf from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";

const read = file => readFileSync("supabase/local-exports/phase6/" + file,"utf8").trim();
const accounts = JSON.parse(read("accounts.json"));
const [north,south] = JSON.parse(read("drives.json"));
const key = read("publishable.txt");
assert.ok(key.startsWith("sb_publishable_"));
const clients=[];
function ok({data,error}) {
    if (error) throw Error(error.code + " " + error.message);
    return data;
}
async function login(name) {
    const {email, password, id} = accounts[name];
    assert.equal(email,"recruvia-classroom-" + name + "@example.invalid");
    const db = createClient("https://anonuecqvezwckbrriap.supabase.co",key,
        {auth:{persistSession:false,autoRefreshToken:false}});
    const {user} = ok(await db.auth.signInWithPassword({email,password}));
    assert.equal(user.id,id);
    assert.equal(user.app_metadata.demo,"recruvia-classroom");
    clients.push(db);
    return db;
}
async function edit(db,id,values) {
    return db.from("applications").update(values).eq("id",id).select("id,status").single();
}
try {
    const [hr,other,student,held,incomplete] = await Promise.all(["north","south","ready","offer","missing"].map(login));
    for (const [db,id,name] of [[hr,north,"north"],[other,south,"south"]]) {
        const row = ok(await db.from("jobs").select("recruiter_id").eq("id",id).single());
        assert.equal(row.recruiter_id,accounts[name].id);
    }
    const rules = ok(await student.rpc("current_placement_rules").single());
    const apply = (db,name,job) => db.from("applications").insert({
        job_id:job,student_id:accounts[name].id,rules_version:rules.version,accepted_rules:rules.rules,
    }).select("id,rules_accepted_at").single();
    const blocked=await apply(incomplete,"missing",north);
    assert.ok(["PPC01","PJV01","PJE01"].includes(blocked.error?.code),"Expected an eligibility block");
    assert.equal((await apply(held,"offer",south)).error?.code,"PLO01");
    const old = ok(await held.from("placement_offers").select("id").eq("job_id",north).single());
    ok(await held.rpc("respond_to_placement_offer",{p_offer_id:old.id,p_accept:false}));
    assert.ok(ok(await apply(held,"offer",south)).rules_accepted_at);
    console.log("Incomplete profile blocked, pending lock enforced and decline allowed a new application");

    const pair = ok(await other.from("applications").select("id").eq("job_id",south)
        .eq("student_id",accounts.interview.id).single());
    const first = ok(await hr.from("applications").select("interview_at,interview_end_at")
        .eq("job_id",north).eq("student_id",accounts.interview.id).single());
    ok(await edit(other,pair.id,{status:"shortlisted"}));
    const slot = offset => ({status:"interviewing",interviewer_name:"South panel",interview_round:"Technical",
        interview_location:"Lab 2",interview_at:new Date(Date.parse(first.interview_at)+offset).toISOString(),
        interview_end_at:new Date(Date.parse(first.interview_end_at)+offset).toISOString()});
    assert.equal((await edit(other,pair.id,slot(0))).error?.code,"23P01");
    ok(await edit(other,pair.id,slot(3600000)));
    console.log("Two recruiters, shared student, overlapping interview rejected and later slot saved");

    const app=ok(await apply(student,"ready",north));
    assert.ok(app.rules_accepted_at);
    ok(await edit(hr,app.id,{status:"shortlisted"}));
    ok(await edit(hr,app.id,slot(7200000)));
    const seen=ok(await student.from("applications").select("status").eq("id",app.id).single());
    assert.equal(seen.status,"interviewing");
    pdf.addVirtualFileSystem(fonts);
    const letter=await pdf.createPdf({content:["STAGING SAMPLE / North Labs Demo","Demo ready - Analyst - 6 LPA"]}).getBuffer();
    const offer=ok(await hr.rpc("issue_placement_offer",{p_application_id:app.id,p_ctc:6,
        p_pdf:Buffer.from(letter).toString("base64"),p_expires_at:new Date(Date.now()+4*86400000).toISOString()}));
    assert.equal((await apply(student,"ready",south)).error?.code,"PLO01");
    ok(await student.rpc("respond_to_placement_offer",{p_offer_id:offer,p_accept:true}));
    assert.equal((await apply(student,"ready",south)).error?.code,"PLO01");
    assert.equal(ok(await student.from("students").select("is_placed").eq("id",accounts.ready.id).single()).is_placed,true);
    console.log("Rules timestamp, shortlist, interview, offer, acceptance and permanent application lock passed");
} finally { await Promise.all(clients.map(db=>db.auth.signOut({scope:"local"}))); }
