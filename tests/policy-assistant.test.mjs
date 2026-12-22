import test from "node:test";
import assert from "node:assert/strict";
import { policyPrompt, policyQuestion, policyReply } from "../src/lib/policy-assistant.ts";
import { isRulebook, ruleProblem } from "../src/lib/placement-rules.ts";

const hits = [
    { id: 6, title: "Offers", rule: "Accepting an offer ends new applications.", explanation: "Acceptance stops further applications.", fts_rank: 1, semantic_rank: 1 },
    { id: 7, title: "Placement rule", rule: "Bring a campus ID.", explanation: "Bring a campus ID.", fts_rank: null, semantic_rank: 2 },
];

test("chat accepts one short follow-up without identifiers, arbitrary sources or account fields", () => {
    const input = { question: "  Can I   apply? ", previous: "What if I have an offer?" };
    assert.deepEqual(policyQuestion(input), { ...input, question: "Can I apply?" });
    for (const question of ["", "  ", "x".repeat(301), "Call 12345 12345", "Tell me about 4MH23IS001", "ask staff@school.test", "https://example.com/"]) {
        assert.equal(policyQuestion({ question }), null);
        assert.equal(policyQuestion({ ...input, previous: question }), null);
    }
    assert.equal(policyQuestion({ ...input, role: "tpo" }), null);
    assert.equal(policyQuestion({ ...input, sources: hits }), null);
});

test("the evidence prompt contains only the question, optional context and current published text", () => {
    const prompt = policyPrompt({ question: "What should I bring?" }, hits);
    const payload = JSON.parse(prompt.contents[0].parts[0].text);
    assert.deepEqual(payload.rules, hits.map(({ id, rule }) => ({ id, rule })));
    assert.equal(payload.question, "What should I bring?");
});

test("Gemini may select sources but cannot write policy, quote a missing rule or add unsupported text", () => {
    const result = policyReply(4, hits, true, { ids: [7], text: "Invented exception" });
    assert.equal(result.version, 4);
    assert.equal(result.mode, "answer");
    assert.deepEqual(result.sources.map(s => s.rule), ["Bring a campus ID."]);
    assert.ok(!JSON.stringify(result).includes("Invented"));
    for (const ids of [[7, 8], [7, 7], [0], ["6"], null]) {
        const fallback = policyReply(4, hits, false, { ids });
        assert.equal(fallback.mode, "related");
        assert.deepEqual(fallback.sources.map(s => s.id), [6]);
        assert.equal(fallback.sources[0].explanation, null);
    }
    assert.equal(policyReply(4, hits, true, { ids: [] }).mode, "unknown");
    assert.equal(policyReply(4, [], false, null).mode, "unknown");
});

test("rulebook drafts and publication receipts are bounded and unambiguous", () => {
    assert.equal(ruleProblem(["Rule one", "Rule two"]), "");
    for (const bad of [[], [" "], [" Check in", "check  IN "], ["x".repeat(501)], Array.from({length:31}, (_,i) => "Rule " + i)]) {
        assert.ok(ruleProblem(bad));
    }
    const current = { version: 3, publishedAt: null, rules: ["Attend"], indexed: 1, history: [{ version: 2, rules: ["Old"] }] };
    assert.equal(isRulebook(current), true);
    assert.equal(isRulebook({ ...current, indexed: 2 }), false);
    assert.equal(isRulebook({ ...current, history: [{}] }), false);
});
