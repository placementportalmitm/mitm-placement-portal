// Requires only the guarded --portfolio fictional staging cohort.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { audience, newProject, previewPortfolio } from "../src/lib/portfolio.ts";

const {chromium}=createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH||"playwright");
const root="supabase/local-exports/phase6/";
const read=f=>readFileSync(root+f,"utf8").trim();
const accounts=JSON.parse(read("portfolio/accounts.json"));
const [drive]=JSON.parse(read("portfolio/drives.json"));
const project="https://anonuecqvezwckbrriap.supabase.co";
const local="http://127.0.0.1:3217";
const connect=()=>createClient(project,read("publishable.txt"),{auth:{persistSession:false,autoRefreshToken:false}});
const clients=[];
async function login(name){
    const {id,email,password}=accounts[name];
    assert.equal(email,"recruvia-classroom-"+name+"@example.invalid");
    const db=connect();
    const {data}=await db.auth.signInWithPassword({email,password});
    assert.ok(data.user?.id===id && data.user.app_metadata.demo==="recruvia-classroom","Use an isolated staging demo cohort");
    clients.push(db);
    return db;
}
const rpc=async(db,name,body)=>{
    const {data,error}=await db.rpc(name,body);
    assert.ok(!error,name+" "+error?.code+" "+error?.message);
    return data;
};
const owner=accounts.interview.id;
const body={p_student:owner};
const get=db=>rpc(db,"my_portfolio",body);
const revoke=db=>rpc(db,"stop_portfolio_sharing",body);
const save=(db,state,content,targets=[])=>db.rpc("save_portfolio",
    {...body,p_revision:state.revision,p_content:content,p_audience:targets});
