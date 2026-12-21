import test from "node:test";
import assert from "node:assert/strict";
import { interviewRequest, percentage, progress, readQuestions, readReviews } from "../src/lib/mock-interview.ts";
import { interviewPrompt, issueSession, validSession } from "../src/lib/gemini-interview.ts";
import { candidateData } from "../src/lib/gemini-job-description.ts";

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

test("feedback is aligned by question number and no partial review becomes a score", () => {
    const parsed = readReviews({ reviews: [...reviews].reverse() }, questions);
    assert.equal(parsed[0].question, questions[0]);
    assert.equal(parsed[0].score, 0);
    assert.equal(parsed[2].score, 10);
    assert.ok(!JSON.stringify(parsed).includes("hidden"));
    assert.equal(percentage(parsed), 50);
    for (const patch of [{ number: 2 }, { score: 11 }, { score: "5" }, { score: 2.5 }, { score: -1 },
        { improve: "   " }, { strength: null }, { example: "x".repeat(801) }]) {
        assert.equal(readReviews({ reviews: [{ ...reviews[0], ...patch }, ...reviews.slice(1)] }, questions), null);
    }
    assert.equal(readReviews({ reviews: reviews.slice(1) }, questions), null);
});

test("progress distinguishes no sessions from zero and compares the last two completed rounds", () => {
    const attempt = score => ({ reviews: reviews.map(r => ({ ...r, score })) });
    assert.deepEqual(progress([]), { count: 0, latest: null, best: null, change: null });
    assert.deepEqual(progress([attempt(0)]), { count: 1, latest: 0, best: 0, change: null });
    assert.deepEqual(progress([attempt(6), attempt(8), attempt(9)]), { count: 3, latest: 60, best: 90, change: -20 });
    assert.equal(progress([attempt(10), attempt(5)]).change, 50);
});
