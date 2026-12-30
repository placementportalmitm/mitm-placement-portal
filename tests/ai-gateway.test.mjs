import test from "node:test";
import { summarize } from "../scripts/ai-usage.mjs";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createRuntime, usageEstimate, retrySeconds, aiProblem } from "../src/lib/ai-gateway.ts";

const prompt = { contents: [{ parts: [{ text: "private-content" }] }] };
const vector = { content: prompt.contents[0], outputDimensionality: 3 };
const signal = new AbortController().signal;
const response = () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "private-thought" }, { text: '{"ok":true}' }] } }],
    usageMetadata: { totalTokenCount: 12, promptTokenCount: 7, candidatesTokenCount: 3, thoughtsTokenCount: 2 },
});
const validate = raw => JSON.parse(raw.candidates[0].content.parts.at(-1).text).ok;
function setup(t, transport = response, admission = () => 0) {
    const logs = [], attempts = [];
    const gateway = createRuntime();
    t.mock.method(console, "info", (name, text) => { assert.equal(name, "recruvia_ai"); logs.push(JSON.parse(text)); });
    const provider = t.mock.method(globalThis, "fetch", async (...args) => transport(...args));
    const db = { rpc(name, args) {
        assert.equal(name, args.p_finish ? "ai_admission" : "ai_request");
        assert.match(args.p_fingerprint, /^[a-f0-9]{64}$/);
        if (!args.p_reuse) attempts.push(args);
        return { abortSignal: async () => ({ data: admission(args), error: null }) };
    }};
    const client = (feature = "notes", user = "private-student", revision = "1", key = "private-key") =>
        gateway(db, user, key, feature, revision);
    return { logs, attempts, provider, client };
}

test("notes reuse requires full validation, identical author, key, context, revision and live TTL", async t => {
    const { client, logs, attempts, provider } = setup(t);
    const original = Date.now();
    let now = original;
    t.mock.method(Date, "now", () => now);
    const ask = (ai = client(), body = prompt) => ai.generate(body, signal, validate);
    assert.equal((await ask()).status, 200);
    const cached = await ask();
    assert.equal(cached.headers.get("x-ai-attempts"), "0");
    assert.match(cached.headers.get("cache-control"), /no-store/);
    assert.doesNotMatch(await cached.text(), /private-thought|usageMetadata/);
    await ask(client("notes", "other"));
    await ask(client("notes", undefined, "2"));
    await ask(client("notes", undefined, undefined, "new-key"));
    await ask(client(), { ...prompt, programme: "MBA" });
    now += 600001;
    await ask();
    assert.equal(provider.mock.callCount(), 6);
    assert.equal(attempts.length, 12);
    assert.equal(logs.filter(e => e.outcome === "cache_hit").length, 1);
    assert.doesNotMatch(JSON.stringify([logs, attempts]), /private-|MBA/);
    assert.equal(logs[0].outputTokens, 5);
    assert.equal(logs[0].tokenSource, "provider");
});

test("private results, drafts, quizzes and unvalidated notes never become cache entries", async t => {
    const { client, provider } = setup(t);
    const features = ["quiz", "plan", "career", "draft", "project", "interview_review", "ats", "policy", "notes"];
    for (const name of features) for (let n = 0; n < 2; n++) {
        assert.ok((await client(name).generate(prompt, signal)).ok);
    }
    assert.equal(provider.mock.callCount(), features.length * 2);
});

test("simultaneous students share only their own in-flight requests and receive independent bodies", async t => {
    const { client, logs, provider } = setup(t);
    const burst = await Promise.all(Array.from({ length: 40 }, (_, i) =>
        client("interview_review", String(i % 5)).generate(prompt, signal)));
    for (const res of burst) assert.ok((await res.json()).candidates.length);
    assert.equal(provider.mock.callCount(), 5);
    assert.equal(logs.filter(e => e.outcome === "coalesced").length, 35);
});

