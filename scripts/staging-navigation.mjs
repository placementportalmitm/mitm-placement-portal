import assert from "node:assert/strict";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, name) => button(p, name).click();
async function at(p, hash) {
    await p.waitForURL(url => url.hash === hash);
    assert.match(new URL(p.url()).pathname, /^\/(student|hr|tpo)$/);
}
async function panel(p, id) {
    const dialog = p.locator('dialog[data-panel="' + id + '"]');
    await dialog.waitFor();
    const url = p.url();
    await p.goBack();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(p.url(), url);
    await p.goForward();
    await dialog.waitFor();
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await p.waitForFunction(() => !history.state?.rvPanel);
    assert.equal(p.url(), url);
}

async function assistant(s) {
    const requests = [];
    const record = r => { if (new URL(r.url()).pathname === "/api/ask-recruvia") requests.push(r.method()); };
    s.on("request", record);
    await click(s, "Ask Recruvia");
    const dialog = s.getByRole("dialog", {name:"Ask Recruvia"});
    const input = dialog.getByLabel("Placement question");
    const latest = dialog.getByRole("log").locator(":scope > div").last();
    const ask = async text => { await input.fill(text); await input.press("Enter"); };
    assert.ok((await button(dialog, "Check my eligibility").boundingBox()).width > 150);
    await ask("Am I eligible for North Labs Demo?");
    await latest.getByText(/meet the current dashboard checks/).waitFor();
    await ask("When does it close?");
    await latest.getByText(/Apply by/).waitFor();
    assert.match(await latest.innerText(), /North Labs Demo/);
    await ask("What skills are required?");
    await latest.getByText(/Python, SQL, Git/).waitFor();
    await ask("What about South Labs Demo?");
    await latest.getByText(/React, TypeScript/).waitFor();
    assert.match(await latest.innerText(), /South Labs Demo/);
    // Keep the focus cue on the rounded container. The global outline used to draw a second box.
    await input.focus();
    await input.press("ArrowLeft");
    assert.equal(await input.evaluate(el => getComputedStyle(el).outlineStyle), "none");
    assert.ok(await input.evaluate(el => el.parentElement.matches(":focus-within")));
    assert.ok(await dialog.getByRole("button").evaluateAll(buttons =>
        buttons.every(b => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1)));
    await ask("student@example.invalid");
    await dialog.getByRole("alert").waitFor();
    await click(dialog, "Clear chat");
    await ask("When is it?");
    await latest.getByText(/Do you mean/).waitFor();
    await s.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await s.waitForFunction(() => !history.state?.rvPanel);
    s.off("request", record);
    assert.deepEqual(requests, []);
    console.log("Mobile assistant, company switching, focus, clearing and local dashboard checks passed");
}

async function student(s) {
    await click(s, "My profile");
    await click(s, "Edit Profile");
    await at(s, "#edit-profile");
    await button(s, "Cancel").waitFor();
    await s.goBack();
    await at(s, "#profile");
    await button(s, "Edit Profile").waitFor();
    await s.goForward();
    await at(s, "#edit-profile");
    await click(s, "Cancel");
    await at(s, "#profile");
    await s.getByRole("button", {name: /^(Add|Edit) details/}).click();
    await at(s, "#professional-details");
    await s.waitForFunction(() => document.querySelector("#professional-details")?.getBoundingClientRect().top < innerHeight);
    await s.goBack();
    await at(s, "#profile");
    await click(s, "My Applications");
    await s.getByText("No applications yet").waitFor();
    await s.goBack();
    await at(s, "#profile");
    await s.goForward();
    await at(s, "#my-applications");
    await s.reload();
    await s.getByText("No applications yet").waitFor();
    await s.getByRole("button", {name:/^Notifications/}).click();
    await panel(s, "notifications");
    await click(s, "Ask Recruvia");
    await panel(s, "assistant");
    await s.setViewportSize({width: 360, height: 760});
    await assistant(s);
    await click(s, "AI agents");
    await panel(s, "agents");
    await click(s, "More sections");
    await click(s.getByRole("dialog"), "My profile");
    await at(s, "#profile");
    // Choosing the current destination used to issue two history.back() calls.
    await click(s, "More sections");
    await click(s.getByRole("dialog"), "My profile");
    await s.waitForFunction(() => !history.state?.rvPanel);
    await button(s, "Edit Profile").waitFor();
    await s.evaluate(() => window.scrollTo(0, 350));
    await click(s, "More sections");
    await click(s.getByRole("dialog"), "Campus Drives");
    await button(s, "Apply Now").first().waitFor();
    await s.goBack();
    await at(s, "#profile");
    await s.waitForFunction(() => Math.abs(scrollY-350) <= 2);
    await s.goBack();
    await at(s, "#my-applications");
    await s.getByText("No applications yet").waitFor();
    assert.equal(await s.locator("dialog[open]").count(), 0);
    console.log("Student profile, applications, assistant and mobile history passed");
}

