import { isPlacementRules, ruleProblem } from "@/lib/placement-rules";
import { policyError, policySession, readPolicyBody, reply } from "@/lib/policy-server";

export const maxDuration = 45;

async function documentVectors(rules: string[], signal: AbortSignal) {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) return null;
    const model = "models/gemini-embedding-001";
    const requests = rules.map(text => ({
        model, taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: 768,
        content: { parts: [{ text }] },
    }));
    const result = await fetch("https://generativelanguage.googleapis.com/v1beta/" + model + ":batchEmbedContents", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ requests }), signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
    });
    if (!result.ok) return null;
    const { embeddings } = await result.json();
    if (!Array.isArray(embeddings) || embeddings.length !== rules.length || !embeddings.every(row =>
        Array.isArray(row?.values) && row.values.length === 768 && row.values.every(Number.isFinite) && row.values.some(Boolean))) return null;
    return embeddings.map(row => row.values);
}

export async function POST(request: Request) {
    try {
        const db = await policySession(request);
        if (!db) return reply({ error: "Sign in to manage placement rules." }, 401);
        const input = await readPolicyBody(request, 65536);
        if (!isPlacementRules(input) || !("action" in input) || (input.action !== "index" && input.action !== "publish")
            || Object.keys(input).length !== 3 || ruleProblem(input.rules)) return policyError("22023");
        const current = await db.rpc("tpo_rulebook");
        if (current.error || !current.data) return policyError(current.error?.code);
        if (input.version !== current.data.version) return policyError("PT409");

        const rules = input.rules.map(rule => rule.trim());
        const same = JSON.stringify(rules) === JSON.stringify(current.data.rules);
        if (input.action === "index" ? !same || current.data.indexed === rules.length : same) return policyError("22023");
        const vectors = await documentVectors(rules, request.signal).catch(() => null);
        if (input.action === "index" && !vectors) return reply({ error: "Semantic indexing unavailable. Please retry later." }, 503);
        request.signal.throwIfAborted();
        const saved = await db.rpc("tpo_rulebook", {
            p_action: input.action, p_version: input.version, p_rules: rules, p_vectors: vectors,
        });
        if (saved.error || !saved.data) return policyError(saved.error?.code);
        return reply(saved.data);
    } catch {
        return reply({ error: "Could not confirm publication. Reload the current version before retrying." }, 503);
    }
}
