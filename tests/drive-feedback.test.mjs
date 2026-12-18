import test from "node:test";
import assert from "node:assert/strict";
import { feedbackResults, prepareFeedback } from "../src/lib/drive-feedback.ts";

const review = {
    experience_rating: 4, difficulty_level: 3,
    feedback_text: "Clear instructions", preparation_tips: "", rounds: [],
};
const round = { name: "Technical", difficulty: 5, questions: "SQL joins" };

test("feedback requires a final result other than absence", () => {
    for (const result of ["accepted", "declined", "rejected", "offer_expired"]) assert.equal(feedbackResults.has(result), true);
    for (const result of ["applied", "interviewing", "offered", "absent", ""]) assert.equal(feedbackResults.has(result), false);
});

test("screening reviews need no round or tips, and writes omit author and drive IDs", () => {
    assert.deepEqual(prepareFeedback({ ...review, reviewer_id: "abc", job_id: "job", created_at: "forged" }), { payload: review });
});

test("round order and question topics survive trimming and edits", () => {
    const other = { ...round, difficulty: 1, name: "HR", questions: "" };
    const result = prepareFeedback({ ...review, preparation_tips: "  Read up  ",
        rounds: [{ ...round, name: "  Technical  ", questions: " SQL joins ", key: "local" }, other] });
    assert.deepEqual(result.payload, { ...review, preparation_tips: "Read up", rounds: [round, other] });
});

test("bad ratings, empty answers and oversized input cannot be submitted", () => {
    for (const change of [
        { experience_rating: 0 }, { difficulty_level: 1.5 }, { difficulty_level: 6 },
        { feedback_text: " \n " }, { feedback_text: "a".repeat(2001) }, { preparation_tips: "b".repeat(1001) },
        { rounds: Array(9).fill(round) }, { rounds: [{ ...round, difficulty: NaN }] },
        { rounds: [round, { ...round, name: " " }] }, { rounds: [{ ...round, questions: "w".repeat(801) }] },
    ]) assert.ok(prepareFeedback({ ...review, ...change }).error);
    assert.ok(prepareFeedback({ ...review, rounds: Array(8).fill(round) }).payload);
});
