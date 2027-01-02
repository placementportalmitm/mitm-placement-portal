import test from "node:test";
import assert from "node:assert/strict";
import { followsPolicy, followUps, planQuestion, policyContext } from "../src/lib/assistant-guide.ts";
import { checkSupport, policyQuestion, policySearchText, policyReply } from "../src/lib/policy-assistant.ts";
import { localizePrompt, matchesLanguage, requestLanguage } from "../src/lib/ai-language.ts";
import { ruleGloss, translate } from "../src/lib/kannada.ts";
import { careerRequest } from "../src/lib/career-guidance.ts";
import { careerPrompt } from "../src/lib/gemini-career.ts";
import { studyPrompt } from "../src/lib/gemini-skill-plan.ts";
import { notesPrompt, notesText } from "../src/lib/study-notes.ts";
import { quizPrompt } from "../src/lib/skill-assessment.ts";
import { guides } from "../src/lib/programme-learning.ts";
import { dailyPlan } from "../src/lib/daily-preparation.ts";

const drives = [
    { id: "one", company_name: "North Labs", title: "Analyst" },
    { id: "two", company_name: "South Demo", title: "Analyst" },
];

test("all Kannada suggested questions route to the same feature as English", () => {
    for (const label of new Set(Object.values(followUps).flat())) {
        assert.notEqual(translate(label), label);
        assert.equal(planQuestion(translate(label), drives).topic, planQuestion(label, drives).topic, label);
    }
    for (const [question, topic] of [
        ["ನಮಸ್ಕಾರ", "help"], ["ನನ್ನ ಅರ್ಜಿಗಳು", "applications"], ["ನನ್ನ ಸಂದರ್ಶನ ಯಾವಾಗ?", "interviews"],
        ["ನನ್ನ ಅರ್ಜಿ ಸಲ್ಲಿಸುವ ಕೊನೆಯ ದಿನಾಂಕ", "deadline"], ["ನನ್ನ offer ಸ್ಥಿತಿ", "offers"], ["ನನ್ನ ಆಫರ್‌ಗಳು", "offers"], ["ವೃತ್ತಿ ಮಾರ್ಗದರ್ಶನ", "career"], ["ಅಧ್ಯಯನ ಯೋಜನೆ", "skills"],
        ["ಪ್ರೊಫೈಲ್ ತಿದ್ದಿ", "profile"], ["ನನ್ನ ATS ಅಂಕ", "resume"], ["ನೇಮಕಾತಿ ನಿಯಮಗಳು", "rules"],
        ["ಅಣಕು ಸಂದರ್ಶನ", "mock"], ["ನನ್ನ ಅರ್ಹತೆ ಪರಿಶೀಲಿಸಿ", "eligibility"],
    ]) assert.equal(planQuestion(question, drives).topic, topic, question);
});

test("all programme starter interests and practical examples have Kannada equivalents", () => {
    assert.equal(Object.keys(guides).length, 16);
    for (const guide of Object.values(guides)) {
        for (const label of [...guide.interests, guide.example, guide.role]) assert.match(translate(label), /[ಕ-ಹ]/u);
    }
});

test("mixed-language follow-ups retain the correct drive without guessing unknown companies", () => {
    const first = planQuestion("North Labs ಅರ್ಹತೆ", drives);
    assert.equal(first.drive, "one");
    assert.deepEqual(planQuestion("ಕೊನೆಯ ದಿನಾಂಕ ಯಾವಾಗ?", drives, first), {topic:"deadline", drive:"one"});
    assert.equal(planQuestion("ಯಾವ ಕೌಶಲ್ಯಗಳು ಬೇಕು?", drives, first).drive, "one");
    assert.equal(planQuestion("Unknown Labs ಗಡುವು", drives, first).drive, undefined);
    assert.deepEqual(planQuestion("Analyst ಅರ್ಹತೆ", drives).choices, ["one","two"]);
    assert.equal(planQuestion("When does it close?", drives, first).drive, "one");
});

