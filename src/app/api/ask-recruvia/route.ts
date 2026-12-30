import { aiGateway } from "@/lib/ai-gateway";
import { readCandidate } from "@/lib/gemini-job-description";
import { embedQuery } from "@/lib/hybrid-guidance";
import { policyError, policySession, readPolicyBody, reply } from "@/lib/policy-server";
import { checkSupport, policyPrompt, policyQuestion, policyReply, privacyHint, type RuleHit } from "@/lib/policy-assistant";

export const maxDuration = 45;

async function selectRules(ai: ReturnType<typeof aiGateway>, prompt: ReturnType<typeof policyPrompt>, signal: AbortSignal) {
    const res = await ai.generate(prompt, signal);
    if (!res.ok) return null;
    return await readCandidate(res);
}

export async function POST(request: Request) {
    try {
        const { db, user } = await policySession(request) ?? {};
        if (!db || !user) return reply({ error: "Sign in to ask a question." }, 401);
        const input = policyQuestion(await readPolicyBody(request, 4096));
        if (!input) return reply({ error: privacyHint }, 400);

        const prepared = await db.rpc("student_policy_search", { p_action: "prepare" });
        if (prepared.error || !prepared.data) return policyError(prepared.error?.code);
        if (input.previousVersion && prepared.data.version !== input.previousVersion) return policyError("PT409");
        const revision = prepared.data.revision;
        const key = process.env.GEMINI_API_KEY?.trim();
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)]);
        const query = [input.question, input.previous].filter(Boolean).join(" ").slice(0, 600);
        const ai = key ? aiGateway(db, user, key, "policy", revision) : null;
        const vector = ai ? await embedQuery(query, ai, signal).catch(() => null) : null;
        const found = await db.rpc("student_policy_search", {
            p_action: "search", p_revision: revision, p_query: query, p_embedding: vector,
        }).abortSignal(request.signal);
        if (found.error || !Array.isArray(found.data?.hits)) return policyError(found.error?.code);
        const hits: RuleHit[] = found.data.hits;
        const ids = ai && hits.length ? await selectRules(ai, policyPrompt(input, hits), signal).catch(() => null) : null;
        const answer = checkSupport(input.question, policyReply(found.data.version, hits, !!vector, ids));
        // Reject stale citations even if the TPO publishes while Gemini is responding.
        const checked = await db.rpc("student_policy_search", { p_action: "confirm", p_revision: revision }).abortSignal(request.signal);
        if (checked.error || checked.data?.version !== answer.version) return policyError(checked.error?.code);
        return reply(answer);
    } catch {
        return policyError();
    }
}
