// Run after node scripts/staging-demo.mjs build --voice with fictional classroom accounts.
// Browser network requests are restricted to loopback and the staging Supabase host.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium }=createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH||"playwright");
const root="supabase/local-exports/phase6/";
const users=JSON.parse(readFileSync(root+"voice/accounts.json","utf8"));
const staging="https://anonuecqvezwckbrriap.supabase.co";
const origin="http://127.0.0.1:3224";
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port","3224"],{
    windowsHide:true, stdio:["ignore","pipe","inherit"],
    env:{...process.env, NEXT_PUBLIC_SUPABASE_URL:staging,
        NEXT_PUBLIC_SUPABASE_ANON_KEY:readFileSync(root+"publishable.txt","utf8").trim(),
        AI_OPERATIONS_KEY:"",GEMINI_API_KEY:""}
});
let browser;
const errors=[];
const btn=(p,name)=>p.getByRole("button",{name,exact:typeof name==="string"});
const tab=(p,name)=>btn(p.getByRole("group",{name:"Alumni sections"}),new RegExp("^"+name));
const check=async p=>{
    await p.locator("section[aria-busy=false]").filter({has:p.getByRole("group",{name:"Alumni sections"})}).waitFor();
    assert.equal(await p.locator("#workspace [role=alert]").count(),0);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Mobile overflow");
};
async function open(key,role,width){
    const person=users[key];
    assert.equal(person.email,"recruvia-classroom-"+key+"@example.invalid");
    const p=await browser.newPage({serviceWorkers:"block",viewport:{width,height:860}});
    p.setDefaultTimeout(15000);
    p.on("pageerror",err=>errors.push(err.name));
    await p.route("**/*",route=>[origin,staging].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
    await p.goto(origin+"/login");
    const email=p.getByLabel("Email address",{exact:true});
    await email.click();await email.fill(person.email);
    await p.locator("input[type=password]").fill(person.password);
    await btn(p,"Log in").click();
    await p.waitForURL(origin+"/"+role);
    const label=role==="student"?"Alumni network":"Alumni moderation";
    if(width<700){
        await btn(p,"More sections").click();
        await btn(p.getByRole("dialog",{name:"Portal navigation"}),label).click();
    }else await btn(p,label).first().click();
    await p.waitForURL(origin+"/"+role+"#alumni");
    await check(p);
    return p;
}
const fill=async(p,data)=>{for(const [key,value] of Object.entries(data))await p.locator('[name="'+key+'"]').fill(value)};
const wait=async(p,action)=>{
    const result=p.waitForResponse(r=>r.url()===staging+"/rest/v1/rpc/alumni_change"&&r.request().method()==="POST");
    await action();
    const res=await result;
    if(!res.ok())throw Error("Alumni RPC "+res.status()+" "+(await res.json()).code);
    await p.getByRole("status").filter({hasText:/Changes saved|Submitted for|Request sent/}).waitFor();
    await check(p);
};
const save=(p,label)=>wait(p,()=>btn(p,label).click());
const refresh=async p=>{
    const res=p.waitForResponse(r=>r.url()===staging+"/rest/v1/rpc/alumni_home"&&r.request().method()==="POST");
    await btn(p,"Refresh").click();await res;await check(p);
};
const company="North Labs Demo";
try{
    await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error("Could not start local preview")),15000);
        server.once("exit",()=>{clearTimeout(timer);reject(Error("Local server stopped"))});
        server.stdout.on("data",b=>{if(b.toString().includes("Ready in")){clearTimeout(timer);resolve()}});
    });
    browser=await chromium.launch({channel:"chrome",headless:true});
    const mentor=await open("ready","student",1360);
    const student=await open("interview","student",375);
    const staff=await open("officer","tpo",1360);
    console.log("PASS staging logins and alumni navigation");
    await tab(mentor,"Mentor profile").click();
    if(await mentor.getByText("Your mentor profile",{exact:true}).isVisible()&&await mentor.getByText("Edit and resubmit",{exact:false}).count()){
        throw Error("Use an unused ready fixture. Keep existing applications and stories intact.");
    }
    await fill(mentor,{company,position:"Data analyst",bio:"I help new graduates prepare for analyst interviews using SQL and practical case studies."});
    await mentor.getByRole("checkbox",{name:/I have graduated/}).check();
    await save(mentor,"Submit for verification");
    await refresh(student);
    await student.getByText("No mentors available yet").waitFor();
    await refresh(staff);
    const review=staff.locator("article").filter({hasText:company});
    await review.getByRole("checkbox").check();
    await wait(staff,()=>btn(review,"Verify mentor").click());
    console.log("PASS profile hidden until TPO verification");
    await refresh(mentor);
    await fill(mentor,{rounds:"A SQL exercise on missing rows, then a case discussion about dashboard quality and a team interview.",
        advice:"Build two small tables and test inner and left joins. Explain how you would check duplicates and missing rows."});
    await save(mentor,"Submit story for review");
    await tab(student,"Placement stories").click();await refresh(student);
    await student.getByText("No published stories yet").waitFor();
    await tab(staff,"Story reviews").click();await refresh(staff);
    await review.getByRole("checkbox").check();
    await wait(staff,()=>btn(review,"Publish story").click());
    await refresh(student);
    await student.getByLabel("Search alumni").fill("north sql");
    await student.getByText(/Build two small tables/).waitFor();await check(student);
    await student.getByLabel("Search alumni").fill("unmatched");
    await student.getByText("No matching results").waitFor();
    await btn(student,"Clear filters").click();
    await btn(student,"View mentor").click();
    console.log("PASS story moderation, company/topic search and preparation tips on mobile");
    await student.getByText("Request mentorship",{exact:true}).click();
    await fill(student,{topic:"SQL joins",question:"Can you suggest an exercise for matching incomplete tables?"});
    await save(student,"Send request");
    await tab(mentor,"My requests").click();await refresh(mentor);
    await save(mentor,"Accept request");
    await fill(mentor,{body:"Try a left join with one missing order and check the result."});
    await save(mentor,"Send reply");
    await refresh(student);await student.getByText(/Try a left join/).waitFor();
    await fill(student,{body:"Thanks, I will test for duplicate keys too."});
    await save(student,"Send reply");
    await refresh(mentor);await mentor.getByText(/Thanks, I will/).waitFor();
    await student.getByText("End mentorship").click();
    await save(student,"Close conversation for both of us");
    await refresh(mentor);await mentor.getByText("closed",{exact:true}).waitFor();
    await staff.setViewportSize({width:375,height:800});await check(staff);
    await student.goBack();await student.waitForURL(origin+"/student");
    await student.goForward();await student.waitForURL(origin+"/student#alumni");
    await check(student);
    assert.deepEqual(errors,[]);
    console.log("PASS request, acceptance, private replies, closure, mobile layouts and back/forward");
} finally {await browser?.close(); server.kill()}
