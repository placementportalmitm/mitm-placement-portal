// Read one JSON or text log event per line. Never echo source lines, user data or arbitrary labels.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const features = new Set(["notes","plan","quiz","policy","rulebook","project","ats","career","matching",
    "discovery","draft","interview_start","interview_review","interview_retry"]);
const models = new Set(["gemini-3.1-flash-lite", "gemini-embedding-001"]);
const methods = new Set(["generateContent","embedContent","batchEmbedContents"]);
const outcomes = new Set(["paused","cache_hit","coalesced","user_limit","duplicate","cooldown","admission_unavailable",
    "release_unavailable","success","timeout","cancelled","malformed","network","quota","provider_error"]);
const number = n => Number.isFinite(n) && n >= 0;

function parse(line) {
    try {
        const message = line.trimStart().startsWith("{") ? JSON.parse(line)?.message : line;
        if (typeof message !== "string") return null;
        const match = /\brecruvia_ai\s+(\{[^{}]*\})\s*$/.exec(message);
        if (!match) return null;
        const e = JSON.parse(match[1]);
        if (!features.has(e.feature) || !models.has(e.model) || !methods.has(e.method)
            || !outcomes.has(e.outcome) || !number(e.durationMs)) return null;
        return e;
    } catch { return null; }
}

export async function summarize(lines) {
    const groups = new Map();
    for await (const line of lines) {
        const event = parse(line);
        if (!event) continue;
        const { feature, model, method, outcome } = event;
        const key = [feature, model, method].join("/");
        if (!groups.has(key)) groups.set(key, { feature, model, method, attempts: 0, retries: 0,
            outcomes: {}, measuredInputTokens: 0, measuredOutputTokens: 0, cachedInputTokens: 0,
            estimatedInputTokens: 0, estimatedUsd: 0, unpricedAttempts: 0, times: [] });
        const group = groups.get(key);
        group.outcomes[outcome] = (group.outcomes[outcome] ?? 0) + 1;
        if (event.attempt !== 1 && event.attempt !== 2) continue;
        group.times.push(event.durationMs);
        group.attempts++;
        if (event.attempt === 2) group.retries++;
        if (event.tokenSource === "provider") {
            if (number(event.inputTokens)) group.measuredInputTokens += event.inputTokens;
            if (number(event.outputTokens)) group.measuredOutputTokens += event.outputTokens;
            if (number(event.cachedTokens)) group.cachedInputTokens += event.cachedTokens;
        } else if (event.tokenSource === "estimated" && number(event.inputTokens)) {
            group.estimatedInputTokens += event.inputTokens;
        }
        if (number(event.estimatedUsd)) group.estimatedUsd += event.estimatedUsd;
        else group.unpricedAttempts++;
    }
    return [...groups.values()].map(({ times, ...rest }) => {
        times.sort((a,b) => a-b);
        const percentile = p => times[Math.ceil(p * times.length) - 1] ?? null;
        return { ...rest, estimatedUsd: rest.attempts === rest.unpricedAttempts ? null : Number(rest.estimatedUsd.toFixed(9)),
            p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const input = process.argv[2] ? createReadStream(process.argv[2], "utf8") : process.stdin;
    const groups = await summarize(createInterface({ input, crlfDelay: Infinity }));
    console.log(JSON.stringify(groups, null, 2));
    if (!groups.length) {
        console.error("No valid recruvia_ai events found. Supply plain output or exported JSON lines with a message field.");
        process.exitCode = 1;
    }
}
