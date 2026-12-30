// Use an isolated --operations staging cohort. No live destination or real user data.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const root = "supabase/local-exports/phase6/";
const dir = root+"operations/";
const { ready, officer } = JSON.parse(readFileSync(dir+"accounts.json","utf8"));
const project = "anonuecqvezwckbrriap.supabase.co";
const local = "http://127.0.0.1:3217";
async function auth({ email, password, id }) {
    assert.ok(/^recruvia-classroom-.*@example\.invalid$/.test(email));
    const db = createClient("https://"+project,readFileSync(root+"publishable.txt","utf8").trim(),
        { auth: { persistSession:false, autoRefreshToken:false } });
    const { data } = await db.auth.signInWithPassword({ email,password });
    assert.ok(data.user?.id===id && data.user.app_metadata.demo==="recruvia-classroom");
    return { db,token:data.session.access_token };
}
const [student,tpo] = await Promise.all([auth(ready),auth(officer)]);
const dashboard = async () => {
    const { data,error } = await tpo.db.rpc("ai_operations");
    assert.ok(!error && data?.configured, "Connect staging metering");
    return data;
};
assert.ok((await student.db.rpc("ai_operations")).error);
const before = await dashboard();
assert.equal(before.settings.paused.length,0);
async function post(path,body){
    return fetch(local+"/api/"+path,{method:"POST",headers:{Authorization:"Bearer "+student.token,"Content-Type":"application/json"},
        redirect:"error",body:JSON.stringify(body),signal:AbortSignal.timeout(38000)});
}
const embed = () => post("embed",{text:"Fictional graduate analyst with SQL and Python experience"});
assert.ok((await embed()).ok);
assert.ok((await embed()).ok);
if (!before.rows.some(row=>row.feature==="policy"&&row.output_tokens>0)) {
    const question = await post("ask-recruvia",{question:"Can I apply for a new drive after accepting a placement offer?"});
    assert.ok(question.ok && (await question.json()).sources.length);
}
let data;
for(let i=0;i<15;i++){
    data=await dashboard();
    if(data.rows.some(r=>r.feature==="matching"&&r.hits&&r.saved>0) && data.rows.some(r=>r.feature==="policy"&&r.output_tokens>0)) break;
    await wait(400);
}
assert.ok(data.rows.some(r=>r.feature==="matching"&&r.hits&&r.saved>0),"Missing cached savings");
assert.ok(data.rows.some(r=>r.feature==="policy"&&r.output_tokens>0),"Missing generation counts");
console.log("Authenticated reporting verified", data.rows.map(r=>[r.feature,r.attempts,r.hits,r.input_tokens,r.output_tokens,r.approx_tokens]));
const browser=await chromium.launch({channel:"chrome",headless:true});
const errors=[];
const btn=(p,name)=>p.getByRole("button",{name,exact:true});
async function login(who,role){
    const p=await browser.newPage({viewport:{width:1410,height:980},serviceWorkers:"block"});
    p.setDefaultTimeout(15000);
    p.on("pageerror",e=>errors.push(e.name));
    await p.route("**/*",r=>{
        const u=new URL(r.request().url());
        return u.origin===local||u.hostname===project?r.continue():r.abort();
    });
    await p.goto(local+"/login");
    const email=p.getByLabel("Email address",{exact:true});
    await email.click();
    await email.fill(who.email);
    await p.locator("input[type=password]").fill(who.password);
    await btn(p,"Log in").click();
    await p.waitForURL(local+"/"+role);
    return p;
}
async function capture(p,name){
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:dir+name+".png",animations:"disabled"});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
}
try {
    const p=await login(ready,"student");
    const vote=btn(p,"Ask Recruvia · Helpful");
    await vote.waitFor();
    if(await vote.getAttribute("aria-pressed")!=="true") {
        await vote.click();
        await p.getByText("Thanks for rating Ask Recruvia.",{exact:true}).waitFor();
    }
    assert.ok((await dashboard()).rows.some(r=>r.feature==="policy"&&r.helpful===1));
    await p.close();
    console.log("Student rating reflected in TPO summary");
    const admin=await login(officer,"tpo");
    await btn(admin,"AI Operations").first().click();
    await admin.getByText("Provider calls",{exact:true}).waitFor();
    await capture(admin,"dashboard");
    await btn(admin,"Today").click();
    await btn(admin,"Cost").click();
    await admin.setViewportSize({width:360,height:820});
    await capture(admin,"dashboard-mobile");
    await btn(admin,"Controls").click();
    await admin.getByLabel("Daily alert (USD)").fill("0.0001");
    await btn(admin,"Save limits & alerts").click();
    await admin.getByText("Usage limits and alerts saved.").waitFor();
    assert.equal((await dashboard()).settings.day_usd,0.0001);
    if((await dashboard()).current.day>=0.00008) await admin.getByText(/Daily spending alert/).waitFor();
    await capture(admin,"controls-mobile");
    await btn(admin,"Pause Application matching").click();
    await btn(admin,"Confirm pause").click();
    await btn(admin,"Resume Application matching").waitFor();
    const blocked=await embed();
    assert.equal(blocked.status,503);
    assert.match((await blocked.json()).error,/paused/);
    await btn(admin,"Resume Application matching").click();
    await btn(admin,"Confirm resume").click();
    await btn(admin,"Pause Application matching").waitFor();
    assert.equal((await embed()).status,200);
    await admin.reload();
    await admin.getByText("Provider calls",{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log("Mobile & desktop, budget, warm cache pause, resume and hash reload passed");
} finally {
    await browser.close();
    let current=await dashboard();
    for(const feature of current.settings.paused){
        assert.equal(feature,"matching");
        const reset=await tpo.db.rpc("ai_operations",{p_revision:current.settings.revision,p_change:{feature,paused:false}});
        assert.ok(!reset.error);
        current=reset.data;
    }
    const {minute_limit,day_limit,parallel_limit,day_usd,month_usd,inr_rate}=before.settings;
    if(current.settings.day_usd!==day_usd){
        const reset=await tpo.db.rpc("ai_operations",{p_revision:current.settings.revision,
            p_change:{minute_limit,day_limit,parallel_limit,day_usd,month_usd,inr_rate}});
        assert.ok(!reset.error);
    }
}
