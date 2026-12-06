import assert from "node:assert/strict";
import test from "node:test";
import { compareSkills, parseSkills } from "../src/lib/skill-matching.ts";

test("required skills keep the first spelling and ignore blank or duplicate entries", () => {
    assert.deepEqual(parseSkills(" React, react.js; Next.js\nNextJS,  , PostgreSQL | Postgres"), [
        "React", "Next.js", "PostgreSQL",
    ]);
    assert.deepEqual(parseSkills(", ; | "), []);
});

test("matches listed aliases in drive order without treating substrings as skills", () => {
    const required = ["Node.js", "Java", "C", "C++", "Tailwind CSS", "C#"];
    assert.deepEqual(compareSkills(required, "Tailwind, JavaScript, c++, NODE, nodejs"), {
        matched: ["Node.js", "C++", "Tailwind CSS"],
        missing: ["Java", "C", "C#"],
    });
});

test("reports exact coverage independently of AI similarity", () => {
    const required = ["React", "Next.js", "Node.js", "PostgreSQL", "Tailwind CSS"];
    assert.deepEqual(compareSkills(required, "React,python,next.js"), {
        matched: ["React", "Next.js"],
        missing: ["Node.js", "PostgreSQL", "Tailwind CSS"],
    });
    assert.deepEqual(compareSkills(required, ""), { matched: [], missing: required });
});
