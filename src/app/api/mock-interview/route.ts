import { programmes } from "@/lib/programmes";
import { programmeInstruction, studentContext } from "@/lib/programme-learning";
import { withGuidance } from "@/lib/hybrid-guidance";
import { createClient } from "@supabase/supabase-js";
import { setTimeout as wait } from "node:timers/promises";
import { readCandidate } from "@/lib/gemini-job-description";
import { interviewPrompt, issueSession, validSession } from "@/lib/gemini-interview";
import { type Attempt, interviewRequest, practicePlan, readCoaching, readQuestions } from "@/lib/mock-interview";

export const maxDuration = 60;

const model = "gemini-3.1-flash-lite";
const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";
const unavailable = "Gemini is unavailable. Please try again in a moment.";
const limit = "Practice request limit reached. Wait a minute and try again.";

function reply(body: object, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readRequest(request: Request) {
    const max = 65536;
    if (!request.body || Number(request.headers.get("content-length")) > max) return null;
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > max) {
                await reader.cancel();
                return null;
            }
            chunks.push(value);
        }
        return interviewRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
        return null;
    }
}

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to practise." }, 401);
    const input = await readRequest(request);
    if (!input) return reply({ error: "Check your practice details and answer each question." }, 400);

    // Only record aggregate-friendly operational fields for calls which reached generation.
    const started = performance.now();
    let outcome = "interrupted", requests = 0;
    let tokens: number | null = null;
    try {
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
        });
        const { data: { user }, error } = await db.auth.getUser(token);
        if (error || !user) return reply({ error: "Sign in again to practise." }, 401);
        const key = process.env.GEMINI_API_KEY?.trim();
        if (!key) return reply({ error: unavailable }, 503);
        if (input.action === "review" && !validSession(key, user.id, input, input.session)) {
            return reply({ error: "This interview is no longer valid. Start a new practice session." }, 409);
        }

        // Recheck ownership and fetch only the official role details for every request.
        const [{ data: job, error: access }, context] = await Promise.all([db.rpc("mock_interview", {
            p_application: input.application, p_track: input.track, p_action: "prepare",
        }), input.action === "start" ? studentContext(db, user.id, programmes).catch(() => null) : null]);
        if (access?.code === "42501") return reply({ error: "Choose a drive you applied to." }, 403);
        if (access?.code === "PT429") return reply({ error: limit }, 429);
        if (access || !job) return reply({ error: "Could not check your application. Try again." }, 503);
        if (!job.description?.trim() && !job.skills?.length && !job.title?.trim()) {
            return reply({ error: "This drive does not have enough role information for practice." }, 422);
        }
        const history = input.action === "review" ? { data: [], error: null } : await db.rpc("mock_interview", {
            p_application: input.application, p_track: input.track, p_action: "history",
        });
        if (history.error || !Array.isArray(history.data)) return reply({ error: "Could not load practice history. Try again." }, 503);
        const attempts: Attempt[] = history.data;
        const plan = practicePlan(attempts, input.track);
        const original = input.action === "retry" ? attempts.find(a => a.id === input.attempt)?.reviews[input.index] : undefined;
        if (input.action === "retry" && (!original?.coach || original.retry)) {
            return reply({ error: "This retry is no longer available. Reopen your practice history." }, 409);
        }
        const level = input.action === "review" ? input.session.level ?? "Standard" : original?.coach?.level ?? plan.level;
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(42000)]);
        const prompt = await withGuidance(interviewPrompt(job, input, {
            level, focus: plan.focus,
            revision: original?.coach ? { question: original.question, followUp: original.coach.followUp } : undefined,
        }), db, key, {
            coaching: input.action === "start" ? programmeInstruction(context, "interview") : "",
            task: input.action === "start" ? "interview" : "review", track: input.track,
            terms: [
                ...(input.track === "hr" ? ["teamwork motivation communication priorities"] : []),
                job.title, ...(job.skills ?? []), (job.description ?? "").slice(0, 400),
            ],
        }, signal);
        const send = () => fetch(endpoint, {
            method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify(prompt), cache: "no-store",
            signal,
        });
        // Retry one transient upstream failure inside the same time budget. Leave quotas alone.
        requests++;
        let response = await send();
        if ([502, 503, 504].includes(response.status) && !response.headers.has("retry-after")) {
            await response.body?.cancel();
            await wait(1200, undefined, { signal });
            requests++;
            response = await send();
        }
        outcome = "provider_" + response.status;
        if (response.status === 429) return reply({ error: limit }, 429);
        if (!response.ok) return reply({ error: unavailable }, 503);
        outcome = "incomplete";
        const output = await readCandidate(response, count => { tokens = count; });
        if (input.action === "start") {
            const questions = readQuestions(output);
            if (questions) {
                outcome = "ok";
                return reply({ session: issueSession(key, user.id, input, questions, level) });
            }
        } else {
            const questions = input.action === "review" ? input.session.questions : [original!.question];
            const reviews = readCoaching(output, questions, job.skills ?? [], level);
            if (reviews) {
                outcome = "ok";
                return reply(input.action === "review" ? { reviews } : { review: reviews[0] });
            }
        }
        return reply({ error: "Gemini returned an incomplete response. Please try again." }, 502);
    } catch (error) {
        if (error instanceof Error && error.name === "TimeoutError") {
            outcome = "timeout";
            return reply({ error: "Gemini took too long. Please try again." }, 504);
        }
        return reply({ error: unavailable }, 503);
    } finally {
        if (requests) console.info("ai_usage", {
            feature: "mock_interview", model, action: input.action, outcome,
            durationMs: Math.round(performance.now() - started), requests, tokens,
        });
    }
}
