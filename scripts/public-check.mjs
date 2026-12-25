// Read-only check. This creates a new signed-out browser context, with no saved sessions.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const origins = { staging:"http://127.0.0.1:3217", live:"https://mitm-placement-portal.vercel.app" };
const origin = origins[process.argv[2]];
assert.ok(typeof origin === "string", "Choose staging or live");
const browser = await chromium.launch({channel:"chrome",headless:true});
try {
    const p=await browser.newPage({serviceWorkers:"block"});
    const errors=[];
    p.on("pageerror",e=>errors.push(e.name));
    await p.goto(origin+"/");
    await p.getByLabel("Email address",{exact:true}).waitFor();
    assert.equal(new URL(p.url()).pathname,"/login");
    assert.match(await p.title(),/Recruvia/);
    assert.ok(await p.evaluate(()=>Array.from(document.querySelectorAll("span")).some(el=>
        getComputedStyle(el).backgroundImage.includes("/recruvia.svg"))));
    for (const path of ["/student","/hr","/tpo"]) {
        await p.goto(origin+path);
        await p.waitForURL(origin+"/login");
        await p.getByRole("button",{name:"Log in",exact:true}).waitFor();
    }
    await p.setViewportSize({width:360,height:800});
    await p.goto(origin+"/register");
    await p.getByRole("group",{name:"Account type"}).waitFor();
    assert.deepEqual(await p.getByRole("radio").evaluateAll(r=>r.map(x=>x.value)),["student","hr"]);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await p.goto(origin+"/forgot-password");
    await p.getByLabel("Account email").waitFor();
    await p.goto(origin+"/reset-password");
    await p.getByRole("link",{name:"Request a new link"}).waitFor();
    assert.deepEqual(errors,[]);
    console.log("Signed-out checks passed",origin,"branding, 3 role redirects, 360px registration, recovery and invalid reset handling");
} finally { await browser.close(); }
