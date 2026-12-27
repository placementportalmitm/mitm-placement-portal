import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// Exercise only the seeded staging student. Use a separate session to prove
// database enforcement while the student's dashboard is still mounted.
export async function accountChecks(tpo, student) {
    const dir = "supabase/local-exports/phase6/";
    const read = name => readFileSync(dir + name, "utf8").trim();
    const base = "http://127.0.0.1:3217";
    assert.equal(new URL(tpo.url()).origin, base);
    assert.equal(new URL(student.url()).origin, base);
    const { ready } = JSON.parse(read("accounts.json"));
    assert.equal(ready.email,"recruvia-classroom-ready@example.invalid");
    const client = createClient("https://anonuecqvezwckbrriap.supabase.co",read("publishable.txt"),
        {auth:{persistSession:false,autoRefreshToken:false}});
    const { data } = await client.auth.signInWithPassword({email:ready.email,password:ready.password});
    assert.ok(data.user?.id === ready.id && data.user?.app_metadata.demo === "recruvia-classroom");
    const profile = async () => {
        const { data, error } = await client.from("students").select("id,resume_url").eq("id",ready.id);
        assert.equal(error,null);
        return data;
    };
    const button = (p,name) => p.getByRole("button",{name,exact:true});
    const testApi = async () => (await fetch(base+"/api/embed", {
        method:"POST",headers:{Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},
        body:"{}",
    })).status;
    try {
        const [before] = await profile();
        assert.ok(before?.resume_url);
        await button(student,"My profile").waitFor();
        await button(tpo,"Accounts").click();
        const panel = tpo.getByRole("region",{name:"Account directory"});
        const search = panel.getByLabel("Find accounts");
        await search.fill(ready.email);
        const card = panel.getByRole("article").filter({hasText:ready.email});
        const review = tpo.getByRole("dialog",{name:"Account access"});
        const editAccess = async (change,reason) => {
            await button(card,"Manage").click();
            await review.waitFor();
            assert.ok(await button(review,change).isDisabled());
            await review.getByRole("textbox").fill(reason);
            assert.ok(await button(review,change).isDisabled());
            await review.getByRole("checkbox").check();
            await button(review,change).click();
            await review.waitFor({state:"hidden"});
        };
        await card.waitFor();
        await tpo.setViewportSize({width:360,height:800});
        await tpo.evaluate(()=>document.fonts.ready);
        assert.ok(await tpo.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await button(card,"Manage").click();
        await review.getByText(/No access changes|Disabled|Restored/).first().waitFor();
        assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await tpo.keyboard.press("Escape");
        await review.waitFor({state:"hidden"});
        await tpo.screenshot({path:dir+"accounts-mobile.png",animations:"disabled"});
        await tpo.setViewportSize({width:1360,height:950});
        await editAccess("Disable access","Staging access review");
        await card.getByText("Disabled",{exact:true}).waitFor();
        assert.deepEqual(await profile(),[]);
        assert.equal(await testApi(),403);
        const file = await client.storage.from("student-documents").download(before.resume_url);
        assert.ok(file.error && !file.data);
        await student.evaluate(()=>window.dispatchEvent(new Event("focus")));
        await student.waitForURL(base+"/login");
        await editAccess("Restore access","Staging roster confirmed");
        await card.getByText("Active",{exact:true}).waitFor();
        assert.deepEqual(await profile(),[before]);
        assert.equal(await testApi(),400);
        assert.ok((await client.storage.from("student-documents").download(before.resume_url)).data?.size);
        await button(card,"Manage").click();
        await review.getByText("Staging access review",{exact:true}).first().waitFor();
        await review.getByText("Staging roster confirmed",{exact:true}).first().waitFor();
        await button(review,"Close account").click();
        console.log("TPO roster, confirmations, mobile, old session, PDF, AI gate, restore and audit passed");
    } finally { await client.auth.signOut({scope:"local"}); }
}
