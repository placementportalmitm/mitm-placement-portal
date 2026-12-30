import type { AIClient } from "./ai-gateway";

// Discovery and application scoring share the original 3,072-dimensional space.
export async function embedMatchingText(text: string, requestSignal: AbortSignal, ai: Pick<AIClient, "embed">) {
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(15000)]);
    const response = await ai.embed({ model:"models/gemini-embedding-001",
        content:{ role:"user", parts:[{ text:text.trim() }] } }, signal);
    if (!response.ok) return response;
    const values: number[] = (await response.json()).embedding.values;
    if (values.length !== 3072 || !values.every(Number.isFinite) || !values.some(value => value !== 0)) {
        throw new Error("Invalid embedding");
    }
    return values;
}
