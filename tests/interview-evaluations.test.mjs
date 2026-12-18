import test from "node:test";
import assert from "node:assert/strict";
import { evaluationInput, suggestedRounds } from "../src/lib/interview-evaluations.ts";

const saved = { round_name: "Technical 1", revision: 2 };
const history = { read_only: false, evaluations: [saved], rounds: ["Technical 1", "HR", "Technical 2"] };

function fields(changes = {}) {
    const data = new FormData();
    for (const [key, value] of Object.entries({
        round: "  Technical   2  ", technical: "4", communication: "3", recommendation: "hold",
        feedback: "  Review examples  ", recruiter_id: "forged", status: "rejected", ...changes,
    })) data.set(key, value);
    return data;
}

test("current interview is suggested first, skipping saved and duplicate rounds", () => {
    assert.deepEqual(suggestedRounds(history, " Technical  2"), ["Technical 2", "HR"]);
    assert.deepEqual(suggestedRounds(history, null), ["HR", "Technical 2"]);
    assert.deepEqual(suggestedRounds(history, "TECHNICAL 1"), ["HR", "Technical 2"]);
});

test("only private fields go into the save request and the original round is fixed on edit", () => {
    assert.deepEqual(evaluationInput(fields(), history, null), {
        p_round: "Technical 2", p_technical: 4, p_communication: 3,
        p_recommendation: "hold", p_feedback: "Review examples", p_revision: 0,
    });
    const update = evaluationInput(fields({ feedback: "" }), history, saved);
    assert.equal(update.p_round, saved.round_name);
    assert.equal(update.p_revision, 2);
    assert.equal(update.p_feedback, "");
});

test("blank, invalid, oversized and duplicate entries fail validation", () => {
    for (const patch of [
        { round: "  " }, { round: "technical   1" }, { round: "a".repeat(81) },
        { technical: "0" }, { communication: "6" }, { technical: "1.5" }, { communication: "" },
        { feedback: "a".repeat(2001) }, { recommendation: "" }, { recommendation: "constructor" },
    ]) assert.equal(typeof evaluationInput(fields(patch), history, null), "string");
    assert.match(evaluationInput(fields(), { ...history, read_only: true }, saved), /read-only/);
});

test("each recommendation works without a status change", () => {
    for (const recommendation of ["advance", "hold", "do_not_advance"]) {
        const result = evaluationInput(fields({ recommendation, technical: "1", communication: "5" }), history, null);
        assert.equal(result.p_recommendation, recommendation);
        assert.equal("status" in result, false);
    }
});
