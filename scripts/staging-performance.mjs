// Sequential, authenticated dashboard measurements against a local staging
// build. Run before staging-cycle. Output contains no account identifiers.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const {chromium} = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const accounts = JSON.parse(readFileSync("supabase/local-exports/phase6/accounts.json","utf8"));
const base = "http://127.0.0.1:3217";
const browser = await chromium.launch({channel:"chrome",headless:true});
try {
    for (const [name,path,ready] of [["ready","student","My profile"],["north","hr","View Applicants →"],["officer","tpo","Accounts"]]) {
        const account = accounts[name];
        assert.equal(account.email,"recruvia-classroom-"+name+"@example.invalid");
        const p = await browser.newPage({viewport:{width:1360,height:950},serviceWorkers:"block"});
        await p.route("**/*",route=>{
            const url = new URL(route.request().url());
            return url.origin===base || url.origin==="https://anonuecqvezwckbrriap.supabase.co" ? route.continue() : route.abort();
        });
        const button = label => p.getByRole("button",{name:label,exact:true}).first();
        const errors = [];
        p.on("pageerror",e=>errors.push(e.name));
        await p.goto(base+"/login");
        const email = p.getByLabel("Email address",{exact:true});
        await email.click();
        await email.fill(account.email);
        await p.locator("input[type=password]").fill(account.password);
        await button("Log in").click();
        await p.waitForURL(base+"/"+path);
        await button(ready).waitFor();
        const trials = [];
        for (let i=0;i<5;i++) {
            const start = performance.now();
            await p.reload({waitUntil:"domcontentloaded"});
            await button(ready).waitFor();
            trials.push(Math.round(performance.now()-start));
        }
        assert.deepEqual(errors,[]);
        trials.sort((a,b)=>a-b);
        console.log(path,"reload until primary control visible (ms)",trials,"median",trials[2]);
        if (path==="tpo") {
            const start=performance.now();
            await button(ready).click();
            await p.getByRole("region",{name:"Account directory"}).getByRole("article").first().waitFor();
            console.log("TPO account list first open (ms)",Math.round(performance.now()-start));
        }
        await p.close();
    }
} finally {await browser.close();}
