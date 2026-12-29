// Local staging build only. All authentication and dashboard requests use synthetic responses.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const base = "http://127.0.0.1:3217";
const stage = "https://anonuecqvezwckbrriap.supabase.co";
const user = { id:randomUUID(), email:"demo@example.invalid", role:"authenticated", app_metadata:{}, user_metadata:{} };
const sample = randomUUID();
const browser = await chromium.launch({channel:"chrome",headless:true});
try {
    const p = await browser.newPage({serviceWorkers:"block", hasTouch:true, viewport:{width:1360,height:950}});
    p.setDefaultTimeout(8000);
    const errors = [];
    let attempts = 0, signouts = 0;
    p.on("pageerror", e=>errors.push(e.name));
    await p.route("**/*", async route=>{
        const req=route.request();
        const url=new URL(req.url());
        if (url.origin===base) return route.continue();
        if (url.origin!==stage) return route.abort();
        const respond = (json, status=200) => route.fulfill({status,json});
        switch (url.pathname) {
            case "/auth/v1/token": {
                const body=req.postDataJSON();
                assert.ok(body.email===user.email && body.password===sample);
                if (++attempts===1) return respond({message:"Test sign-in failure",code:"invalid_credentials"},400);
                return respond({user, token_type:"bearer", expires_in:3600, access_token:randomUUID(), refresh_token:randomUUID()});
            }
            case "/auth/v1/user": return respond(user);
            case "/auth/v1/logout": signouts++; return route.fulfill({status:204});
            case "/rest/v1/users": return respond([{role:"hr",is_active:true}]);
            case "/rest/v1/recruiters": return respond({id:user.id, full_name:"Test recruiter",company_name:"Sample",designation:"HR"});
            default: return respond([]);
        }
    });
    const email = p.getByLabel("Email address",{exact:true});
    const pass = p.locator("#password");
    const button = name=>p.getByRole("button",{name,exact:true});
    async function empty() {
        await p.waitForURL(base+"/login");
        await email.waitFor();
        for (const input of [email,pass]) {
            assert.equal(await input.inputValue(),"");
            assert.equal(await input.getAttribute("autocomplete"),"off");
            assert.equal(await input.isEditable(),false);
        }
        assert.equal(await pass.getAttribute("type"),"password");
        assert.ok(await button("Show password").isDisabled());
        assert.ok(await button("Log in").isDisabled());
    }
    async function fill() {
        await email.click();
        await email.fill(user.email);
        await pass.fill(sample);
    }
    await p.goto(base+"/login");
    await empty();
    // Simulate an unsolicited fill before the user touches the form.
    await p.locator("form").evaluate(form => {
        form.elements.email.value = "autofill@example.invalid";
        form.elements.password.value = "synthetic";
        form.elements.password.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await empty();
    await p.keyboard.press("Tab");
    await p.keyboard.type(user.email);
    await p.keyboard.press("Tab");
    await p.keyboard.type(sample);
    assert.ok(await pass.inputValue()===sample);
    await button("Show password").click();
    assert.equal(await pass.getAttribute("type"),"text");
    assert.ok(await pass.inputValue()===sample);
    await p.reload();
    await empty();
    await fill();
    await p.reload();
    await empty();
    await fill();
    await p.getByRole("link",{name:"Register here"}).click();
    await p.getByRole("group",{name:"Account type"}).waitFor();
    assert.equal(await pass.getAttribute("autocomplete"),"new-password");
    assert.ok(await email.isEditable());
    await p.goBack();
    await empty();
    await fill();
    await p.getByRole("link",{name:"Forgot password?"}).click();
    await p.getByLabel("Account email").waitFor();
    await p.goBack();
    await empty();
    await fill();
    await button("Show password").click();
    await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true})));
    await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
    await empty();
    await p.setViewportSize({width:360,height:800});
    await pass.tap();
    await pass.fill(sample);
    await email.fill(user.email);
    await button("Log in").tap();
    await p.locator("form").getByRole("alert").waitFor();
    await empty();
    assert.equal(attempts,1);
    await p.setViewportSize({width:1360,height:950});
    await fill();
    await pass.press("Enter");
    await button("Logout").waitFor();
    await p.reload();
    await button("Logout").click();
    await empty();
    assert.equal(attempts,2);
    assert.equal(signouts,1);
    assert.deepEqual(errors,[]);
    console.log("Login privacy passed: keyboard, touch, refresh, Back, cache restoration, failed sign-in, signed-in refresh and logout.");
} finally {
    await browser.close();
}
