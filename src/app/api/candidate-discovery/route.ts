import { aiGateway } from "@/lib/ai-gateway";
import { createClient } from "@supabase/supabase-js";
import { discoveryRequest, queryHint } from "@/lib/candidate-discovery";
import { embedMatchingText } from "@/lib/gemini-matching";

const reply = (data: unknown, status = 200) => Response.json(data, {
    status, headers: { "Cache-Control": "private, no-store" },
});
const denied = () => reply({ error: "Only the approved recruiter assigned to this drive can search its applicants." }, 403);

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to search." }, 401);
    if (Number(request.headers.get("content-length")) > 4096) return reply({ error: queryHint }, 413);
    const input = discoveryRequest(await request.json().catch(() => null));
    if (!input) return reply({ error: queryHint }, 400);

    try {
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            global: { headers: { Authorization: "Bearer " + token } },
            auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: { user }, error: authError } = await db.auth.getUser(token);
        if (authError || !user) return reply({ error: "Sign in again to continue." }, 401);

        // Check the recruiter and drive under RLS before spending a Gemini request.
        // The RPC checks ownership and approval again after embedding.
        const { data: drive, error: accessError } = await db.from("jobs").select("id")
            .eq("id", input.job).eq("recruiter_id", user.id).is("cancelled_at", null).maybeSingle();
        if (accessError || !drive) return denied();
        const key = process.env.GEMINI_API_KEY?.trim();
        const result = key ? await embedMatchingText(input.query, request.signal,
            aiGateway(db, user.id, key, "discovery", input.job)).catch(() => null) : null;
        const vector = Array.isArray(result) ? result : null;
        request.signal.throwIfAborted();
        const { data, error } = await db.rpc("discover_applicants", {
            p_job: input.job, p_query: input.query, p_embedding: vector,
        }).abortSignal(request.signal);
        if (error?.code === "42501") return denied();
        if (error || !Array.isArray(data?.hits)) return reply({ error: "Search unavailable. Refresh applicants and retry." }, 503);
        return reply({ ...data, query: input.query, semantic: vector !== null });
    } catch {
        return reply({ error: "Search unavailable. Please retry." }, 503);
    }
}
