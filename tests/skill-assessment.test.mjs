import test from "node:test";
import assert from "node:assert/strict";
import { mastery, missed, quizPrompt, readQuiz } from "../src/lib/skill-assessment.ts";
import { studyRequest } from "../src/lib/gemini-skill-plan.ts";

const questions = Array.from({ length: 5 }, (_, i) => ({
    question: "Question " + i, choices: ["first", "second", "third", "fourth"],
    correct: i % 4, topic: "Topic " + i, explanation: "How it works", revision: "Practise this",
}));
const last = { answers: [0, 3, 2, 0, 0], score: 60, questions, id: "private-id" };

test("requests can select only one required skill by position", () => {
    const input = { job: "7a6f27fd-47ac-4fa6-becb-a3d36b3a4b9d", revision: "a".repeat(32), id: null, days: 14, minutes: 30 };
    assert.equal(studyRequest(input).quizIndex, null);
    assert.equal(studyRequest({ ...input, quizIndex: 0 }).quizIndex, 0);
    for (const quizIndex of ["2", -1, 100, null, 2.5]) assert.equal(studyRequest({ ...input, quizIndex }), null);
    for (const patch of [{ notesIndex: 1 }, { student: "another" }, { skill: "Custom" }, { score: 100 }]) {
        assert.equal(studyRequest({ ...input, quizIndex: 2, ...patch }), null);
    }
});

test("shuffling preserves the correct option and drops unexpected model fields", () => {
    const quiz = readQuiz({ questions: questions.map(q => ({ ...q, unsafe: true })) }, null);
    assert.equal(quiz.length, 5);
    quiz.forEach((q, i) => {
        assert.equal(q.choices[q.correct], questions[i].choices[questions[i].correct]);
        assert.deepEqual([...q.choices].sort(), [...questions[i].choices].sort());
        assert.equal(Object.hasOwn(q, "unsafe"), false);
    });
});

test("malformed, repeated and previously seen questions are refused", () => {
    assert.equal(readQuiz({ questions }, last), null);
    assert.equal(readQuiz({ questions: questions.slice(1) }, null), null);
    for (const patch of [{ correct: 4 }, { correct: 0.5 }, { question: " question  2 " }, { topic: "" },
        { choices: ["YES", " yes", "other", "no"] }, { revision: "https://example.org" }, { explanation: null }]) {
        assert.equal(readQuiz({ questions: [{ ...questions[0], ...patch }, ...questions.slice(1)] }, null), null);
    }
});

test("the prompt adapts to missed topics and omits identifiers, scores and answer keys", () => {
    assert.deepEqual(missed(last).map(q => q.topic), ["Topic 1", "Topic 3"]);
    assert.deepEqual(missed(null), []);
    const role = { title: "Developer", description: "Write SQL. test@example.org 4MH23IS001", id: "123" };
    const prompt = quizPrompt("SQL", role, { last, level: "Applied" });
    const body = prompt.contents[0].parts[0].text;
    assert.deepEqual(JSON.parse(body).weakTopics, ["Topic 1", "Topic 3"]);
    assert.doesNotMatch(body, /private-id|example.org|4MH|answers|correct|score|123/);
    assert.match(prompt.systemInstruction.parts[0].text, /diagnosis/);
    assert.match(quizPrompt("SQL", role, { last: null, level: "Challenge" }).systemInstruction.parts[0].text, /trade-offs/);
});

test("only two consecutive high scores count as mastery and the rolling average uses three attempts", () => {
    const progress = (...scores) => mastery(scores.map(score => ({ score })));
    assert.deepEqual(progress(), { average: null, label: "New skill" });
    assert.equal(progress(100).label, "Developing");
    assert.equal(progress(40, 100, 100).label, "Needs revision");
    assert.equal(progress(80, 60, 100).label, "Developing");
    assert.deepEqual(progress(80, 100, 40, 0), { average: 73, label: "Mastered in practice" });
});
