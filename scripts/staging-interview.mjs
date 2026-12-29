// Use only after staging-demo.mjs init/upload/build/preview --interview and the two staging setup SQL files.
// One real Gemini round and one revision. Inject transport failures without changing the stored answers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const dir = "supabase/local-exports/phase6/interview/";
const { interview } = JSON.parse(readFileSync(dir + "accounts.json","utf8"));
const origin = "http://127.0.0.1:3217";
const project = "anonuecqvezwckbrriap.supabase.co";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const p = await browser.newPage({ viewport: { width: 1360, height: 950 }, serviceWorkers: "block" });
const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
const dialog = p.locator("dialog[aria-labelledby=practice-title]");
const click = name => btn(dialog, name).click();
const errors = [];
const failures = new Set(["review", "save", "retry"]);
const calls = [];
const hr = process.argv.includes("--hr");
const samples = hr ? ["I am unsure.", "I spoke to a teammate and finished the presentation.",
    "I coordinated a student project after a missed handoff. I asked both teammates about blockers, reassigned two tasks and tracked progress. We delivered on time. I now agree on shared deadlines upfront."] : ["I am uncertain.", "I would group orders by week using SQL and compare counts.",
    "I would validate input types, deduplicate the order ID, compare totals with a trusted sample and test null dates. A full scan may be slower but avoids stale incremental data."];
const revision = hr ? "During a class data project, a teammate disagreed about which results to present. I listened to both proposals, checked the data source and demonstrated two discrepancies to the team. We corrected both metrics and delivered the report on time. I learned to agree on definitions before collecting data." :
    "I would group orders by week in SQL, exclude null dates and reconcile counts with the source. For example I would test a Sunday boundary, duplicate IDs and empty weeks, comparing accuracy against a simpler monthly summary.";
p.setDefaultTimeout(50000);
p.on("pageerror", e => errors.push(e.name));
await p.route("**/*", async route => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== origin && u.hostname !== project) return route.abort();
    if (req.method() === "POST" && u.pathname === "/api/mock-interview") {
        const { action } = req.postDataJSON();
        if (action === "review" && failures.delete(action)) return route.abort();
        calls.push(action);
    }
    if (req.method() === "POST" && u.pathname.endsWith("/rpc/mock_interview")) {
        const { p_action: action } = req.postDataJSON();
        if (action === "save" || action === "retry") {
            for (const answer of [...samples, revision]) assert.ok(!req.postData().includes(answer), "Raw answer in journal");
            if (failures.delete(action)) return route.fulfill({ status: 400, headers: { "access-control-allow-origin": origin },
                json: { message: "Synthetic save interruption" } });
        }
    }
    return route.continue();
});
p.on("response", res => {
    if (res.url().endsWith("/api/mock-interview")) console.log("Interview response", res.status());
});
async function mobile(file) {
    await p.setViewportSize({ width: 360, height: 800 });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: dir + file + ".png", animations: "disabled" });
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1), "Overflow in " + file);
}
try {
    await p.goto(origin + "/login");
    const email = p.getByLabel("Email address", { exact: true });
    await email.click();
    await email.fill(interview.email);
    await p.locator("input[type=password]").fill(interview.password);
    await btn(p, "Log in").click();
    await p.waitForURL(origin + "/student");
    await btn(p, "AI agents").click();
    const picker = p.getByRole("dialog", { name: "AI preparation" });
    await btn(picker, "Mock interview").click();
    await picker.getByRole("button", {name:/North Labs Demo/}).first().click();
    if (hr) await click("HR");
    await click("Start interview");
    const answer = dialog.locator("#practice-answer");
    for (let i = 0; i < 3; i++) {
        await answer.fill(samples[i]);
        if (i < 2) await click("Next question");
    }
    await click("Get feedback");
    await dialog.getByRole("alert").waitFor();
    assert.equal(await answer.inputValue(), samples[2]);
    await click("Get feedback");
    await click("Retry saving");
    await btn(dialog, "Revise answer").waitFor();
    await p.screenshot({ path: dir + "review.png" });
    await mobile("review-mobile");
    assert.ok(await dialog.locator('section[aria-label="Interview feedback"] strong').first().evaluate(el =>
        el.offsetHeight < 45), "Score should fit on one line");
    const study = dialog.getByRole("button", { name: /^Study / });
    if (await study.count()) {
        await study.click();
        const gap = p.getByRole("dialog", { name: "Skill gap analysis" });
        await gap.locator("details[open] select").first().waitFor();
        await p.keyboard.press("Escape");
        await gap.waitFor({ state: "hidden" });
        assert.ok(await dialog.isVisible(), "Closing a lesson should preserve the interview");
        console.log("Lesson returned to feedback");
    }
    await btn(dialog, "Revise answer").press("Enter");
    const edit = dialog.locator("#practice-revision");
    await edit.fill(revision);
    await mobile("draft");
    await click("Review revision");
    await btn(dialog, "Retry saving revision").waitFor();
    assert.equal(await edit.inputValue(), revision);
    await click("Retry saving revision");
    const comparison = dialog.getByText(/First answer .*Revision /);
    await comparison.waitFor();
    await comparison.scrollIntoViewIfNeeded();
    await mobile("comparison");
    const scores = await comparison.textContent();
    await dialog.getByText(hr ? "Own actions" : "Accuracy", { exact: true }).waitFor();
    await click("Back to progress");
    await dialog.getByRole("button", {name:/Review →/}).first().click();
    await comparison.waitFor();
    assert.equal(await comparison.textContent(), scores);
    assert.equal(await dialog.getByText("Your original answer").count(), 0);
    await click("Back to progress");
    await click(hr ? "Technical" : "HR");
    await dialog.getByRole("region", {name:"Practice progress"}).waitFor();
    assert.ok(await btn(dialog, hr ? "Technical" : "HR").getAttribute("aria-pressed") === "true");
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(calls, ["start", "review", "retry"]);
    assert.equal(failures.size, 0);
    assert.deepEqual(errors, []);
    console.log("PASS · desktop and mobile, keyboard, interrupted review, two failed saves, comparison and history", scores);
} catch (error) {
    await p.screenshot({ path: dir + "test-error.png" });
    console.log("Page", new URL(p.url()).pathname, "Calls", calls, "Errors", errors,
        "Interview notice", await dialog.getByRole("alert").allTextContents());
    throw error;
} finally {
    await browser.close();
}
