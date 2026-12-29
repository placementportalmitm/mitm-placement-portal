import test from "node:test";
import assert from "node:assert/strict";
import { interviewRequest, percentage, progress, readQuestions, readCoaching, practicePlan, focusIndex, criteria } from "../src/lib/mock-interview.ts";
import { interviewPrompt, issueSession, validSession } from "../src/lib/gemini-interview.ts";
import { candidateData, readCandidate } from "../src/lib/gemini-job-description.ts";

const job = { title: "Analyst", description: "Build retail dashboards using PostgreSQL",
    skills: ["SQL"], recruiter_id: "hidden", company_name: "hidden", student: "hidden" };
const input = { application: "4beff483-cb68-4880-8222-991aaed17212", track: "technical", action: "start" };
const questions = ["Which chart?", "How would you test it?", "Why this metric?"];
const session = issueSession("test-secret", "owner", input, questions);
const full = { ...input, action: "review", session, answers: ["Line graph", "Sample data", "Trend"] };
const reviews = questions.map((_, i) => ({ number: i + 1, score: i * 5,
    strength: "Clear reasoning", improve: "Use a concrete example", example: "Start with the goal.", answer: "hidden" }));

test("only a valid application, mode and three bounded answers reach review", () => {
    assert.deepEqual(interviewRequest({ ...input, description: "spoofed", score: 10, answers: ["hidden"] }), input);
    assert.deepEqual(interviewRequest(full), full);
    for (const patch of [{ track: "tpo" }, { application: "job" }, { action: "save" }, { session: null },
        { answers: ["one", "two"] }, { answers: [" ", "x", "y"] }, { answers: ["a", 2, "b"] },
        { answers: ["a", "x".repeat(2001), "b"] }, { session: { ...session, signature: "x" } }]) {
        assert.equal(interviewRequest({ ...full, ...patch }), null);
    }
});

test("Gemini sees only job context and the relevant questions and answers", () => {
    const prompt = interviewPrompt(job, input);
    const data = JSON.parse(prompt.contents[0].parts[0].text);
    assert.deepEqual(data, { role: { title: job.title, description: job.description, skills: job.skills } });
    assert.match(prompt.systemInstruction.parts[0].text, /Technical round/);
    assert.match(interviewPrompt(job, { ...input, track: "hr" }).systemInstruction.parts[0].text, /HR round/);
    const review = interviewPrompt(job, { ...full, answers: ["name@example.org", "https:\/\/example.com", "9990099990"] });
    const text = review.contents[0].parts[0].text;
    assert.equal(JSON.parse(text).responses.length, 3);
    for (const field of ["hidden", input.application, session.signature, "example.org", "example.com", "9990099990"]) {
        assert.ok(!text.includes(field));
    }
});

test("question sets are bound to the student, application, mode and attempt", () => {
    const valid = (changes = {}, context = input, owner = "owner") =>
        validSession("test-secret", owner, context, { ...session, ...changes });
    assert.equal(valid(), true);
    assert.equal(valid({ questions: [...questions].reverse() }), false);
    assert.equal(valid({ id: "other" }), false);
    assert.equal(valid({}, { ...input, track: "hr" }), false);
    assert.equal(valid({}, { ...input, application: "other" }), false);
    assert.equal(valid({}, input, "someone else"), false);
    assert.equal(valid({ signature: "invalid" }), false);
});

test("truncated, duplicate, empty or unrelated question responses fail safely", () => {
    const text = JSON.stringify({ questions });
    assert.deepEqual(readQuestions({ questions }), questions);
    for (const data of [null, [], {}, { questions: ["a", "A ", "b"] }, { questions: ["a", "", "b"] },
        { questions: ["a", "b"] }, candidateData({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text }] } }] })]) {
        assert.equal(readQuestions(data), null);
    }
});

const coaching = reviews.map((r, i) => ({
    ...r, marks: [[0,0,0,0], [2,1,1,1], [3,3,2,2]][i], skillIndex: 1,
    reasons: ["Reason A", "Reason B", "Reason C", "Reason D"], probes: ["A?", "B?", "C?", "D?"],
}));
const parse = (rows = coaching, qs = questions) => readCoaching({ reviews: rows }, qs, job.skills, "Standard");

test("coaching is aligned, strips model extras and picks the largest proportional gap", () => {
    const parsed = parse([...coaching].reverse());
    assert.deepEqual(parsed.map(r => r.question), questions);
    assert.deepEqual(parsed.map(r => r.score), [0, 5, 10]);
    assert.equal(percentage(parsed), 50);
    assert.equal(parsed[1].coach.followUp, "B?");
    assert.equal(parsed[1].coach.skill, "SQL");
    assert.equal(focusIndex([2, 3, 1, 2]), 2);
    assert.equal(focusIndex([1, 1, 1, 1]), 0);
    assert.ok(!JSON.stringify(parsed).includes("hidden"));
    assert.equal(parse([{ ...coaching[0], score: 10, skillIndex: 0 }], ["Question"])[0].score, 0);
    assert.equal(parse([{ ...coaching[0], skillIndex: 0 }], ["Question"])[0].coach.skill, "");
});

