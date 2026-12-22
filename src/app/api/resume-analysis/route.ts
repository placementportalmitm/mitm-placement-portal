import { withGuidance } from "@/lib/hybrid-guidance";
import { createClient } from "@supabase/supabase-js";
import { setTimeout as wait } from "node:timers/promises";
import { candidateData, draftLimiter } from "@/lib/gemini-job-description";
import { resumePrompt, readResumeAdvice, roleOverlap } from "@/lib/gemini-resume";
import { ownResume, resumeText } from "@/lib/resume-pdf";
import { jobText, resumeBody, resumeChecks, resumeRequest, scoreResume } from "@/lib/resume-analysis";
import { descriptionKeywords, matchResumeTerms, parseSkills } from "@/lib/skill-matching";

export const maxDuration = 60;
const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";
const allowReview = draftLimiter();
const unavailable = "Résumé analysis is unavailable. Please try again in a moment.";
const limit = "Analysis request limit reached. Wait a minute before trying again.";
const forbidden = "Choose a campus drive available to your student account.";
const unreadable = "Use an unlocked PDF with selectable text on each page, up to 10 pages and 5 MB.";

function reply(body: object, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readJob(request: Request) {
    const max = 512;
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
        return resumeRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
        return null;
    }
}

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to review your résumé." }, 401);
    const jobId = await readJob(request);
    if (!jobId) return reply({ error: "Select a campus drive." }, 400);
    try {
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
        });
        const { data: { user }, error } = await db.auth.getUser(token);
        if (error || !user) return reply({ error: "Sign in again to continue." }, 401);
        // Staff may have valid document access elsewhere. Never allow them to run a student review.
        const account = await db.from("users").select("role,is_active").eq("id", user.id).maybeSingle();
        if (account.error) return reply({ error: unavailable }, 503);
        if (!account.data?.is_active || account.data.role !== "student") return reply({ error: forbidden }, 403);

        const [profile, drive] = await Promise.all([
            db.from("students").select("resume_url").eq("id", user.id).maybeSingle(),
            db.rpc("student_campus_drives").select("title,description,required_skills").eq("id", jobId).maybeSingle(),
        ]);
        if (drive.error || profile.error) return reply({ error: unavailable }, 503);
        if (!drive.data || !profile.data) return reply({ error: forbidden }, 403);
        const path = profile.data.resume_url;
        if (!ownResume(path, user.id)) return reply({ error: "Save your résumé PDF in Edit Profile before reviewing it." }, 422);
        const job = { title: jobText(drive.data.title, 180), description: jobText(drive.data.description ?? "", 6000) };
        const required = parseSkills((drive.data.required_skills ?? []).join(",")).map(term => jobText(term, 100));
        if ((!required.length && !job.description) || required.length > 100) {
            return reply({ error: "This drive needs a usable job description or required skill list." }, 422);
        }
        const key = process.env.GEMINI_API_KEY?.trim();
        if (!key) return reply({ error: unavailable }, 503);
        if (!allowReview(user.id, Date.now())) return reply({ error: limit }, 429);
        // No file URL, student ID, PDF or job description is accepted from the browser.
        const file = await db.storage.from("student-documents").download(path);
        if (file.error || !file.data) return reply({ error: "Could not open the saved résumé. Check the PDF in your profile and retry." }, 409);
        const content = await resumeText(file.data);
        if (!content) return reply({ error: unreadable }, 422);
        const body = resumeBody(content);
        const checks = resumeChecks(content);
        const skills = matchResumeTerms(body, required);
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(40000)]);
        const prompt = await withGuidance(resumePrompt(job, skills, checks, roleOverlap(job.description, body)), db, key, {
            task: "resume", track: "technical", terms: [job.title, ...required, job.description.slice(0, 400)],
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
        const advice = readResumeAdvice(candidateData(await response.json()));
        if (!advice) return reply({ error: "Gemini returned an incomplete review. Please try again." }, 502);
        const terms = descriptionKeywords(job.description, required, advice.keywords);
        const report = scoreResume(skills, matchResumeTerms(body, terms), checks, advice.suggestions);
        if (!report) return reply({ error: "No specific keywords could be verified for this role." }, 422);
        return reply({ report });
    } catch {
        return reply({ error: unavailable }, 503);
    }
}