const approved=(tpo,flag)=>rpc(tpo,"review_recruiter",{p_recruiter_id:accounts.north.id,p_approved:flag});
const errors=[];
let browser;
try{
    const [student,other,hr,south,tpo]=await Promise.all(["interview","ready","north","south","officer"].map(login));
    const state=await get(student);
    assert.equal(state.applications.length,2);
    const north=state.applications.find(a=>a.recipient===accounts.north.id);
    const share=audience([{...north,shared:true}]);
    const open=db=>rpc(db,"applicant_portfolio",{p_application:north.application});
    const ids=db=>rpc(db,"shared_portfolio_ids",{p_drive:drive});
    const clean={projects:[],skills:[],achievements:[]};
    const content={
        skills:[{title:"SQL",visible:true},{title:"Private skill",visible:false}],
        achievements:[{title:"Campus finalist",visible:true},{title:"Private award",visible:false}],
        projects:[{...newProject("Public project","Public details"),visible:true,showRepo:false,showDemo:true,
            repo:"https://github.com/example/secret",demo:"https://demo.example.org/"},
            {...newProject("Hidden project","Private details"),repo:"https://github.com/example/hidden",showRepo:true}],
    };
    const blocked=await connect().rpc("my_portfolio",body);
    assert.ok(blocked.error);
    for(const db of [other,hr,tpo]){
        assert.equal((await db.rpc("my_portfolio",body)).error?.code,"42501");
        assert.equal((await save(db,state,clean)).error?.code,"42501");
        assert.equal((await db.rpc("stop_portfolio_sharing",body)).error?.code,"42501");
    }
    for(const invalid of [{...content,arbitrary:"secret"},{...content,projects:[{...content.projects[0],demo:"javascript:alert(1)"}]},
        {...content,projects:[{...content.projects[0],repo:"https://github.com.evil.example/abc/d"}]},clean]){
        assert.equal((await save(student,state,invalid,share)).error?.code,"22023");
    }
    assert.equal((await save(student,state,content,[{...share[0],recipient:accounts.south.id}])).error?.code,"PVP02");
    assert.deepEqual(await get(student),state);
    const saved=await save(student,state,content,share);
    assert.ok(!saved.error,saved.error?.message);
    assert.equal((await save(student,state,clean)).error?.code,"PVP01");
    assert.deepEqual(await open(hr),previewPortfolio(content));
    assert.deepEqual(await ids(hr),[north.application]);
    assert.deepEqual(await ids(south),[]);
    for(const db of [other,student,south,tpo])assert.equal(await open(db),null);
    assert.equal(await rpc(south,"applicant_portfolio",{p_application:state.applications.find(a=>a.recipient===accounts.south.id).application}),null);
    console.log("Staging passed owner checks, invalid links, stale updates, recipient binding, rollback and exact field filtering.");
    await approved(tpo,false);
    try{assert.equal(await open(hr),null);}finally{await approved(tpo,true);}
    assert.equal(await open(hr),null);
    const empty=await save(student,await get(student),clean);
    assert.ok(!empty.error);
    console.log("Approval withdrawal and reapproval did not restore prior consent.");
    browser=await chromium.launch({channel:"chrome",headless:true});
    const button=(p,name)=>p.getByRole("button",{name,exact:true});
    const pageFor=async(name,role)=>{
        const p=await browser.newPage({viewport:{width:1440,height:990},serviceWorkers:"block"});
        p.setDefaultTimeout(12000);
        p.on("pageerror",e=>errors.push(e.name));
        const account=accounts[name];
        await p.route("**/*",r=>[local,project].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
        await p.goto(local+"/login");
        const email=p.getByLabel("Email address",{exact:true});
        await email.click();await email.fill(account.email);
        await p.locator("input[type=password]").fill(account.password);
        await button(p,"Log in").click();
        await p.waitForURL(local+"/"+role);
        return p;
    };
    const click=(p,name)=>button(p,name).click();
    const photo=async(p,name)=>{
        if(process.argv.includes("--screens"))await p.screenshot({path:root+"portfolio/"+name+".png"});
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"Overflow "+name);
    };
    const studentPage=await pageFor("interview","student");
    await click(studentPage,"Portfolio");
    await click(studentPage,"Add project");
    await studentPage.getByLabel("Project title").fill("Campus navigator");
    await studentPage.getByLabel("What you built").fill("Built a searchable map of accessible campus routes using React and SQL.");
    await studentPage.getByLabel("GitHub repository").fill("https://github.com/example/map");
    await studentPage.getByLabel("Live demo").fill("https://maps.example.org");
    await studentPage.getByLabel("Show project").check();
    await studentPage.getByLabel("Show demo").check();
    await studentPage.getByLabel("New skills").fill("React, SQL");
    await click(studentPage,"Add skills");
    await studentPage.getByLabel("SQL",{exact:true}).check();
    await studentPage.getByLabel("New achievement").fill("Campus innovation finalist");
    await click(studentPage,"Add achievement");
    await studentPage.getByRole("checkbox",{name:"Campus innovation finalist"}).check();
    await click(studentPage,"Save privately");
    await studentPage.getByText("Portfolio saved privately.").waitFor();
    assert.equal(await open(hr),null);
    await studentPage.reload();
    await studentPage.getByLabel("Show project").waitFor();
    assert.equal(await studentPage.getByLabel("Project title").inputValue(),"Campus navigator");
    await studentPage.getByLabel(/North Labs Demo/).check();
    await studentPage.evaluate(()=>scrollTo(0,0));
    await photo(studentPage,"desktop");
    await click(studentPage,"Preview as recruiter");
    const preview=studentPage.getByRole("dialog",{name:"Recruiter preview"});
    await preview.getByText("Campus navigator").waitFor();
    assert.equal(await preview.getByRole("link").count(),1);
    await click(preview,"Close portfolio");
    await click(studentPage,"Save and share");
    await studentPage.getByText("Portfolio saved and shared.").waitFor();
    assert.equal((await open(hr)).projects[0].repo,"");
    assert.deepEqual((await open(hr)).skills,["SQL"]);
    console.log("Private save, reload, student preview and selective publication passed.");
    const hrPage=await pageFor("north","hr");
    await hrPage.goto(local+"/hr#applicants/"+drive);
    await click(hrPage,"View portfolio");
    const panel=hrPage.getByRole("dialog",{name:"Student portfolio"});
    await panel.getByText("Campus navigator").waitFor();
    assert.equal(await panel.getByRole("link").count(),1);
    assert.equal(await panel.getByRole("link").getAttribute("href"),"https://maps.example.org/");
    await photo(hrPage,"showcase");
    for(const p of [hrPage,studentPage])await p.setViewportSize({width:375,height:812});
    await photo(hrPage,"recruiter-mobile");
    await studentPage.evaluate(()=>scrollTo(0,0));
    await photo(studentPage,"mobile");
    await click(studentPage,"Review sharing and save");
    assert.ok(await studentPage.getByRole("complementary",{name:"Recruiter access"}).evaluate(el=>el.getBoundingClientRect().top<innerHeight));
    await studentPage.getByLabel("Show repository").check();
    await studentPage.getByLabel("Show demo").uncheck();
    await click(studentPage,"Save and share");
    await studentPage.getByText("Portfolio saved and shared.").waitFor();
    const update=await open(hr);
    assert.equal(update.projects[0].repo,"https://github.com/example/map");
    assert.equal(update.projects[0].demo,"");
    await studentPage.getByLabel("Live demo").fill("invalid");
    await click(studentPage,"Stop all sharing");
    await studentPage.getByText(/Sharing stopped/).waitFor();
    assert.equal(await open(hr),null);
    await panel.getByText(/no longer shared/).waitFor({timeout:25000});
    assert.equal(await panel.getByRole("link").count(),0);
    assert.deepEqual(errors,[]);
    await revoke(student);
    console.log("Recruiter dialog, mobile, selective link updates and withdrawal with unfinished edits passed.");
    // Optional final, one-time check immediately before removing the demo cohort.
    if(process.argv.includes("--close")){
        const latest=await get(student);
        const target=latest.applications.find(a=>a.recipient===accounts.south.id);
        const granted=await save(student,latest,content,audience([{...target,shared:true}]));
        assert.ok(!granted.error);
        const readSouth=()=>rpc(south,"applicant_portfolio",{p_application:target.application});
        assert.deepEqual(await readSouth(),previewPortfolio(content));
        const closed=await south.from("applications").update({status:"rejected"})
            .eq("id",target.application).eq("student_id",owner).select("status").single();
        assert.equal(closed.data?.status,"rejected",closed.error?.message);
        assert.equal(await readSouth(),null);
        assert.ok(!(await get(student)).applications.some(r=>r.application===target.application));
        console.log("Closing the fictional application revoked access and removed it from the list.");
    }
}finally{
    await browser?.close();
    await Promise.all(clients.map(db=>db.auth.signOut({scope:"local"})));
}
