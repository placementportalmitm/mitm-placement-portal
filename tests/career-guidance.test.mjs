import test from "node:test";
import assert from "node:assert/strict";
import { careerRequest, careerSkills, weekRange } from "../src/lib/career-guidance.ts";
import { careerPrompt, readCareerGuide } from "../src/lib/gemini-career.ts";

const choices = { interests: ["Data analysis", "Building apps"], weeks: 8, hours: 5 };
const request = { revision: null, skillsVersion: "a".repeat(32), ...choices };
const skills = ["Python", "React"];
const sample = () => ({
    paths: ["Data", "Software", "Frontend"].map((name, i) => ({
        name, roles: [name + " engineer", name + " intern"], why: "Build a small prototype.",
        skillNumber: i ? 2 : 1, interestNumber: i ? 2 : 1,
        steps: ["Learn", "Build", "Show"].map(topic => ({ topic, task: "Test a query", outcome: "A working query" })),
    })),
});

test("career input admits only a schedule, interests and concurrency checks", () => {
    assert.deepEqual(careerRequest(request), request);
    for (const patch of [{ skills }, { studentId: "foreign" }, { revision: "" }, { skillsVersion: null },
        { weeks: 9 }, { hours: 0 }, { interests: [] }, { interests: ["AI", "ai"] },
        { interests: ["AI","UX","Data","Product"] }, { interests: ["hello@example.com"] }]) {
        assert.equal(careerRequest({ ...request, ...patch }), null);
    }
    assert.deepEqual(careerSkills(["a@test.edu","https://foo.com","4MH23CS089","9988776655","C++","React"]), ["C++","React"]);
    assert.deepEqual([0,1,2].map(i => weekRange(8, i)), ["Weeks 1–2","Weeks 3–5","Weeks 6–8"]);
});

test("Gemini receives numbered labels only, and saved recommendations use original labels and study time", () => {
    const context = JSON.parse(careerPrompt(skills, request).contents[0].parts[0].text);
    assert.deepEqual(Object.keys(context).sort(), ["hoursPerWeek","interests","skills","weeks"]);
    const guide = readCareerGuide({ ...sample(), hours: 80 }, skills, choices);
    assert.equal(guide.hours, 5);
    assert.equal(guide.paths[1].skill, "React");
    assert.equal(guide.paths[1].interest, "Building apps");
});

test("incomplete, repetitive or unsupported guidance cannot replace saved paths", () => {
    for (const mutate of [p => p.pop(), p => p[0].steps.pop(), p => p[2].skillNumber = 3,
        p => p[0].interestNumber = 2, p => p[2].name = "DATA", p => p[1].roles.fill("Same role"),
        p => p[1].steps[2].task = "https://example.org", p => p[2].why = " "]) {
        const model = sample();
        mutate(model.paths);
        assert.equal(readCareerGuide(model, skills, choices), null);
    }
});
