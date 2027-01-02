// Local staging preview only. Uses the fictional classroom cohort from staging-demo.mjs --voice.
// --generate uses real Gemini requests and only creates missing work for the fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { ruleGloss } from "../src/lib/kannada.ts";

const read = file => readFileSync("supabase/local-exports/phase6/" + file, "utf8").trim();
const { interview: student } = JSON.parse(read("voice/accounts.json"));
const [job] = JSON.parse(read("voice/drives.json"));
const db = createClient("https://anonuecqvezwckbrriap.supabase.co", read("publishable.txt"),
    { auth: { persistSession: false, autoRefreshToken: false } });
const { data: auth, error } = await db.auth.signInWithPassword({ email: student.email, password: student.password });
assert.ok(!error && auth.user.id === student.id && auth.user.app_metadata.demo === "recruvia-classroom");
const quizOnly = process.argv.includes("--quiz-only");
const generate = process.argv.includes("--generate");
const kn = text => /[ಕ-ಹ]/u.test(text);
async function rpc(name, params) {
    const { data, error } = await db.rpc(name, params);
    assert.ok(!error && data, name + " " + error?.code);
    return data;
}
async function post(route, body, language = "kn", status = 200, retry = true) {
    const response = await fetch("http://127.0.0.1:3217/api/" + route, {
        method: "POST", redirect: "error", headers: {
            Authorization: "Bearer " + auth.session.access_token,
            "Content-Type": "application/json", "x-recruvia-language": language,
        }, body: JSON.stringify(body), signal: AbortSignal.timeout(55000),
    });
    const data = await response.json();
    if (retry && status === 200 && response.status === 429 && data.error?.startsWith("Study request limit")) {
        console.log("Waiting for the staging student's one-minute study allowance");
        await new Promise(resolve => setTimeout(resolve, 61000));
        return post(route, body, language, status, false);
    }
    assert.equal(response.status, status, route + " returned " + response.status + " " + (data.error || ""));
    return data;
}
const test = async (label, task) => {
    try { await task(); console.log("PASS", label); }
    catch (e) { console.error("FAIL", label, e.message.slice(0, 150)); process.exitCode = 1; }
};
const readCareer = () => rpc("student_career_guidance", { p_action: "read" });
const readStudy = () => rpc("student_skill_plan", { p_action: "read", p_job: job });
const budget = ({ id, revision }) => ({ id, revision, job, days: 7, minutes: 30 });
const rules = (await rpc("current_placement_rules", {}))[0];
assert.ok(rules.rules.every(rule => !ruleGloss(rule).includes("ಲಭ್ಯವಿಲ್ಲ")));
await test("reject unsupported language and private input", async () => {
    await post("skill-plan", budget(await readStudy()), "fr", 400);
    await post("career-guidance", {}, "kn-IN", 400);
    await post("ask-recruvia", { question: "ನನ್ನ ಸಂಖ್ಯೆ ೯೮೭೬೫೪೩೨೧೦" }, "kn", 400);
});
if (generate && !quizOnly) {
    await test("Kannada offer policy and original citation", async () => {
        const question = "ಆಫರ್ ಸ್ವೀಕರಿಸಿದ ನಂತರ ಮತ್ತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದೇ?";
        const result = await post("ask-recruvia", { question });
        assert.equal(result.mode, "answer");
        assert.ok(result.sources.some(s => s.rule === rules.rules[5]));
        const followup = await post("ask-recruvia", { question: "ಅದನ್ನು ನಿರಾಕರಿಸಿದರೆ ಏನಾಗುತ್ತದೆ?", previous: question, previousVersion: result.version });
        assert.ok(followup.mode === "answer" && followup.sources.some(s => s.rule === rules.rules[5]));
    });
    await test("Kannada career paths persist", async () => {
        const { guide, revision, skillsVersion } = await readCareer();
        if (!guide) await post("career-guidance", { interests: ["ದತ್ತಾಂಶ ವಿಶ್ಲೇಷಣೆ"], weeks: 4, hours: 3, revision, skillsVersion });
        const saved = (await readCareer()).guide;
        assert.ok(saved.paths.length === 3 && saved.paths.every(p => kn(p.why) && p.steps.every(s => kn(s.task))));
    });
    await test("Kannada study plan persists", async () => {
        const state = await readStudy();
        if (!state.plan) await post("skill-plan", budget(state));
        const saved = (await readStudy()).plan;
        assert.ok(kn(saved.summary) && saved.steps.every(s => kn(s.task)));
    });
    const state = await readStudy();
    const index = state.required.indexOf("SQL");
    assert.ok(index >= 0);
    for (const language of ["kn", "en", "kn"]) {
        await test(language + " notes for same skill", async () => {
            const { notes } = await post("skill-plan", { ...budget(state), notesIndex: index }, language);
            assert.equal(kn(notes.concept), language === "kn");
        });
    }
}
if (generate) {
    const state = await readStudy();
    const index = state.required.indexOf("SQL");
    assert.ok(index >= 0);
    await test("five Kannada questions survive resume in English", async () => {
        const params = { ...budget(state), quizIndex: index };
        const { practice } = await post("skill-plan", params);
        assert.ok(practice.active.questions.length === 5 && practice.active.questions.every(q => kn(q.question) && !("correct" in q)));
        const second = await post("skill-plan", params, "en");
        assert.equal(second.practice.active.id, practice.active.id);
    });
}