test("leaving one tab preserves other listeners and the last timeout releases the lease", async t => {
    const { client, attempts, logs } = setup(t, async (_, init) => {
        await sleep(20, undefined, { signal: init.signal });
        return response();
    });
    const ai = client("draft");
    const first = new AbortController();
    const pending = ai.generate(prompt, first.signal);
    const live = ai.generate(prompt, signal);
    first.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.ok((await live).ok);
    const last = new AbortController();
    const timed = ai.generate(prompt, last.signal);
    await sleep(1);
    last.abort(new DOMException("Timeout", "TimeoutError"));
    await assert.rejects(timed, { name: "TimeoutError" });
    await sleep(5);
    assert.equal(logs.at(-1).outcome, "timeout");
    assert.equal(attempts.filter(a => a.p_finish).length, 2);
    assert.ok((await ai.generate(prompt, signal)).ok);
});

test("429 respects Retry-After, pauses the affected key and model, then recovers", async t => {
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    const { client, provider } = setup(t, () => new Response(null, { status: 429, headers: { "Retry-After": "8" } }));
    const res = await client().generate(prompt, signal);
    assert.equal(res.status, 429);
    assert.equal(aiProblem(res, "Try again").headers.get("retry-after"), "8");
    assert.equal((await client("career", "other").generate(prompt, signal)).status, 429);
    assert.equal(provider.mock.callCount(), 1);
    provider.mock.mockImplementation(response);
    assert.ok((await client("career", "other", "1", "other-key").generate(prompt, signal)).ok);
    now += 8100;
    assert.ok((await client().generate(prompt, signal)).ok);
    assert.equal(retrySeconds("999999", 60), 86400);
    assert.equal(retrySeconds("invalid", 60), 60);
    assert.equal(retrySeconds(new Date(now + 8000).toUTCString(), 60), 8);
});

test("transient provider errors use one new admission, repair mode never retries", async t => {
    let count = 0;
    const { client, provider, attempts } = setup(t, () => ++count === 2 ? response() : new Response(null, { status: 503 }));
    const res = await client().generate(prompt, signal);
    assert.equal(res.headers.get("x-ai-attempts"), "2");
    assert.ok(res.ok);
    assert.equal((await client().generate(prompt, signal, undefined, false)).status, 503);
    assert.equal(provider.mock.callCount(), 3);
    assert.equal(new Set(attempts.map(a => a.p_attempt)).size, 3);
});

test("duplicate, limited and unavailable admission never contact Gemini", async t => {
    const results = [-1, 46, null];
    const { client, provider } = setup(t, response, () => results.shift());
    for (const expected of [409, 429, 503]) {
        const res = await client().generate(prompt, signal);
        assert.equal(res.status, expected);
        if (expected === 429) assert.match((await aiProblem(res, "Unavailable").json()).error, /46 seconds/);
    }
    assert.equal(provider.mock.callCount(), 0);
});

test("invalid, truncated, oversized and incomplete notes cannot poison the cache", async t => {
    const responses = [new Response("Not JSON"), new Response("a".repeat(270000)),
        Response.json({ candidates: [{ finishReason: "MAX_TOKENS" }] }), response(), response()];
    const { client, provider } = setup(t, () => responses.shift());
    for (let i = 0; i < 4; i++) assert.equal((await client().generate(prompt, signal, () => false)).status, 502);
    assert.ok((await client().generate(prompt, signal, validate)).ok);
    assert.equal(provider.mock.callCount(), 5);
});

test("embedding vectors are validated, scoped and estimated separately from measured generation", async t => {
    const { client, provider, logs } = setup(t, () => Response.json({ embedding: { values: [1, 2, 3] } }));
    const ai = client("discovery");
    assert.equal((await ai.embed({ ...vector, outputDimensionality: 2 }, signal)).status, 502);
    assert.equal((await ai.embed(vector, signal)).status, 200);
    assert.equal((await ai.embed(vector, signal)).status, 200);
    assert.equal((await client("discovery", "other").embed(vector, signal)).status, 200);
    assert.equal(provider.mock.callCount(), 3);
    assert.equal(logs[1].tokenSource, "estimated");
    assert.equal(logs[1].inputTokens, 4);
    assert.equal(logs[1].estimatedUsd, 0.0000006);
    assert.equal(usageEstimate("generateContent", {}, 100).estimatedUsd, null);
    assert.equal(usageEstimate("generateContent", { promptTokenCount: 1000, cachedContentTokenCount: 200,
        candidatesTokenCount: 80, thoughtsTokenCount: 20 }, 0).estimatedUsd, 0.000355);
});

