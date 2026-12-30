import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { SupabaseClient } from "@supabase/supabase-js";

type Feature = "notes" | "plan" | "quiz" | "policy" | "rulebook" | "project" | "ats" | "career" |
    "matching" | "discovery" | "draft" | "interview_start" | "interview_review" | "interview_retry";
type Method = "generateContent" | "embedContent" | "batchEmbedContents";
type Call = { retry?: boolean; method: Method; body: string; validate?: (raw: unknown) => boolean };
type Result = { estimatedUsd?: number | null; status: number; text?: string; retry?: number; attempts?: number; reason?: string };
type Entry = { expires: number; result: Result };
type Flight = { controller: AbortController; promise: Promise<Result>; listeners: number };
const generation = "gemini-3.1-flash-lite";
const embedding = "gemini-embedding-001";
// Up to 30 published rules, each represented by 768 JSON numbers.
const maxBatchBytes = 768 * 1024;
const maxResponseBytes = 256 * 1024;
const ttl = 10 * 60_000;
const recovery: Record<Feature, string> = {
    notes: "resource_exercise", plan: "saved_plan", quiz: "saved_progress", policy: "published_rules",
    rulebook: "keyword_index", project: "repository_evidence", ats: "local_score", career: "saved_guidance",
    matching: "match_unavailable", discovery: "keyword_search", draft: "manual_draft",
    interview_start: "self_practice", interview_review: "keep_answers", interview_retry: "keep_answers",
};
const modelFor = (method: Method) => method === "generateContent" ? generation : embedding;
const count = (x: unknown): number | null => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : null;

// Text-only standard paid-tier reference rates per million tokens. This is not an invoice.
export function usageEstimate(method: Method, metadata: unknown, inputCharacters: number) {
    const m = (metadata ?? {}) as Record<string, unknown>;
    const total = count(m.totalTokenCount);
    const generating = method === "generateContent";
    const measured = count(m.promptTokenCount) ?? (!generating ? total : null);
    const input = measured ?? (generating ? null : Math.ceil(inputCharacters / 4));
    const cached = Math.min(count(m.cachedContentTokenCount) ?? 0, input ?? 0);
    const candidates = count(m.candidatesTokenCount);
    const output = !generating ? 0 : candidates !== null ? candidates + (count(m.thoughtsTokenCount) ?? 0)
        : total !== null && input !== null && total >= input ? total - input : null;
    const estimate = input === null || output === null ? null :
        ((input - cached) * (generating ? 0.25 : 0.15) + cached * 0.025 + output * 1.5) / 1e6;
    return { inputTokens: input, cachedTokens: cached, outputTokens: output, reportedTokens: total,
        tokenSource: measured === null ? (generating ? "unknown" : "estimated") : "provider",
        estimatedUsd: estimate === null ? null : Number(estimate.toFixed(9)) };
}

export function retrySeconds(header: string | null, fallback: number) {
    if (!header) return fallback;
    const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
    return Number.isFinite(seconds) ? Math.min(86400, Math.max(1, seconds)) : fallback;
}

async function bounded(response: Response, maxBytes: number) {
    if (!response.body || Number(response.headers.get("content-length")) > maxBytes) {
        await response.body?.cancel();
        return null;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes) {
                await reader.cancel();
                return null;
            }
            chunks.push(value);
        }
        return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } finally {
        reader.releaseLock();
    }
}

function embeddingLength(body: string) {
    const parsed = JSON.parse(body);
    let length = 0;
    for (const input of parsed.requests ?? [parsed]) {
        for (const part of input.content.parts) length += part.text.length;
    }
    return length;
}

function validContent(method: Method, raw: unknown, body: string) {
    if (!raw || typeof raw !== "object") return false;
    if (method === "generateContent") {
        const candidate = (raw as { candidates?: {finishReason: string; content?: {parts?: {thought?: boolean; text?: string}[]}}[] }).candidates?.[0];
        const parts = candidate?.content?.parts;
        if (candidate?.finishReason !== "STOP" || !Array.isArray(parts) || parts.length > 128) return false;
        try {
            return !!JSON.parse(parts.filter(p => !p.thought).map(p => p.text ?? "").join(""));
        } catch { return false; }
    }
    const json = JSON.parse(body);
    const list = json.requests ?? [json];
    const data = raw as { embeddings?: {values?: number[]}[]; embedding?: {values?: number[]} };
    const vectors = method === "batchEmbedContents" ? data.embeddings : [data.embedding];
    return Array.isArray(vectors) && vectors.length === list.length && vectors.every((v, i) =>
        Array.isArray(v?.values) && v.values.length === (list[i].outputDimensionality ?? 3072)
        && v.values.every(Number.isFinite) && v.values.some(Boolean));
}