test("malformed coaching never becomes a score or partial review", () => {
    for (const patch of [{ number: 2 }, { marks: [3,3,3,1] }, { marks: [1,1.5,1,1] }, { marks: [-1,0,0,0] },
        { marks: ["1",0,0,0] }, { marks: [] }, { reasons: [] }, { probes: ["a","b","c"," "] },
        { skillIndex: 2 }, { skillIndex: "1" }, { skillIndex: -1 }, { improve: "   " }, { strength: null }, { example: "x".repeat(801) }]) {
        assert.equal(parse([{ ...coaching[0], ...patch }, ...coaching.slice(1)]), null);
    }
    assert.equal(parse(coaching.slice(1)), null);
    assert.equal(parse(coaching, ["One"]), null);
    assert.equal(parse(reviews), null);
});

test("revision uses one saved question, omits earlier scores, IDs and private text", () => {
    const revision = { ...input, action: "retry", index: 1, attempt: session.id, answer: "I would compare trend lines." };
    assert.deepEqual(interviewRequest({ ...revision, question: "fake", score: 10 }), revision);
    for (const patch of [{ attempt: "x" }, { index: 3 }, { index: -1 }, { index: 0.1 }, { answer: " " }, { answer: "x".repeat(2001) }]) {
        assert.equal(interviewRequest({ ...revision, ...patch }), null);
    }
    const prompt = interviewPrompt(job, revision, { revision: { question: "Why?", followUp: "How?", score: 9, answer: "private" } });
    const data = JSON.parse(prompt.contents[0].parts[0].text);
    assert.deepEqual(data.responses, [{ question: "Why?", followUp: "How?", answer: revision.answer, number: 1 }]);
    assert.equal(prompt.generationConfig.responseSchema.properties.reviews.maxItems, 1);
    assert.ok(!JSON.stringify(prompt).includes(session.id));
});

test("adaptive rounds use three recent originals, preserve level integrity and compare like rounds", () => {
    const round = (i, level = "Standard") => ({ reviews: Array.from({length: 3}, () => {
        const item = parse()[i];
        return { ...item, coach: { ...item.coach, level }, retry: parse()[2] };
    }) });
    assert.deepEqual(practicePlan([{ reviews }], "hr"), { level: "Standard", focus: "", rounds: 0 });
    assert.equal(practicePlan([round(0)], "technical").level, "Guided");
    assert.equal(practicePlan([round(2)], "hr").level, "Standard");
    assert.equal(practicePlan([round(2),round(2)], "hr").level, "Challenge");
    const recent = [round(1),round(1),round(1),round(0)];
    assert.deepEqual(practicePlan(recent, "technical"), { level: "Standard", focus: "Reasoning", rounds: 3 });
    assert.equal(practicePlan(recent, "hr").focus, "Outcome");
    assert.equal(progress([round(1),{reviews},round(2,"Challenge"),round(0)]).change, 50);
    assert.equal(progress([round(1), { reviews }]).change, null);
    const bound = issueSession("test", "student", input, questions, "Challenge");
    assert.equal(validSession("test", "student", input, bound), true);
    assert.equal(validSession("test", "student", input, { ...bound, level: "Guided" }), false);
    for (const track of ["technical", "hr"]) {
        const instructions = interviewPrompt(job, { ...full, track }).systemInstruction.parts[0].text;
        for (const label of criteria(track)) assert.ok(instructions.includes(label));
    }
});

test("progress distinguishes no sessions from zero and compares the last two completed rounds", () => {
    const attempt = score => ({ reviews: reviews.map(r => ({ ...r, score })) });
    assert.deepEqual(progress([]), { count: 0, latest: null, best: null, change: null });
    assert.deepEqual(progress([attempt(0)]), { count: 1, latest: 0, best: 0, change: null });
    assert.deepEqual(progress([attempt(6), attempt(8), attempt(9)]), { count: 3, latest: 60, best: 90, change: -20 });
    assert.equal(progress([attempt(10), attempt(5)]).change, 50);
});

test("usage reports only a valid count without exposing private content", async () => {
    const counts = [];
    for (const totalTokenCount of [321, null, -1, "private", 1.4]) {
        const response = Response.json({ usageMetadata: { totalTokenCount, private: "hidden" },
            candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"value":"private"}' }] } }] });
        const output = await readCandidate(response, count => counts.push(count));
        assert.deepEqual(output, { value: "private" });
    }
    assert.deepEqual(counts, [321]);
});