test("usage reports count only upstream attempts for price and latency, suppress unsafe labels and separate estimates", async () => {
    const line = overrides => "recruvia_ai " + JSON.stringify({
        feature: "policy", method: "generateContent", model: "gemini-3.1-flash-lite",
        outcome: "success", durationMs: 410, ...overrides,
    });
    const rows = await summarize([
        "not a telemetry event", line({ outcome: "coalesced" }), line({ outcome: "private" }),
        line({ feature: "private" }), "{", line({ outcome: "provider_error", attempt: 1, durationMs: 100 }),
        JSON.stringify({ message: line({ attempt: 2, tokenSource: "provider", inputTokens: 50, outputTokens: 5,
            estimatedUsd: 0.00002, unexpected: "private" }) }),
        line({ model: "gemini-embedding-001", method: "embedContent", attempt: 1,
            tokenSource: "estimated", inputTokens: 12, estimatedUsd: 0.0000018 }),
    ]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].attempts, 2);
    assert.equal(rows[0].retries, 1);
    assert.equal(rows[0].unpricedAttempts, 1);
    assert.equal(rows[0].outcomes.coalesced, 1);
    assert.equal(rows[0].estimatedUsd, 0.00002);
    assert.equal(rows[0].measuredInputTokens, 50);
    assert.equal(rows[0].p50Ms, 100);
    assert.equal(rows[0].p95Ms, 410);
    assert.equal(rows[1].estimatedInputTokens, 12);
    assert.equal(rows[1].measuredInputTokens, 0);
    assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test("a full 30-rule index fits the batch budget and rejects missing or malformed vectors", async t => {
    const requests = Array.from({ length: 30 }, () => ({ ...vector, outputDimensionality: 768 }));
    const embeddings = requests.map(() => ({ values: Array(768).fill(-0.123456789) }));
    assert.ok(JSON.stringify(embeddings).length > 256 * 1024);
    const { client, logs } = setup(t, () => Response.json({ embeddings }));
    const index = () => client("rulebook").batch({ requests }, signal);
    assert.ok((await index()).ok);
    assert.equal(logs[0].inputTokens, Math.ceil(30 * "private-content".length / 4));
    embeddings.pop();
    assert.equal((await index()).status, 502);
});

test("a provider network failure releases the slot without issuing a second billable attempt", async t => {
    const { client, attempts, provider, logs } = setup(t, () => { throw Error("private-network-address"); });
    const res = await client("ats").generate(prompt, signal);
    assert.equal(res.status, 503);
    assert.equal(attempts.at(-1).p_finish, true);
    assert.equal(provider.mock.callCount(), 1);
    assert.equal(logs[0].recovery, "local_score");
    assert.doesNotMatch(JSON.stringify(logs), /private/);
});

test("pausing a feature blocks even warm results and misses until an authorized resume", async t => {
    let paused = false;
    const {client,provider,logs}=setup(t,response,args=>paused && args.p_feature==="notes" ? -2 : 0);
    const ai=client();
    assert.ok((await ai.generate(prompt,signal,validate)).ok);
    paused=true;
    for(const body of [prompt,{other:true}]){
        const res=await ai.generate(body,signal,validate);
        assert.equal(res.status,503);
        assert.match((await aiProblem(res,"Unavailable").json()).error,/paused/);
    }
    assert.equal(provider.mock.callCount(),1);
    paused=false;
    assert.ok((await ai.generate(prompt,signal,validate)).ok);
    assert.equal(logs.at(-1).outcome,"cache_hit");
    assert.equal(logs.at(-1).savedUsd,logs[0].estimatedUsd);
    assert.equal(provider.mock.callCount(),1);
});
