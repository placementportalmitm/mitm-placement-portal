import test from "node:test";
import assert from "node:assert/strict";
import { acceptanceFor, isPlacementRules } from "../src/lib/placement-rules.ts";

const policy = { version: 2, rules: ["First rule", "Second rule", "Third rule"] };

test("a missing or invalid checklist cannot be acknowledged", () => {
    for (const value of [null, {}, { ...policy, version: 0 }, { ...policy, rules: [] },
        { ...policy, rules: [" "] }, { ...policy, rules: [false] }]) {
        assert.equal(isPlacementRules(value), false);
        assert.equal(acceptanceFor(value, new Set()), null);
    }
});

test("every valid rule must be explicitly confirmed", () => {
    for (const selection of [[], [0], [0, 1], [0, 1, 4], [0, 2, 2]]) {
        assert.equal(acceptanceFor(policy, new Set(selection)), null);
    }
});

test("submitted wording follows the published order and leaves the timestamp to Supabase", () => {
    const checked = new Set([2, 0, 1]);
    assert.deepEqual(acceptanceFor(policy, checked), { rules_version: 2, accepted_rules: policy.rules });
    checked.delete(0);
    assert.equal(acceptanceFor(policy, checked), null);
});
