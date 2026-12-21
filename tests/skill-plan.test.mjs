import test from "node:test";
import assert from "node:assert/strict";
import { skillCoverage, skillKey } from "../src/lib/skill-matching.ts";
import { dayRange, dailyMinutes, durations, learningResource } from "../src/lib/skill-plan.ts";
import { planRequest, readStudyPlan, studyPrompt } from "../src/lib/gemini-skill-plan.ts";

const input = { job: "7a6f27fd-47ac-4fa6-becb-a3d36b3a4b9d", revision: "a".repeat(32), id: null, days: 14, minutes: 30 };
const coverage = skillCoverage(["JavaScript", "React", "PostgreSQL", "Next.js", "Node.js"], "JS, React.js, Excel");
const steps = [1, 2, 3].map(target => ({ target, topic: "Topic " + target, task: "Build a library feature",
    checkpoint: "Test the result", skill: "invented", url: "https://untrusted.invalid" }));
const result = { summary: "Connect React to the reservation service.", steps };

test("skill coverage normalizes aliases, removes duplicate requirements and avoids partial matches", () => {
    assert.deepEqual(skillCoverage(["Postgres", "PostgreSQL", "Java", "TS", "nodejs", "C", "SQL"], "JavaScript;postgresql|TypeScript\nNode.js, C++"), {
        total: 6, profile: ["JavaScript", "postgresql", "TypeScript", "Node.js", "C++"],
        matched: ["Postgres", "TS", "nodejs"], missing: ["Java", "C", "SQL"],
    });
    assert.equal(skillCoverage([], "Python").total, 0);
    assert.equal(skillCoverage(["SQL"], " , ").profile.length, 0);
    assert.deepEqual(coverage.missing, ["PostgreSQL", "Next.js", "Node.js"]);
});

test("the request cannot provide its own user, role details, plan or progress", () => {
    assert.deepEqual(planRequest({ ...input, user: "other", skills: "Java", plan: result, completed: [2] }), input);
    for (const patch of [{ job: "" }, { id: 2 }, { revision: "old" }, { minutes: 15 }, { days: "14" }, { minutes: 1000 }]) {
        assert.equal(planRequest({ ...input, ...patch }), null);
    }
    for (const days of durations) for (const minutes of dailyMinutes) {
        assert.ok(planRequest({ ...input, days, minutes }));
    }
});

test("only role, skill and schedule data are sent to Gemini", () => {
    const request = studyPrompt({ title: "Analyst", description: "Email hr@example.org for details. Build reports.",
        resume: "hidden", phone: "hidden", privateNotes: "hidden" }, coverage, input);
    const { text } = request.contents[0].parts[0];
    for (const value of [input.job, input.revision, "hidden", "example.org"]) assert.ok(!text.includes(value));
    const data = JSON.parse(text);
    assert.deepEqual(data.targets.map(entry => entry.skill), coverage.missing);
    assert.deepEqual(data.matched, coverage.matched);
    assert.equal(data.days, 14);
    assert.equal(data.minutesPerDay, 30);
    assert.match(data.description, /Build reports/);
});

test("a plan uses authoritative skill names and scheduling and rejects incomplete or unsafe responses", () => {
    const plan = readStudyPlan({ ...result, days: 2, minutes: 15 }, coverage, input);
    assert.equal(plan.days, 14);
    assert.equal(plan.minutes, 30);
    assert.deepEqual(plan.steps.map(step => step.skill), coverage.missing);
    assert.ok(!JSON.stringify(plan).includes("untrusted"));
    for (const change of [{ target: 0 }, { target: 2 }, { target: 4 }, { target: "1" }, { checkpoint: " " },
        { task: "a".repeat(701) }, { topic: "Visit https://untrusted.invalid" }, { task: null }]) {
        assert.equal(readStudyPlan({ ...result, steps: [{ ...steps[0], ...change }, ...steps.slice(1)] }, coverage, input), null);
    }
    for (const value of [null, {}, { ...result, summary: "" }, { ...result, steps: steps.slice(1) }]) {
        assert.equal(readStudyPlan(value, coverage, input), null);
    }
});

test("a fully covered role gets hands-on practice and a long gap list gets six distinct priorities", () => {
    const full = skillCoverage(["React"], "React.js");
    const prompt = studyPrompt({ title: "Developer", description: "Build forms" }, full, input);
    assert.match(prompt.systemInstruction.parts[0].text, /deeper practice/);
    const practice = readStudyPlan({ ...result, steps: steps.map(s => ({ ...s, target: 1 })) }, full, input);
    assert.ok(practice.steps.every(s => s.skill === "React"));
    const many = skillCoverage(["A", "B", "C", "D", "E", "F", "G"], "H");
    const six = Array.from({ length: 6 }, (_, i) => ({ ...steps[0], target: 7 - i }));
    assert.equal(readStudyPlan({ ...result, steps: six }, many, input).steps[0].skill, "G");
    six[0].target = 2;
    assert.equal(readStudyPlan({ ...result, steps: six }, many, input), null);
});

test("date ranges use each day exactly once, including short plans", () => {
    for (const days of durations) for (const count of [3, 4, 5, 6]) {
        let next = 1;
        for (let i = 0; i < count; i++) {
            const [first, last = first] = dayRange(days, count, i).match(/\d+/g).map(Number);
            assert.equal(first, next);
            assert.ok(last >= first);
            next = last + 1;
        }
        assert.equal(next, days + 1);
    }
});

test("learning links only navigate to curated sources or a safely encoded course search", () => {
    for (const skill of ["React.js", "Next.js", "Node.js", "Postgres", "Tailwind CSS"]) {
        const resource = learningResource(skillKey(skill));
        assert.ok(resource.url.startsWith("https://"));
        assert.ok(!resource.name.startsWith("Search"));
    }
    for (const skill of ["constructor", "__proto__", "javascript:alert(1)", "C++ & data"]) {
        const link = new URL(learningResource(skill).url);
        assert.equal(link.origin, "https://ocw.mit.edu");
        assert.equal(link.searchParams.get("q"), skill);
    }
});