function respond(result: Result) {
    const headers = new Headers({ "cache-control": "private, no-store", "content-type": "application/json",
        "x-ai-attempts": String(result.attempts ?? 0) });
    if (result.retry) headers.set("retry-after", String(result.retry));
    if (result.reason) headers.set("x-ai-reason", result.reason);
    return new Response(result.text ?? "{}", { status: result.status, headers });
}

// Each caller has its own cancellation signal. Only abort the shared operation when everyone leaves.
async function listen(flight: Flight, signal: AbortSignal) {
    signal.throwIfAborted();
    flight.listeners++;
    let abort!: () => void;
    try {
        const cancellation = new Promise<never>((_, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener("abort", abort, { once: true });
        });
        return await Promise.race([flight.promise, cancellation]);
    } finally {
        signal.removeEventListener("abort", abort);
        if (--flight.listeners === 0) flight.controller.abort(signal.reason);
    }
}

type Report = (db: SupabaseClient, event: Record<string, unknown>) => void;
export function createRuntime(report?: Report) {
    const cache = new Map<string, Entry>();
    const flights = new Map<string, Flight>();
    const pauses = new Map<string, number>();

    return function gateway(db: SupabaseClient, user: string, key: string, feature: Feature, revision = "") {
        const hash = (text: string) => createHmac("sha256", key).update("recruvia/ai/v1/" + text).digest("hex");
        async function run(call: Call, signal: AbortSignal) {
            signal.throwIfAborted();
            const { method, body } = call;
            const model = modelFor(method);
            const start = performance.now();
            const digest = hash(JSON.stringify([user, feature, model, method, revision, "en", body]));
            const group = hash(model);
            const record = (outcome: string, began = start, fields: object = {}) => {
                const event = {
                    feature, model, method, outcome,
                    ...(!["cache_hit", "success", "coalesced", "release_unavailable"].includes(outcome)
                        ? { recovery: method === "embedContent" && !["matching", "discovery"].includes(feature)
                            ? "keyword_search" : recovery[feature] } : {}),
                    durationMs: Math.round(performance.now() - began), ...fields,
                };
                console.info("recruvia_ai", JSON.stringify(event));
                report?.(db, event);
            };
            const cacheable = method === "embedContent" || (feature === "notes" && !!call.validate);
            const now = Date.now();
            for (const [id, entry] of cache) if (entry.expires <= now) cache.delete(id);
            for (const [id, until] of pauses) if (until <= now) pauses.delete(id);
            const cached = cacheable ? cache.get(digest) : undefined;
            const pending = flights.get(digest);
            // Re-check switches on hits too. Never return a cached result if the check failed.
            if (cached || (pending && !pending.controller.signal.aborted)) {
                const permission = requestSlot(randomUUID(), true, signal).catch(() => null);
                const [slot, shared] = await Promise.all([permission, cached ? cached.result : listen(pending!, signal)]);
                signal.throwIfAborted();
                if (slot !== 0) return respond(block(slot));
                record(cached ? "cache_hit" : "coalesced", start, { status: shared.status, savedUsd: shared.estimatedUsd });
                return respond(cached ? { ...shared, attempts: 0 } : shared);
            }
            const controller = new AbortController();
            const duration = method === "batchEmbedContents" ? 21000 : method === "embedContent" ? 14000 : 39000;
            const budget = AbortSignal.any([controller.signal, AbortSignal.timeout(duration)]);

            function block(slot: number | null): Result {
                if (slot === null) {
                    record("admission_unavailable");
                    return { status: 503, reason: "admission" };
                }
                if (slot === -2) {
                    record("paused");
                    return { status: 503, reason: "paused" };
                }
                record(slot < 0 ? "duplicate" : "user_limit");
                return { status: slot < 0 ? 409 : 429, retry: slot < 0 ? 3 : slot, reason: slot < 0 ? "duplicate" : "user" };
            }
            async function requestSlot(id: string, reuse: boolean, stop: AbortSignal) {
                const result = await db.rpc("ai_request", {
                    p_feature: feature, p_attempt: id, p_fingerprint: digest, p_reuse: reuse,
                }).abortSignal(AbortSignal.any([AbortSignal.timeout(3000), stop]));
                if (result.error || !Number.isInteger(result.data)) throw Error("Admission unavailable");
                return result.data as number;
            }
            async function release(id: string) {
                const result = await db.rpc("ai_admission", { p_attempt: id, p_fingerprint: digest, p_finish: true })
                    .abortSignal(AbortSignal.timeout(1500));
                if (result.error) throw Error("Release unavailable");
            }
            async function execute(): Promise<Result> {
                for (let attempt = 1; attempt <= 2; attempt++) {
                    const paused = pauses.get(group) ?? 0;
                    if (paused > Date.now()) {
                        record("cooldown");
                        return { status: 429, reason: "provider", retry: Math.max(1, Math.ceil((paused - Date.now()) / 1000)) };
                    }
                    const id = randomUUID();
                    const slot = await requestSlot(id, false, budget).catch(() => null);
                    if (slot !== 0) return block(slot);
                    const began = performance.now();
                    let status = 0;
                    let outcome = "network";
                    let usage: { estimatedUsd?: number | null; version?: string } = {};
                    try {
                        budget.throwIfAborted();
                        const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":" + method, {
                            method: "POST", cache: "no-store", signal: budget, body,
                            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
                        });
                        status = res.status;
                        if (!res.ok) {
                            outcome = status === 429 ? "quota" : "provider_error";
                            await res.body?.cancel().catch(() => {});
                            if (status === 429 || res.headers.has("retry-after")) {
                                const retry = retrySeconds(res.headers.get("retry-after"), 60);
                                pauses.set(group, Date.now() + retry * 1000);
                                return { status: status === 429 ? 429 : 503, reason: "provider", retry, attempts: attempt };
                            }
                            if (call.retry === false || attempt === 2 || ![502,503,504].includes(status)) return { status: 503, attempts: attempt };
                        } else {
                            outcome = "malformed";
                            const raw = await bounded(res, method === "batchEmbedContents" ? maxBatchBytes : maxResponseBytes);
                            if (raw) usage = {
                                ...usageEstimate(method, raw.usageMetadata, method === "generateContent" ? 0 : embeddingLength(body)),
                                ...(typeof raw.modelVersion === "string" && /^gemini-[\w.-]{1,60}$/.test(raw.modelVersion)
                                    ? { version: raw.modelVersion } : {}),
                            };
                            if (!validContent(method, raw, body) || (call.validate && !call.validate(raw))) {
                                return { status: 502, reason: "invalid", attempts: attempt };
                            }
                            outcome = "success";
                            // Do not cache provider metadata or internal reasoning parts.
                            const payload = method === "generateContent" ? {
                                candidates: [{ finishReason: "STOP", content: { parts: raw.candidates[0].content.parts
                                    .filter((p: { thought?: boolean }) => !p.thought).map((p: { text: string }) => ({text:p.text})) } }],
                            } : method === "embedContent" ? { embedding: { values: raw.embedding.values } } : { embeddings: raw.embeddings.map((v: {values: number[]}) => ({values: v.values})) };
                            return { status, estimatedUsd: usage.estimatedUsd, text: JSON.stringify(payload), attempts: attempt };
                        }
                    } catch {
                        if (budget.aborted) outcome = budget.reason?.name === "TimeoutError" ? "timeout" : "cancelled";
                        return { status: outcome === "timeout" ? 504 : outcome === "malformed" ? 502 : 503, attempts: attempt };
                    } finally {
                        record(outcome, began, { attempt, status, ...usage });
                        await release(id).catch(() => record("release_unavailable"));
                    }
                    await sleep(350 + Math.random() * 350, undefined, { signal: budget }).catch(() => {});
                    if (budget.aborted) return { status: 504, attempts: attempt };
                }
                return { status: 503 };
            }

            const promise = execute().then(result => {
                if (cacheable && result.status === 200 && result.text && result.text.length <= 65536 && !budget.aborted) {
                    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
                    cache.set(digest, { expires: Date.now() + ttl, result });
                }
                return result;
            }).finally(() => {
                if (flights.get(digest)?.controller === controller) flights.delete(digest);
            });
            const flight = { controller, promise, listeners: 0 };
            flights.set(digest, flight);
            return respond(await listen(flight, signal));
        }
        return {
            generate: (body: unknown, signal: AbortSignal, validate?: Call["validate"], retry = true) =>
                run({ method: "generateContent", body: JSON.stringify(body), validate, retry }, signal),
            embed: (body: unknown, signal: AbortSignal) => run({ method: "embedContent", body: JSON.stringify(body) }, signal),
            batch: (body: unknown, signal: AbortSignal) => run({ method: "batchEmbedContents", body: JSON.stringify(body) }, signal),
        };
    };
}

export type AIClient = ReturnType<ReturnType<typeof createRuntime>>;

export function aiProblem(res: Response, fallback: string) {
    const wait = Number(res.headers.get("retry-after"));
    const message = res.headers.get("x-ai-reason") === "paused" ? "The placement office has paused this AI feature. Try again later."
        : res.status === 409 ? "This request is already running. Check again shortly."
        : res.status === 429 || (res.status === 503 && wait > 0) ? (res.headers.get("x-ai-reason") === "user" ? "Your AI usage limit was reached." : "Gemini is busy.") +
            (wait ? " Try again in " + (wait < 60 ? wait + " seconds." : Math.ceil(wait / 60) + " minutes.") : " Try later.")
        : res.status === 504 ? "Gemini took too long. Please try again." : fallback;
    return Response.json({error: message}, {status: res.status, headers: {
        "Cache-Control": "private, no-store", ...(wait ? {"Retry-After":String(wait)} : {}),
    }});
}
