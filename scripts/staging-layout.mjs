// Uses only the synthetic signed-in pages created by staging-check.mjs.
import assert from "node:assert/strict";

const button=(p,name)=>p.getByRole("button",{name,exact:true});
const desktop={width:1360,height:950};
// Check the resting position, including after a resize or a keyboard shortcut.
async function checkHighlight(p, selector) {
    await p.waitForFunction(selector => {
        const nav = document.querySelector(selector);
        const selected = nav?.querySelector("button[aria-pressed=true]");
        const marker = nav?.querySelector(".rv-glide");
        if (!selected || !marker || !marker.offsetWidth) return false;
        const a = selected.getBoundingClientRect(), b = marker.getBoundingClientRect();
        return ["top", "left", "height", "width"].every(key => Math.abs(a[key] - b[key]) < 2);
    },selector,{timeout:4000});
}

export async function layoutTests(s,h,t,screen) {
    const overflows=[];
    async function check(p, name) {
        await p.locator("#workspace .rv-loading").first().waitFor({state:"hidden"});
        await screen(p,name);
        for(const width of [320,390,768,1024]) {
            await p.setViewportSize({width,height:844});
            await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
            if(width===390) await screen(p,name+"-mobile");
            const extra=await p.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
            if(extra>1) overflows.push({name,width,extra});
        }
        await p.setViewportSize(desktop);
    }
    await check(s,"overview");
    await checkHighlight(s,".rv-rail nav");
    const dock = s.getByRole("group",{name:"AI agents"});
    const wide = (await dock.boundingBox()).width;
    await button(dock,"Minimize AI agents").click();
    const expand = button(dock,"Expand AI agents");
    assert.ok(await expand.evaluate(el=>document.activeElement===el));
    await s.waitForFunction(w => document.querySelector(".rv-agents").offsetWidth < w/2,wide);
    await expand.click();
    await s.waitForFunction(w => Math.abs(document.querySelector(".rv-agents").offsetWidth-w)<2,wide);
    await s.emulateMedia({ reducedMotion:"reduce" });
    await button(s,"My profile").click();
    await button(s,"Edit Profile").waitFor();
    await checkHighlight(s,".rv-rail nav");
    assert.equal(await s.evaluate(()=>document.getAnimations().filter(a=>a.playState==="running").length),0);
    await s.emulateMedia({ reducedMotion:"no-preference" });
    await s.keyboard.press("Control+k");
    const find=s.getByRole("dialog",{name:"Portal navigation"});
    await find.getByLabel("Find a section").fill("campus");
    await find.getByLabel("Find a section").press("Enter");
    await button(s,"Apply Now").first().waitFor();
    await check(s,"drives");
    await button(s,"Apply Now").first().click();
    const rules=s.getByRole("dialog",{name:"Placement rules"});
    await rules.getByRole("checkbox").first().waitFor();
    assert.equal(await button(rules,"Accept and apply").isDisabled(),true);
    await rules.getByRole("checkbox").first().check();
    assert.equal(await rules.getByRole("progressbar").getAttribute("value"),"1");
    await screen(s,"rules");
    await button(rules,"Cancel").click();
    await s.setViewportSize({width:390,height:844});
    await checkHighlight(s,".rv-dock");
    await button(s,"AI agents").click();
    const picker=s.getByRole("dialog",{name:"AI preparation"});
    await button(picker,"Mock interview").click();
    await picker.getByText("No roles to practise yet").waitFor();
    await checkHighlight(s,".rv-tabs");
    await button(picker,"Skill gaps").click();
    await picker.getByText("North Labs Demo").first().waitFor();
    await screen(s,"agents-mobile");
    await picker.getByRole("button",{name:/North Labs Demo/}).first().click();
    const skillGap = s.getByRole("dialog",{name:"Skill gap analysis"});
    await skillGap.getByText(/North Labs Demo/).first().waitFor();
    await button(skillGap,"Close").click();
    const driveFilters = s.locator(".rv-filter-toggle");
    await driveFilters.click();
    await s.getByLabel("Eligibility & status").selectOption("closed");
    await s.getByText("0 of 2 drives").waitFor();
    await button(s,"Clear filters").click();
    await driveFilters.click();
    await button(s,"More sections").click();
    await button(find,"My profile").click();
    await button(s,"Edit Profile").waitFor();
    await check(s,"profile");
    await button(s,"My Applications").click();
    await s.getByText("No applications yet").waitFor();
    await check(s,"applications");
    await button(s,"Ask Recruvia").click();
    await s.getByRole("dialog",{name:"Ask Recruvia"}).waitFor();
    await s.keyboard.press("Escape");
    await button(t,"Student Directory").click();
    await button(t,"Review marks cards").first().waitFor();
    await check(t,"directory");
    await checkHighlight(t,".rv-rail nav");
    await button(t,"Placement analytics").click();
    await t.getByText("Offer outcomes",{exact:false}).first().waitFor();
    await check(t,"placement-analytics");
    await button(t,"Overview").click();
    const slice=t.locator(".rv-chart button").first();
    await slice.click();
    assert.equal(await slice.getAttribute("aria-pressed"),"true");
    await button(h,"Recruitment analytics").click();
    await h.getByRole("heading",{name:"Recruitment funnel"}).waitFor();
    await check(h,"recruitment-analytics");
    await checkHighlight(h,".rv-rail nav");
    await button(h,"Post a drive").click();
    await h.getByRole("heading",{name:"Post a Campus Drive"}).waitFor();
    await check(h,"new-drive");
    await button(h,"Campus Drives").click();
    await button(h,"View Applicants →").click();
    await h.getByText("Demo interview",{exact:true}).first().waitFor();
    await check(h,"applicants");
    await h.setViewportSize({width:390,height:844});
    await button(h,"Filters & AI discovery").click();
    const search = h.getByPlaceholder("Name, USN or skill");
    await search.fill("Demo offer");
    await h.getByText(/1 of 2 applicants/).first().waitFor();
    await button(h,"Clear filters").click();
    await button(h,"Hide search & filters").click();
    await h.setViewportSize(desktop);
    assert.deepEqual(overflows,[]);
    console.log("Navigation, rules, AI picker, analytics and four widths on nine screens passed.");
}
