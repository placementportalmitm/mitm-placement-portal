import test from "node:test";
import assert from "node:assert/strict";
import { jobBrief, jobDraft, driveDescription, descriptionSections } from "../src/lib/job-description.ts";
import { candidateData, generationRequest, draftLimiter } from "../src/lib/gemini-job-description.ts";

const sample = {
    description: "Build campus tools for students.",
    responsibilities: ["Write reliable APIs.", "Test the interface."],
    requiredSkills: ["SQL", "TypeScript"],
};

test("only a trimmed role brief goes to Gemini, including title-only generation", () => {
    const brief = jobBrief({ title: "  Software engineer ", student: "sensitive", deadline: "x", role: "hr" });
    assert.deepEqual(brief, { title: "Software engineer", experience: "", requirements: "" });
    const request = generationRequest(brief);
    assert.deepEqual(JSON.parse(request.contents[0].parts[0].text), brief);
    assert(!JSON.stringify(request).includes("sensitive"));
    assert.deepEqual(request.generationConfig.responseSchema.required, Object.keys(sample));
    for (const value of [null, {}, { title: " " }, { title: "a".repeat(181) }, { title: "HR", experience: [] },
        { title: "Role", requirements: "b".repeat(1601) }]) assert.equal(jobBrief(value), null);
});

test("a truncated, blocked or malformed response never becomes a draft", () => {
    const mock = (finishReason, text) => ({ candidates: [{ finishReason, content: { parts: [{ thought: true, text: "ignore" }, { text }] } }] });
    const json = JSON.stringify(sample);
    assert.deepEqual(jobDraft(candidateData(mock("STOP", json))), sample);
    for (const body of [null, {}, mock("SAFETY", json), mock("MAX_TOKENS", json), mock("STOP", "invalid json")]) {
        assert.equal(candidateData(body), null);
    }
});

test("invalid draft sections fail closed and extra model fields cannot change a drive", () => {
    for (const patch of [{ description: " " }, { requiredSkills: [""] }, { responsibilities: [] },
        { responsibilities: [123] }, { requiredSkills: ["A, B"] }, { responsibilities: ["one\ntwo"] },
        { responsibilities: Array(13).fill("Test") }, { description: "a".repeat(5001) }]) {
        assert.equal(jobDraft({ ...sample, ...patch }), null);
    }
    assert.deepEqual(jobDraft({ ...sample, ctc: 999, deadline: "tomorrow", is_active: false,
        responsibilities: ["1. Write reliable APIs.", "• Test the interface."], requiredSkills: ["SQL", "sql", "TypeScript"] }), sample);
});

test("reviewed responsibilities are included in matching text and displayed in order", () => {
    const formatted = driveDescription(sample);
    assert.ok(formatted.includes("Write reliable APIs."));
    assert.deepEqual(descriptionSections(formatted), { overview: sample.description, responsibilities: sample.responsibilities });
    for (const text of ["Plain description", "Existing text\n\nResponsibilities\nFree form text"]) {
        assert.deepEqual(descriptionSections(text), { overview: text, responsibilities: [] });
    }
});

test("bursts are limited per recruiter and reset after a minute", () => {
    const allow = draftLimiter();
    for (let i = 0; i < 5; i++) assert(allow("hr", 0));
    assert.equal(allow("hr", 59999), false);
    assert(allow("other", 59999));
    assert(allow("hr", 60000));
});
