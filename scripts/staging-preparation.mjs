// For the local preview with the isolated staging-demo --preparation cohort only.
// Seeds fictional interview marks through the same student-only journal as the UI.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const root = "supabase/local-exports/phase6/";
const dir = root + "preparation/";
const { interview } = JSON.parse(readFileSync(dir + "accounts.json", "utf8"));
const [job] = JSON.parse(readFileSync(dir + "drives.json", "utf8"));
const origin = "http://127.0.0.1:3217";
const project = "anonuecqvezwckbrriap.supabase.co";
const client = createClient("https://" + project, readFileSync(root + "publishable.txt", "utf8").trim(),
    { auth: { persistSession: false, autoRefreshToken: false } });
const login = await client.auth.signInWithPassword({ email: interview.email, password: interview.password });
assert.ok(login.data.user?.id === interview.id && login.data.user.app_metadata.demo === "recruvia-classroom");
const application = await client.from("applications").select("id").eq("student_id", interview.id).eq("job_id", job).single();
assert.ok(application.data);
const reviews = [1,2,3].map(n => ({
    question:"Explain report " + n, strength:"Correct query", improve:"Give reasons", example:"Test with sample data",
    score: 7, coach: { level:"Standard", skill:"SQL", marks:[3,0,2,2],
        reasons:["Correct","Explain","Good","Clear"], followUp:"Why did you choose this join?" },
}));
const seeded = await client.rpc("mock_interview", { p_application:application.data.id, p_action:"save",
    p_track:"technical", p_attempt:randomUUID(), p_reviews:reviews });
