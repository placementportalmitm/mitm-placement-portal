import { programmes } from "@/lib/programmes";
import { programmeInstruction, studentContext } from "@/lib/programme-learning";
import { withGuidance } from "@/lib/hybrid-guidance";
import { createClient } from "@supabase/supabase-js";
import { setTimeout as wait } from "node:timers/promises";
import { readCandidate } from "@/lib/gemini-job-description";
import { careerRequest, careerSkills, type CareerState } from "@/lib/career-guidance";
import { careerPrompt, readCareerGuide } from "@/lib/gemini-career";
import { parseSkills } from "@/lib/skill-matching";

export const maxDuration = 60;
const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";
const unavailable = "Career guidance is unavailable right now. Please try again.";
const limit = "Request limit reached. Wait a minute before trying again.";

function reply(body: object, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function databaseError(code: string) {
    if (code === "42501") return reply({ error: "Career guidance requires an active student profile." }, 403);
    if (code === "PT409") return reply({ error: "Your skills or progress changed. Reload your guidance." }, 409);
    if (code === "PT429") return reply({ error: limit }, 429);
    if (code === "22023") return reply({ error: "Check your saved technical skills and interests." }, 422);
    return reply({ error: "Could not access your career guidance. Please try again." }, 503);
}

async function readPreferences(request: Request) {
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
        return careerRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
        return null;
    }
}

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to explore careers." }, 401);
    const input = await readPreferences(request);
    if (!input) return reply({ error: "Select one to three interests and a study schedule." }, 400);
    try {
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
        });
        const { data: { user }, error } = await db.auth.getUser(token);
        if (error || !user) return reply({ error: "Sign in again to continue." }, 401);
        const params = { p_revision: input.revision, p_skills_version: input.skillsVersion };
        const [prepared, context] = await Promise.all([
            db.rpc("student_career_guidance", { ...params, p_action: "prepare" }), studentContext(db, user.id, programmes).catch(() => null),
        ]);
        if (prepared.error) return databaseError(prepared.error.code);
        const state = prepared.data as CareerState;
        const skills = careerSkills(parseSkills(state.skills));
        if (!skills.length) return reply({ error: "Add your skills to your profile before generating guidance." }, 422);
        const key = process.env.GEMINI_API_KEY?.trim();
        if (!key) return reply({ error: unavailable }, 503);
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(42000)]);
        const prompt = await withGuidance(careerPrompt(skills, input), db, key, {
            coaching: programmeInstruction(context, "career"), task: "career", track: "technical", terms: [...input.interests, ...skills],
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
        const guide = readCareerGuide(await readCandidate(response), skills, input);
        if (!guide) return reply({ error: "Gemini returned incomplete guidance. Please retry." }, 502);
        // Atomically recheck both skill and progress versions before replacing the previous roadmaps.
        const saved = await db.rpc("student_career_guidance", { ...params, p_action: "save", p_guide: guide });
        if (saved.error) return databaseError(saved.error.code);
        return reply({ state: saved.data });
    } catch {
        return reply({ error: unavailable }, 503);
    }
}
