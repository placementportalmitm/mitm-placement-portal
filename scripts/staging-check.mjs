// Run against a freshly seeded demo with the local staging server on 3217.
import { resumeImportChecks } from "./staging-resume-import.mjs";
import { accountChecks } from "./staging-accounts.mjs";
import { navigationTests } from "./staging-navigation.mjs";
import { layoutTests } from "./staging-layout.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { unzipSync, strFromU8 } from "fflate";
import { extractText } from "unpdf";
const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const dir = "supabase/local-exports/phase6/";
const accounts = JSON.parse(readFileSync(dir + "accounts.json","utf8"));
const origin = "http://127.0.0.1:3217";
const project = "anonuecqvezwckbrriap.supabase.co";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const btn = (p, name) => p.getByRole("button",{name,exact:true});
const screen = async (p, name) => {
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:dir + name + ".png", animations:"disabled"});
};
const errors = [];
async function mobile(p, file) {
    await p.setViewportSize({width:390,height:844});
    await p.evaluate(() => document.fonts.ready);
    await screen(p,file);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1), "Horizontal overflow on " + file);
    await p.setViewportSize({width:1360,height:950});
}
async function login(name, path) {
    const p = await browser.newPage({ viewport:{width:1360,height:950},serviceWorkers:"block" });
    p.setDefaultTimeout(25000);
    await p.route("**/*",r=>{
        const u = new URL(r.request().url());
        return u.origin===origin || u.hostname===project ? r.continue() : r.abort();
    });
    p.on("pageerror",e=>errors.push(e.name));
    await p.goto(origin+"/login");
    const email = p.getByLabel("Email address",{exact:true});
    await email.waitFor();
    assert.match(await p.title(), /Recruvia/);
    if (name==="ready") {
        await p.evaluate(()=>document.fonts.ready);
        await p.keyboard.press("Tab");
        assert.ok(await email.evaluate(el=>document.activeElement===el));
        await p.keyboard.press("Tab");
        assert.ok(await p.locator("input[type=password]").evaluate(el=>document.activeElement===el));
        await p.keyboard.press("Shift+Tab");
        await email.blur();
        await screen(p,"login");
        await mobile(p,"login-mobile");
        await p.getByRole("link",{name:"Register here"}).click();
        await p.getByRole("group",{name:"Account type"}).waitFor();
        assert.deepEqual(await p.getByRole("radio").evaluateAll(r=>r.map(x=>x.value)),["student","hr"]);
        await mobile(p,"registration-mobile");
        await p.getByRole("link",{name:"Log in here"}).click();
        await p.waitForURL(origin+"/login");
    }
    await email.click();
    await email.fill(accounts[name].email);
    await p.locator('input[type=password]').fill(accounts[name].password);
    await btn(p,"Log in").click();
    await p.waitForURL(origin+"/"+path);
    return p;
}
async function download(p, name, file) {
    const [link] = await Promise.all([p.waitForEvent("download"),btn(p,name).click()]);
    await link.saveAs(dir + file);
    return readFileSync(dir + file);
}
function workbook(buffer) {
    const zip = unzipSync(buffer);
    return Object.entries(zip).filter(([key])=>key.endsWith(".xml")).map(([,data])=>strFromU8(data)).join(" ");
}
try {
    const [t,s,h]=await Promise.all([login("officer","tpo"),login("ready","student"),login("north","hr")]);
    await navigationTests(s,h,t);
    await resumeImportChecks(s);
    await s.goto(origin+"/tpo");
    await s.waitForURL(origin+"/student");
    await btn(s,"Explore drives").waitFor();
    await screen(s,"student-home");
    await mobile(s,"student-mobile");
    await btn(t,"Placement support").waitFor();
    await screen(t,"officer-home");
    await mobile(t,"officer-mobile");
    await btn(h,"View Applicants →").waitFor();
    await screen(h,"recruiter-home");
    await mobile(h,"recruiter-mobile");
    console.log("Registration roles, student redirect and mobile dashboards passed");
    await layoutTests(s,h,t,screen);
    await btn(s,"Overview").click();
    await h.getByText("Demo interview",{exact:true}).first().waitFor();
    await h.getByText("Demo offer",{exact:true}).first().waitFor();
    assert.equal(await btn(h,"Placement support").count(),0);
    await screen(h,"hr-applicants");
    console.log("Recruiter sees assigned applicants");
    await btn(t,"Student Directory").click();
    const row = t.getByRole("row").filter({hasText:"Demo review"});
    await btn(row,"Review marks cards").click();
    const dialog=t.getByRole("dialog");
    await dialog.getByText("Mismatch",{exact:true}).waitFor();
    await dialog.getByText("Matches",{exact:true}).nth(1).waitFor();
    await screen(t,"marks-check");
    await btn(dialog,"Close").click();
    console.log("TPO review found one incorrect mark and two matching marks");
    await btn(t,"Placement support").click();
    await btn(s,"Placement support").click();
    const panel=s.locator("#placement-support");
    await panel.getByText("Get help with a missing skill").click();
    await panel.getByRole("combobox").first().selectOption({label:"North Labs Demo · Analyst"});
    await panel.getByRole("combobox").last().selectOption({label:"Git"});
    await btn(panel,"Share skill and request help").click();
    await btn(panel,"Withdraw request").waitFor();
    await panel.scrollIntoViewIfNeeded();
    await screen(s,"student-support");
    await btn(t,"Refresh support").click();
    const queue=t.getByRole("region",{name:"Placement support",exact:true});
    await queue.getByText("Skill help · open",{exact:true}).waitFor();
    await queue.getByLabel("Graduating batch").selectOption({label:"Batch 27"});
    await queue.getByText("Refreshing…",{exact:true}).waitFor({state:"hidden"});
    await t.waitForFunction(()=>document.querySelectorAll("button:disabled").length===0 ||
        [...document.querySelectorAll("button:enabled")].some(el=>el.textContent.trim()==="Export Excel"));
    await screen(t,"tpo-support");
    const xlsx=workbook(await download(t,"Export Excel","support.xlsx"));
    assert.match(xlsx,/Demo ready/);
    assert.match(xlsx,/Skill help/);
    assert.doesNotMatch(xlsx,/You requested help/);
    console.log("Student consent, TPO queue and filtered workbook passed");
    const card=queue.locator("article").filter({hasText:"Skill help"});
    await btn(card,"Review").click();
    await btn(card,"Send reminder now").click();
    await queue.getByText("Inbox reminder sent",{exact:true}).waitFor();
    await btn(card,"Review").click();
    assert.equal(await btn(card,"Send reminder now").count(),0);
    await btn(card,"History").click();
    await card.getByText(/Inbox reminder sent/).waitFor();
    await btn(panel,"Withdraw request").click();
    await panel.getByText("Request withdrawn.").waitFor();
    await btn(t,"Refresh support").click();
    await card.waitFor({state:"detached"});
    console.log("Single reminder, staff history and withdrawal passed");
    await t.setViewportSize({width:390,height:844});
    await queue.scrollIntoViewIfNeeded();
    await screen(t,"support-mobile");
    assert.ok(await queue.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await t.setViewportSize({width:1360,height:950});
    await btn(t,"Placement reports").click();
    const pdf=await download(t,"Download PDF","placement.pdf");
    const report=(await extractText(new Uint8Array(pdf),{mergePages:true})).text;
    const xl=workbook(await download(t,"Download Excel","placement.xlsx"));
    for (const name of ["ready","interview","offer","review","missing"]) {
        assert.ok(report.includes("Demo "+name) && xl.includes("Demo "+name), "Missing demo record "+name);
    }
    const offer = await login("offer","student");
    await offer.getByText(/New applications are paused while your offer is pending/).waitFor();
    await btn(offer,"Decline").waitFor();
    await btn(offer,"Accept").waitFor();
    assert.equal(await btn(offer,"Apply Now").count(),0);
    await screen(offer,"offer-hold");
    for (const action of ["Accept","Decline"]) {
        await btn(offer,action).click();
        const decision=offer.getByRole("dialog",{name:action+" this offer?"});
        await btn(decision,"Cancel").click();
        await decision.waitFor({state:"hidden"});
        await btn(offer,action).waitFor();
    }
    console.log("Offer response options and application hold passed");
    await t.goto(origin+"/tpo");
    await s.goto(origin+"/student");
    await accountChecks(t,s);
    assert.deepEqual(errors,[]);
    console.log("Mobile support and five-student placement PDF/Excel reconciliation passed");
} finally { await browser.close(); }
