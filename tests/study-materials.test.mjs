import test from "node:test";
import assert from "node:assert/strict";
import { skillKey } from "../src/lib/skill-matching.ts";
import { studyResources } from "../src/lib/skill-plan.ts";
import { studyRequest } from "../src/lib/gemini-skill-plan.ts";
import { notesPrompt, notesText, readNotes } from "../src/lib/study-notes.ts";
import { withGuidance } from "../src/lib/hybrid-guidance.ts";

const input = { job: "7a6f27fd-47ac-4fa6-becb-a3d36b3a4b9d", revision: "a".repeat(32), id: null, days: 14, minutes: 30 };
const state = { title: "Developer", description: "Build dashboards. Message test@example.org", listed: "private", completed: [1] };
const notes = {
    concept: "A row represents a record.", takeaways: ["Use identifiers", "Check constraints", "Test joins"],
    example: "Join two tables.", pitfall: "Watch duplicates.", exercise: "Count records.",
    question: "Why use a key?", answer: "To identify each row.",
};

test("the notes operation can select an index but cannot supply its own target or identity", () => {
    assert.equal(studyRequest(input).notesIndex, null);
    assert.equal(studyRequest({ ...input, notesIndex: 0 }).notesIndex, 0);
    for (const notesIndex of [-1, 100, "0", null, 0.2]) assert.equal(studyRequest({ ...input, notesIndex }), null);
    for (const patch of [{ prompt: "new prompt" }, { student: "someone" }, { skill: "fake" }, { minutes: 500 }]) {
        assert.equal(studyRequest({ ...input, notesIndex: 1, ...patch }), null);
    }
});

test("all current drive skills have direct lessons and HTTPS reading, including common aliases", () => {
    for (const skill of ["React.js", "Nextjs", "Node", "Postgres", "TailwindCSS", "SQL", "Git", "Python"]) {
        const { direct, reading, search } = studyResources(skillKey(skill));
        assert.ok(direct.length > 0);
        assert.ok(!reading.name.startsWith("Search"));
        for (const item of [reading, ...direct, ...search]) assert.equal(new URL(item.url).protocol, "https:");
    }
    const pg = studyResources("postgresql");
    assert.deepEqual(pg.direct.map(item => new URL(item.url).hostname), ["www.youtube.com", "cs50.harvard.edu"]);
});

test("unrecognized skills use labelled searches with safe query encoding and no student contact data", () => {
    const unknown = studyResources("c++ & robotics");
    assert.equal(unknown.direct.length, 0);
    assert.equal(new URL(unknown.search[1].url).searchParams.get("query"), "c++ & robotics");
    for (const key of ["__proto__", "constructor", "test@example.org", "https://example.com", "4mh23cs089"]) {
        const resources = studyResources(key);
        assert.equal(resources.direct.length, 0);
        assert.ok(!JSON.stringify(resources).includes("example"));
        assert.ok(!JSON.stringify(resources).includes("4mh23cs089"));
    }
});

test("notes are role specific and exclude private plans and contacts", () => {
    const prompt = notesPrompt(state, "SQL", ["React"], false, 30);
    const context = JSON.parse(prompt.contents[0].parts[0].text);
    assert.deepEqual(context, { skill: "SQL", role: "Developer", responsibilities: "Build dashboards. Message [omitted]", matchedSkills: ["React"], minutes: 30 });
    assert.match(notesPrompt(state, "SQL", ["SQL"], true, 60).systemInstruction.parts[0].text, /diagnosing/);
});

test("download includes the worked answer and curated links without model-supplied URLs", () => {
    const parsed = readNotes({ ...notes, link: "https://invalid.test" });
    assert.deepEqual(parsed, notes);
    const output = notesText("SQL", "Developer", parsed, studyResources("sql").direct);
    assert.ok(output.includes(notes.answer) && output.includes("cs50.harvard.edu") && !output.includes("invalid.test"));
    for (const patch of [{ takeaways: ["same", "same", "third"] }, { takeaways: [] }, { answer: "" },
        { example: "https://example.com" }, { question: notes.answer }, { exercise: null }]) {
        assert.equal(readNotes({ ...notes, ...patch }), null);
    }
});

test("retrieved exercises have distinct instructions for all five features and review mode", async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
    const db = { rpc() { return { abortSignal: async () => ({ data: [{ topic: "Web", example: "A slow dashboard" }] }) }; } };
    const prompt = notesPrompt(state, "SQL", [], false, 30);
    const rules = new Set();
    for (const task of ["plan", "notes", "career", "review", "interview", "resume", "draft"]) {
        const enriched = await withGuidance(prompt, db, "test", { terms: ["SQL"], track: "technical", task }, new AbortController().signal);
        rules.add(enriched.systemInstruction.parts[1].text);
        assert.deepEqual(enriched.generationConfig, prompt.generationConfig);
    }
    assert.equal(rules.size, 7);
});
