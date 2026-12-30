import { aiGateway, aiProblem } from "@/lib/ai-gateway";
import { withGuidance } from "@/lib/hybrid-guidance";
import { createClient } from "@supabase/supabase-js";
import { readCandidate, draftLimiter, generationRequest } from "@/lib/gemini-job-description";
import { jobBrief, jobDraft } from "@/lib/job-description";
import { hasRecruiterApproval } from "@/lib/recruiter-approval";

const allowDraft = draftLimiter();
const unavailable = "Gemini is unavailable. Try again later or write the description manually.";

function reply(body: object, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readBrief(request: Request) {
    const maxSize = 16384;
    if (Number(request.headers.get("content-length")) > maxSize || !request.body) return null;
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let body = "";
    let size = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxSize) {
                await reader.cancel();
                return null;
            }
            body += decoder.decode(value, { stream: true });
        }
        return jobBrief(JSON.parse(body + decoder.decode()));
    } catch {
        return null;
    }
}

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to generate a draft." }, 401);
    const brief = await readBrief(request);
    if (!brief) return reply({ error: "Check the job title and length of the role details." }, 400);

    try {
        // Run both profile reads under the caller's existing RLS policies.
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
        });
        const { data: { user }, error } = await db.auth.getUser(token);
        if (error || !user) return reply({ error: "Sign in again to generate a draft." }, 401);
        const [account, recruiter] = await Promise.all([
            db.from("users").select("role,is_active").eq("id", user.id).maybeSingle(),
            db.from("recruiters").select("is_verified_by_tpo,approval_reviewed_at").eq("id", user.id).maybeSingle(),
        ]);
        if (account.error || recruiter.error) return reply({ error: "Could not verify HR access. Try again." }, 503);
        if (!account.data?.is_active || account.data.role !== "hr" || !recruiter.data || !hasRecruiterApproval(recruiter.data)) {
            return reply({ error: "Only TPO-approved recruiters can generate a draft." }, 403);
        }

        const key = process.env.GEMINI_API_KEY?.trim();
        if (!key) return reply({ error: unavailable }, 503);
        if (!allowDraft(user.id, Date.now())) return reply({ error: "Please wait a minute before generating another draft." }, 429);
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(27000)]);
        const ai = aiGateway(db, user.id, key, "draft");
        const prompt = await withGuidance(generationRequest(brief), db, ai, {
            task: "draft", track: "technical", terms: [brief.title, brief.requirements],
        }, signal);
        const response = await ai.generate(prompt, signal);
        if (!response.ok) return aiProblem(response, unavailable);
        const draft = jobDraft(await readCandidate(response));
        if (!draft) return reply({ error: "Gemini returned an incomplete draft. Check the brief and try again." }, 502);
        return reply({ draft });
    } catch {
        return reply({ error: unavailable }, 503);
    }
}
