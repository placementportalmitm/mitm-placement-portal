import { withGuidance } from "@/lib/hybrid-guidance";
import { createClient } from "@supabase/supabase-js";
import { setTimeout as wait } from "node:timers/promises";
import { candidateData } from "@/lib/gemini-job-description";
import { planRequest, readStudyPlan, studyPrompt } from "@/lib/gemini-skill-plan";
import { skillCoverage } from "@/lib/skill-matching";
import type { SkillState } from "@/lib/skill-plan";

export const maxDuration = 60;
const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";
const unavailable = "Gemini could not prepare your plan. Try again in a moment.";
const limit = "Plan request limit reached. Wait a minute before trying again.";

function reply(body: object, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function databaseError(code: string) {
    if (code === "42501") return reply({ error: "This drive is unavailable to your student account." }, 403);
    if (code === "PT409") return reply({ error: "Your skills, drive or plan changed. Reload the comparison." }, 409);
    if (code === "PT429") return reply({ error: limit }, 429);
    return reply({ error: "Could not access your saved plan. Please try again." }, 503);
}

async function readPlanRequest(request: Request) {
    const max = 2048;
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
        return planRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
        return null;
    }
}

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to prepare a study plan." }, 401);
    const input = await readPlanRequest(request);
    if (!input) return reply({ error: "Check the selected drive and time available." }, 400);
    try {
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
        });
        const { data: { user }, error } = await db.auth.getUser(token);
        if (error || !user) return reply({ error: "Sign in again to continue." }, 401);

        const params = { p_job: input.job, p_revision: input.revision, p_id: input.id };
        const prepared = await db.rpc("student_skill_plan", { ...params, p_action: "prepare" });
        if (prepared.error) return databaseError(prepared.error.code);
        const state = prepared.data as SkillState;
        const coverage = skillCoverage(state.required, state.listed);
        if (!coverage.profile.length || !coverage.total) {
            return reply({ error: "Both profile skills and published requirements are needed." }, 422);
        }
        if (coverage.total > 100 || state.required.some(skill => skill?.length > 700)) {
            return reply({ error: "This drive's skill list is too long for a study plan." }, 422);
        }
        const key = process.env.GEMINI_API_KEY?.trim();
        if (!key) return reply({ error: unavailable }, 503);
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(42000)]);
        const prompt = await withGuidance(studyPrompt(state, coverage, input), db, key, {
            track: "technical", terms: [...coverage.missing, state.title, ...state.required],
        }, signal);
        const send = () => fetch(endpoint, {
            method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify(prompt), cache: "no-store", signal,
        });
        let response = await send();
        if ([502, 503, 504].includes(response.status) && !response.headers.has("retry-after")) {
            await response.body?.cancel();
            await wait(1200, undefined, { signal });
            response = await send();
        }
        if (response.status === 429) return reply({ error: limit }, 429);
        if (!response.ok) return reply({ error: unavailable }, 503);
        const plan = readStudyPlan(candidateData(await response.json()), coverage, input);
        if (!plan) return reply({ error: "Gemini returned an incomplete plan. Please try again." }, 502);
        // Recheck visibility, inputs and previous plan ID after generation. Preserve any prior plan on failure.
        const saved = await db.rpc("student_skill_plan", { ...params, p_action: "save", p_plan: plan });
        if (saved.error) return databaseError(saved.error.code);
        return reply({ state: saved.data });
    } catch {
        return reply({ error: unavailable }, 503);
    }
}