test("policy expansion preserves the real question, privacy checks and original evidence", () => {
    const question = "ಆಫರ್ ಸ್ವೀಕರಿಸಿದ ನಂತರ ಮತ್ತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದೇ?";
    const follow = "ಅದನ್ನು ನಿರಾಕರಿಸಿದರೆ ಏನಾಗುತ್ತದೆ?";
    assert.equal(followsPolicy(follow), true);
    assert.equal(policyContext(follow, question), question);
    const input = policyQuestion({question:follow, previous:question});
    assert.match(policySearchText(input), /offer/);
    assert.equal(input.question, follow);
    assert.equal(policySearchText({question:"Dress code?"}), "Dress code?");
    assert.ok(policyQuestion({question:"ಯಾವ ಡ್ರೈವ್‌ಗಳಿಗೆ ನಾನು ಅರ್ಹ?"}));
    for (const question of ["ನನ್ನ ಸಂಖ್ಯೆ ೯೮೭೬೫೪೩೨೧೦", "ನನ್ನ USN 4MH23IS032", "ಹೆಸರು mail@example.org", "contact 123\u200c4567"])
        assert.equal(policyQuestion({question}), null);
    const rule = "I will follow the dress code and other instructions announced for this drive.";
    const result = policyReply(2, [{rule, id:2, explanation:"Dress code", title:"Dress"}], true, {ids:[2]});
    assert.match(ruleGloss(rule), /ಉಡುಪು/);
    assert.match(ruleGloss(rule + " Changed."), /ಲಭ್ಯವಿಲ್ಲ/);
    assert.equal(checkSupport("ಜೀನ್ಸ್ ಧರಿಸಬಹುದೇ?", result).mode, "related");
    assert.equal(checkSupport("ದಂಡ ಎಷ್ಟು?", result).mode, "related");
    assert.equal(result.sources[0].rule, rule);
});

test("only supported locale headers affect generation and Kannada interests survive validation", () => {
    const read = value => requestLanguage(new Request("https://example.test", {headers:value ? {"x-recruvia-language":value} : {}}));
    assert.equal(read(), "en");
    assert.equal(read("kn"), "kn");
    assert.equal(read("kn; override"), null);
    assert.ok(careerRequest({revision:null, skillsVersion:"a".repeat(32), weeks:4, hours:3, interests:["ದತ್ತಾಂಶ ವಿಶ್ಲೇಷಣೆ"]}));
    assert.ok(matchesLanguage("kn", ["SQL ಬಳಸಿ", "ಉತ್ತರ ಪರಿಶೀಲಿಸಿ"]));
    assert.ok(!matchesLanguage("kn", ["SQL ಬಳಸಿ", "Only English"]));
    assert.ok(!matchesLanguage("en", ["SQL ಬಳಸಿ"]));
});

test("cache identity and language differ for all generation tasks without changing the JSON contract", () => {
    const role = {title:"Analyst",description:"Data",required:["SQL"],listed:["Git"]};
    const factories = [
        () => careerPrompt(["Git"], {interests:["Data analysis"], weeks:4, hours:3}),
        () => studyPrompt(role,{matched:[],missing:["SQL"],profile:["Git"]},{days:7,minutes:30}),
        () => notesPrompt(role,"SQL",[],false,30),
        () => quizPrompt("SQL", role, {level:"Foundation",total:0,active:null,last:null,history:[]}),
    ];
    for (const create of factories) {
        const en = localizePrompt(create(), "en"), kn = localizePrompt(create(), "kn");
        const prompt = JSON.stringify(kn.systemInstruction);
        assert.match(prompt, /Kannada script/);
        assert.doesNotMatch(prompt, /plain English/);
        assert.notDeepEqual(kn.systemInstruction, en.systemInstruction);
        assert.deepEqual(kn.contents, en.contents);
        assert.deepEqual(kn.generationConfig.responseSchema, en.generationConfig.responseSchema);
    }
});

test("translated daily exercises preserve dates, skill priorities and downloadable notes", () => {
    const data = { today:"2027-01-03", interview:null, settings:null, activity:[], practice:[], signals:[] };
    const options = {missing:["SQL"], matched:["Git"], plan:null, key:s=>s};
    const run = language => dailyPlan(data, {...options,language}).schedule;
    const schedule = rows => rows.map(item => [item.row.skill,item.day]);
    assert.deepEqual(schedule(run("kn")), schedule(run("en")));
    assert.ok(run("kn").every(item=>/[ಕ-ಹ]/.test(item.task)));
    const notes = { concept:"ಪಾಠ", takeaways:["ಒಂದು"], example:"SQL", pitfall:"ತಪ್ಪು", exercise:"ಅಭ್ಯಾಸ", question:"ಏನು?", answer:"ಉತ್ತರ" };
    const file = notesText("SQL","Analyst",notes,[{name:"Guide",url:"https://example.org/"}],"kn");
    assert.match(file,/ನೆನಪಿಡಿ/);
    assert.match(file,/https:\/\/example.org/);
    assert.match(notesText("SQL","Analyst",notes,[]),/Remember/);
});