async function recruiter(h) {
    await click(h, "Recruitment analytics");
    await h.getByRole("heading", {name: "Recruitment funnel"}).waitFor();
    await h.goBack();
    await at(h, "");
    await click(h, "View Applicants →");
    await h.goBack();
    await button(h, "View Applicants →").waitFor();
    await h.goForward();
    const url = h.url();
    assert.match(url, /#applicants\//);
    const applicant = h.getByText("Demo interview", {exact: true}).first();
    await applicant.waitFor();
    await h.goBack();
    await button(h, "View Applicants →").waitFor();
    await h.goForward();
    await applicant.waitFor();
    assert.equal(h.url(), url);
    await h.reload();
    await applicant.waitFor();
    await click(h, "← Back to Drives");
    await at(h, "");
    await click(h, "Live attendance");
    await click(h, "← All drives");
    await at(h, "");
    await click(h, "Interview calendar");
    await at(h, "#calendar");
    await click(h, "Offer history");
    await at(h, "#history");
    await h.goBack();
    await at(h, "#calendar");
    await h.goForward();
    await at(h, "#history");
    await h.keyboard.press("Control+k");
    await panel(h, "navigation");
    await click(h, "Post a drive");
    await h.getByRole("heading",{name:"Post a Campus Drive"}).waitFor();
    await h.goBack();
    await at(h, "#history");
    console.log("Recruiter analytics, applicants, attendance, calendar, offers and search history passed");
}

async function officer(t) {
    await click(t, "Student Directory");
    await button(t,"Review marks cards").first().waitFor();
    await button(t, "Review marks cards").first().click();
    await t.getByRole("dialog").waitFor();
    await t.goBack();
    await at(t, "");
    await t.goForward();
    await at(t, "#students");
    await button(t, "Review marks cards").first().waitFor();
    assert.equal(await t.locator("dialog[open]").count(), 0);
    await click(t, "Campus Drives");
    await at(t, "#jobs");
    await button(t, "View eligible students").first().click();
    await button(t, "← All campus drives").waitFor();
    assert.match(t.url(), /#roster\//);
    await t.goBack();
    await at(t, "#jobs");
    await t.goForward();
    await click(t, "← All campus drives");
    await at(t, "#jobs");
    await button(t, "Live monitor").first().click();
    await button(t, "← All drives").waitFor();
    assert.match(t.url(), /#monitor\//);
    await t.reload();
    await click(t, "← All drives");
    await at(t, "#jobs");
    await t.goBack();
    await at(t, "#students");
    await button(t,"Review marks cards").first().waitFor();
    await t.goForward();
    await at(t, "#jobs");
    await button(t, "Live monitor").first().waitFor();
    console.log("TPO directory, drive roster, monitor and reload history passed");
}

export async function navigationTests(s, h, t) {
    await Promise.all([s,h,t].map(async (p, i) => {
        const {origin, pathname} = new URL(p.url());
        await [student, recruiter, officer][i](p);
        await p.setViewportSize({width:1360,height:950});
        await p.goto(origin + pathname);
    }));
}