assert.ok(!seeded.error);
const revision = (await client.rpc("student_skill_plan", { p_job:job, p_action:"read" })).data.revision;
const status = async () => (await client.rpc("student_preparation", { p_job:job, p_revision:revision })).data;
const initial = await status();
assert.ok(initial.signals.some(s => s.skill === "SQL"));
assert.doesNotMatch(JSON.stringify(initial), /Explain report|sample data|followUp|strength|correct/);
const browser = await chromium.launch({ channel:"chrome", headless:true });
const p = await browser.newPage({ viewport:{width:1360,height:950}, serviceWorkers:"block" });
const btn = (scope, name) => scope.getByRole("button",{name,exact:typeof name === "string"});
const dialog = p.getByRole("dialog",{name:"Skill gap analysis"});
const card = dialog.getByRole("region",{name:"Daily preparation"});
const quiz = dialog.locator("details").filter({hasText:"Skill quizzes and mastery"}).first();
const errors = [];
p.on("pageerror", e => errors.push(e.name));
p.setDefaultTimeout(50000);
await p.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === origin || url.hostname === project ? route.continue() : route.abort();
});
async function open() {
    await btn(p,"AI agents").click();
    const picker = p.getByRole("dialog",{name:"AI preparation"});
    await btn(picker,"Skill gaps").click();
    await btn(picker,/North Labs Demo/).first().click();
    await card.waitFor();
}
async function capture(name) {
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({path:dir + name + ".png", animations:"disabled"});
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
}
async function takeQuiz() {
    const prompts = [];
    for (let i=0;i<5;i++) {
        const question = quiz.locator("legend");
        await question.waitFor();
        prompts.push((await question.innerText()).toLowerCase().replace(/[\s?!.,;:"()]+/g, " ").trim());
        await quiz.getByRole("radio").nth(i%4).check();
        await btn(quiz, i===4 ? "Submit answers" : "Next question").click();
    }
    await quiz.getByText(/Latest result/).waitFor();
    return prompts;
}
try {
    await p.goto(origin+"/login");
    const email = p.getByLabel("Email address",{exact:true});
    await email.click();
    await email.fill(interview.email);
    await p.locator("input[type=password]").fill(interview.password);
    await btn(p,"Log in").click();
    await p.waitForURL(origin+"/student");
    await btn(p,"AI agents").click();
    const picker = p.getByRole("dialog", { name:"AI preparation" });
    await btn(picker,"Mock interview").click();
    await btn(picker,/North Labs Demo/).first().click();
    const mock = p.locator('dialog[aria-labelledby=practice-title]');
    await btn(mock,/Review →/).first().click();
    await btn(mock,/Open today’s preparation plan/).click();
    await card.waitFor();
    await p.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.ok(await mock.isVisible());
    await p.keyboard.press("Escape");
    await mock.waitFor({state:"hidden"});
    await open();
    await card.getByText("SQL",{exact:true}).first().waitFor();
    await card.getByText(/Technical interview · Reasoning/).waitFor();
    await card.getByText(/Study schedule/).click();
    await card.getByText(/minutes of study/).waitFor();
    await card.getByText(/Study schedule/).click();
    await capture("desktop");
    await p.setViewportSize({width:360,height:800});
    await capture("mobile");
    await btn(card,"Edit goal").click();
    await card.getByLabel("Study time").selectOption("60");
    await card.getByLabel("Practice focus").selectOption("SQL");
    await btn(card,"Save goal").click();
    await btn(card,"Edit goal").waitFor();
    await card.getByText(/60 min/).waitFor();
    await btn(card,/Videos, reading/).click();
    assert.equal(await dialog.getByLabel("Choose a required skill").inputValue(),"SQL");
    await btn(dialog,"Generate notes for SQL").click();
    await dialog.getByText("Revision notes",{exact:true}).waitFor();
    await btn(dialog,/Today’s preparation/).last().click();
    for (const box of await card.getByRole("checkbox").all()) {
        if (await box.isChecked()) {
            await box.uncheck();
            await p.waitForFunction(() => !document.querySelector('section[aria-label="Daily preparation"] input:disabled'));
        }
        await box.check();
        await p.waitForFunction(() => !document.querySelector('section[aria-label="Daily preparation"] input:disabled'));
    }
    await p.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await open();
    await card.getByText(/[23] of 3/).waitFor();
    await btn(card,/Open quiz|Reassess missed topics|Review result|Resume quiz/).click();
    assert.equal(await quiz.getByLabel("Quiz skill").inputValue(),"SQL");
    if (!initial.practice.some(r => r.active && r.skill === "sql")) await btn(quiz,/Start quiz|Retake quiz/).click();
    const first = await takeQuiz();
    await card.getByText("3 of 3").waitFor();
    const before = (await status()).practice.find(s => s.skill==="sql");
    await btn(quiz,/Retake quiz/).click();
    const next = await takeQuiz();
    assert.equal(new Set([...first,...next]).size,10);
    const after = (await status()).practice.find(s => s.skill==="sql");
    const result = await client.rpc("skill_assessment",{p_job:job,p_skill:"SQL",p_revision:revision});
    // Compare with prior history too, as this cohort can be exercised on several IST days.
    const expectedDays = [...new Set([after.scores[0].day, ...before.scores.map(s => s.day)])].slice(0, 28);
    assert.deepEqual(after.scores.map(s => s.day), expectedDays);
    assert.equal(after.scores[0].score, result.data.last.score);
    assert.equal(after.scores[0].day, (await status()).today);
    const topics = result.data.last.questions.map(q => q.topic.toLowerCase());
    for (const target of before.topics.slice(0,2)) assert.ok(topics.includes(target.topic.toLowerCase()));
    await btn(quiz,/Today’s preparation/).click();
    await capture("after");
    assert.deepEqual(errors,[]);
    console.log("PASS · saved goal and checklist, interview focus, notes, mobile, ten distinct questions, same-day recall guard, revisited topics", Math.min(2,before.topics.length));
} catch (e) {
    await p.screenshot({path:dir+"error.png"});
    console.log("Study alerts",await dialog.getByRole("alert").allTextContents());
    throw e;
} finally { await browser.close(); }
