// Optional live calibration. Uses only the fixed, fictional examples below. No student access.
// Run with node --env-file=.env.local scripts/evaluate-interviews.mjs (five Gemini requests).
import { interviewPrompt } from "../src/lib/gemini-interview.ts";
import { readCoaching } from "../src/lib/mock-interview.ts";
import { readCandidate } from "../src/lib/gemini-job-description.ts";
import assert from "node:assert/strict";

const examples = [
    ["SQL", "Data analyst", "technical", "Count distinct customers with paid orders. Explain duplicate and null handling and a trade-off.",
        "I like playing tennis.", "Use COUNT(customer_id) filtered to paid orders.",
        "SELECT COUNT(DISTINCT customer_id) FROM orders WHERE status='paid'. DISTINCT removes repeat buyers, COUNT skips nulls. This costs more than a row count but measures buyers. Test two paid orders for one buyer plus one null. Expect one."],
    ["Quality control", "Civil site engineer", "technical", "How would you investigate a suspicious test result before accepting a concrete batch? Explain the trade-off.",
        "Accept it.", "I would ask the lab for another test.",
        "Hold acceptance, trace the batch and compare the result to the project specification. Check sample identity, curing and equipment records. Escalate deviations to the engineer for approved retesting. The delay costs time but avoids accepting defective material. Document the decision."],
    ["Marketing", "MBA marketing associate", "technical", "How would you test a promotion's incremental profit and decide whether to scale it?",
        "Marketing is fun.", "Look at how much sales went up.",
        "Randomly assign comparable customers to offer and control groups. Compare contribution per customer after discounts, returns and campaign costs over the same period. Check uncertainty and repeat purchase. Holding out customers loses short-term sales but isolates lift. Expand only with reliable positive incremental profit."],
    ["Teamwork", "Project associate", "hr", "Describe a team disagreement, your own actions, the result and what you learned.",
        "I have no example.", "Our team disagreed on dates. We met and chose one.",
        "During a class project our designer wanted another week but the demo date was fixed. I interviewed both leads and negotiated a reduced scope. I tracked delivery daily. We demonstrated all three core tasks on time, verified by our checklist. Next time I would agree on essentials before planning."],
];

const key = process.env.GEMINI_API_KEY?.trim();
assert.ok(key, "A Gemini key is required");
async function measure([skill, title, track, question, ...answers]) {
    const questions = answers.map(() => question);
    const body = interviewPrompt({ title, skills: [skill], description: null },
        { action: "review", track, session: { questions }, answers });
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent", {
        method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(42000),
    });
    assert.ok(res.ok, "Provider response " + res.status);
    const reviews = readCoaching(await readCandidate(res), questions, [skill], "Standard");
    assert.ok(reviews, "Expected three complete reviews");
    const scores = reviews.map(r => r.score);
    console.log(skill, scores);
    return scores;
}
const results = [];
for (const row of [...examples, examples[0]]) results.push(await measure(row));
console.log("SQL repeat absolute differences", results[0].map((n, i) => Math.abs(n - results.at(-1)[i])));
for (const [weak, partial, strong] of results) assert.ok(weak < partial && partial < strong, "Review scoring order");
