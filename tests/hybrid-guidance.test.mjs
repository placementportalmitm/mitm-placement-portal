import test from "node:test";
import assert from "node:assert/strict";
import { withGuidance, queryText } from "../src/lib/hybrid-guidance.ts";
import { interviewPrompt } from "../src/lib/gemini-interview.ts";
import { studyPrompt } from "../src/lib/gemini-skill-plan.ts";
import { resumePrompt } from "../src/lib/gemini-resume.ts";
import { generationRequest } from "../src/lib/gemini-job-description.ts";
import { careerPrompt } from "../src/lib/gemini-career.ts";

const transport = { embed: (body, signal) => fetch("https://example.invalid", {body: JSON.stringify(body), method: "POST", signal}) };
const search = { terms: ["SQL", "Power BI"], track: "technical" };
const signal = new AbortController().signal;
const job = { title: "Analyst", description: "Analyse the monthly totals.", skills: ["SQL"] };
const role = interviewPrompt(job, { track: "technical", action: "start" });
const sample = { topic: "SQL", example: "Group invoices before joining.", score: 0.02, id: "sql" };
const stub = (data, check) => ({
    rpc(name, args) {
        check.push({ name, args });
        return { abortSignal: async () => ({ data, error: null }) };
    },
});

test("queries omit contacts, student identifiers and URLs, preserve punctuation in skill names and bound input", () => {
    assert.equal(queryText(["C++ C# .NET", "a@b.org", "https://x.test", "4MH23CS089", "9999999999"]), "C++ C# .NET");
    assert.equal(queryText(["A".repeat(4000)]).length, 1200);
});

test("all five generation prompts retain original data and constraints alongside bounded scenarios", async t => {
    const calls = [];
    const vectors = Array(768).fill(0.1);
    const fetcher = t.mock.method(globalThis, "fetch", async () => Response.json({ embedding: { values: vectors } }));
    const prompts = [
        interviewPrompt(job, { action: "review", track: "technical", session: { questions: ["Q"] }, answers: ["private answer"] }),
        careerPrompt(["Excel"], { interests: ["Data analysis"], weeks: 4, hours: 3 }),
        resumePrompt(job, { matched: [], missing: ["SQL"] }, [], []),
        studyPrompt({ ...job, required: ["SQL"] }, { matched: [], missing: ["SQL"], profile: ["Excel"] }, { days: 7, minutes: 30 }),
        generationRequest({ title: "Analyst", requirements: "SQL", experience: "" }),
    ];
    for (const prompt of prompts) {
        const original = structuredClone(prompt);
        const enriched = await withGuidance(prompt, stub([sample], calls), transport, search, signal);
        assert.deepEqual(enriched.generationConfig, original.generationConfig);
        assert.deepEqual(enriched.contents[0].parts[0], original.contents[0].parts[0]);
        assert.deepEqual(JSON.parse(enriched.contents[0].parts[1].text),
            { examples: [{ topic: sample.topic, example: sample.example }] });
        assert.deepEqual(prompt, original);
    }
    for (const call of calls) {
        assert.equal(call.name, "search_guidance");
        assert.deepEqual(call.args, { p_embedding: vectors, p_query: "SQL Power BI", p_track: "technical" });
    }
    assert.equal(calls.length, 5);
    for (const call of fetcher.mock.calls) {
        const body = JSON.parse(call.arguments[1].body);
        assert.equal(body.taskType, "RETRIEVAL_QUERY");
        assert.equal(body.outputDimensionality, 768);
        assert.deepEqual(body.content.parts, [{ text: "SQL Power BI" }]);
    }
});

test("embedding failure uses FTS and an unavailable or empty index leaves the original task intact", async t => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async () => { throw Error("Offline"); });
    const hr = { terms: ["teamwork"], track: "hr" };
    const enriched = await withGuidance(role, stub([sample], calls), transport, hr, signal);
    assert.equal(enriched.contents[0].parts.length, 2);
    assert.deepEqual(calls[0].args, { p_query: "teamwork", p_track: "hr", p_embedding: null });
    assert.equal(await withGuidance(role, stub([], calls), transport, hr, signal), role);
    assert.equal(await withGuidance(role, { rpc() { throw Error("Offline"); } }, transport, hr, signal), role);
    assert.equal(await withGuidance(role, stub([sample], calls), transport, hr, AbortSignal.abort()), role);
    assert.equal(calls.length, 2);
});
