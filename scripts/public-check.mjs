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
    for (const selector of ["#email","#password"]) {
        const field = p.locator(selector);
        assert.ok(await field.evaluate(el => el.readOnly && !el.value && el.autocomplete==="off"),
            "The login fields should start blank and wait for interaction");
    }
    assert.match(await p.title(),/Recruvia/);
    const brand=p.getByRole("img",{name:"Recruvia",exact:true});
    await brand.waitFor();
    assert.ok(await brand.evaluate(mark => mark instanceof SVGSVGElement &&
        mark.querySelectorAll("path").length > 0 && !mark.querySelector("image,rect") &&
        getComputedStyle(mark).backgroundColor === "rgba(0, 0, 0, 0)"));
    await p.emulateMedia({reducedMotion:"reduce"});
    for (const [width,height] of [[320,568],[390,844],[740,360],[768,1024],[1024,768],[1360,950],[1920,1080]]) {
        await p.setViewportSize({width,height});
        const layout = await p.evaluate(async () => {
            await document.fonts.ready;
            const panel = document.querySelector(".rv-poster").getBoundingClientRect();
            const page = document.querySelector(".rv-access").getBoundingClientRect();
            const submit = document.querySelector("button[type=submit]").getBoundingClientRect();
            return {
                edgeToEdge: panel.x===0 && panel.y===0 && page.width===innerWidth && page.height>=innerHeight,
                fits: document.documentElement.scrollWidth<=innerWidth && (innerHeight<500 || submit.bottom<=innerHeight+1),
                still: !document.getAnimations().some(animation=>animation.playState==="running")
            };
        });
        assert.deepEqual(layout,{edgeToEdge:true,fits:true,still:true},"Login layout at "+width+"x"+height);
    }
    await p.emulateMedia({reducedMotion:"no-preference"});
    await p.setViewportSize({width:1360,height:950});
    for (const path of ["/student","/hr","/tpo"]) {
        await p.goto(origin+path);
        await p.waitForURL(origin+"/login");
        await p.getByRole("button",{name:"Log in",exact:true}).waitFor();
    }
    await p.setViewportSize({width:360,height:800});
    await p.getByRole("link",{name:"Register here"}).click();
    await p.waitForURL(origin+"/register");
    await p.goBack();
    await p.getByLabel("Email address",{exact:true}).waitFor();
    await p.waitForURL(origin+"/login");
    await p.goForward();
    await p.waitForURL(origin+"/register");
    await p.getByRole("group",{name:"Account type"}).waitFor();
    assert.deepEqual(await p.getByRole("radio").evaluateAll(r=>r.map(x=>x.value)),["student","hr"]);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await p.goto(origin+"/forgot-password");
    await p.getByLabel("Account email").waitFor();
    await p.goto(origin+"/reset-password");
    await p.getByRole("link",{name:"Request a new link"}).waitFor();
    assert.deepEqual(errors,[]);
    console.log("Signed-out checks passed",origin,"branding, 7 full-screen sizes, 3 role redirects, 360px registration, recovery and invalid reset handling");
} finally { await browser.close(); }
