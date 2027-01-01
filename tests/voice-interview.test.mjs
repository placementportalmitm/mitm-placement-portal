import test from "node:test";
import assert from "node:assert/strict";
import { answerLimit, firstAnswerLimit, followUpLimit, interviewRequest, readFollowUp, revisedAnswer, transcribe, withClarification } from "../src/lib/mock-interview.ts";
import { interviewPrompt, issueSession, validSession } from "../src/lib/gemini-interview.ts";
import { micSignal } from "../src/lib/device-dictation.ts";

const job = { title: "Site engineer", description: "Concrete testing", skills: ["Safety"] };
const practice = { application: "4beff483-cb68-4880-8222-991aaed17212", track: "technical" };
const questions = ["What is the risk?", "How would you check the mix?", "Which test would you choose?"];
const session = issueSession("fixture", "owner", practice, questions, "Guided");
const probe = { ...practice, action: "followup", session, index: 1, answer: "Check slump." };
const part = (transcript, isFinal = true) => ({ 0: { transcript }, isFinal });

test("the input meter distinguishes silence and quiet audio and the decoder receives bounded gain", () => {
    const measure = micSignal();
    const muted = new Float32Array(1024);
    assert.equal(measure(muted), 0);
    assert.ok(muted.every(sample => sample === 0));
    const quiet = () => Float32Array.from([0.005, -0.005]);
    const level = measure(quiet());
    assert.ok(level > 0 && level < 50);
    for (let i = 0; i < 12; i++) assert.equal(measure(quiet()), level);
    const boosted = quiet();
    measure(boosted);
    assert.ok(boosted[0] > 0.05 && boosted[0] <= 0.081);
    assert.equal(boosted[0], -boosted[1]);
    const loud = Float32Array.from([-1, 0.8, 1]);
    const original = loud.slice();
    assert.equal(measure(loud), 100);
    assert.deepEqual(loud, original);
    assert.equal(measure(muted), 0);
});

test("live English dictation replaces interim hypotheses, retains typed text and never repeats final segments", () => {
    const base = "First, ";
    assert.deepEqual(transcribe(base, [part("I might", false)], 80), { value: "First, I might", full: false, interim: true });
    const accepted = part("I measure");
    assert.equal(transcribe(base, [accepted, part("the sample", false)], 80).value, "First, I measure the sample");
    const result = transcribe(base, [accepted, part(" the slump.")], 80);
    assert.deepEqual(result, { value: "First, I measure the slump.", full: false, interim: false });
    assert.equal(transcribe(result.value, [part("Then compare.")], 80).value, "First, I measure the slump. Then compare.");
    assert.equal(transcribe(base, [], 80).value, base);
    assert.deepEqual(transcribe("ABC", [part("DEF")], 6), { value: "ABC DE", full: true, interim: false });
});

test("a follow-up requires an owned signed round, valid index and room for a reply", () => {
    assert.deepEqual(interviewRequest({ ...probe, answer: "  Check slump. ", audio: "ignored", grade: 10 }), probe);
    for (const bad of [{ session: undefined }, { session: { ...session, signature: null } }, { index: "1" }, { index: -1 },
        { index: 3 }, { index: 0.5 }, { answer: "  " }, { answer: "a".repeat(firstAnswerLimit + 1) }]) {
        assert.equal(interviewRequest({ ...probe, ...bad }), null);
    }
    assert.ok(validSession("fixture", "owner", probe, session));
    assert.ok(!validSession("fixture", "other", probe, session));
    assert.ok(!validSession("fixture", "owner", { ...probe, track: "hr" }, session));
    assert.ok(!validSession("fixture", "owner", probe, { ...session, questions: [...questions].reverse() }));
});

test("Gemini sees the current answer and role, without other turns, identifiers or contact details", () => {
    const prompt = interviewPrompt(job, { ...probe, answer: "Check slump. name@example.org 9876543210 https://example.org" });
    const payload = JSON.parse(prompt.contents[0].parts[0].text);
    assert.equal(payload.question, questions[1]);
    assert.equal(payload.level, "Guided");
    assert.match(payload.answer, /Check slump/);
    assert.deepEqual(payload.role, job);
    for (const privateValue of [session.id, session.signature, practice.application, questions[0], questions[2], "example.org", "9876543210"]) {
        assert.equal(JSON.stringify(prompt).includes(privateValue), false);
    }
    assert.match(interviewPrompt(job, { ...probe, track: "hr" }).systemInstruction.parts[0].text, /individual contribution/);
});

test("invalid, duplicate and unsafe follow-up text is never presented for playback", () => {
    for (const question of [null, "", questions[0].toUpperCase(), "First? Second?", "Which?\nReply", "Go to https://site.example?",
        "Email a@b.com?", "Send 1234567890?", "No question", "<b>Why?</b>", "a".repeat(followUpLimit) + "?"]) {
        assert.equal(readFollowUp({ question }, questions), null);
    }
    assert.equal(readFollowUp({ question: "  How would you verify the reading? " }, questions), "How would you verify the reading?");
});

test("clarifications fit the existing three-question review and skipping preserves the original", () => {
    const first = "a".repeat(firstAnswerLimit);
    const follow = { question: "b".repeat(followUpLimit - 1) + "?", reply: "" };
    const room = answerLimit - withClarification(first, follow).length;
    assert.ok(room >= 100);
    const answer = withClarification(first, { ...follow, reply: "c".repeat(room) });
    assert.equal(answer.length, answerLimit);
    assert.ok(interviewRequest({ ...practice, session, action: "review", answers: [answer, "second", "third"] }));
    assert.equal(withClarification(first, null), first);
});

test("dictation punctuation alone should not use up a student's revision", () => {
    assert.equal(revisedAnswer("First.\n\nSecond.", "first second!"), false);
    assert.equal(revisedAnswer("First.", " "), false);
    assert.equal(revisedAnswer("First.", "First, I checked the baseline."), true);
    assert.equal(revisedAnswer("", "A revision from saved history."), true);
});
