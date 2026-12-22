import { GoogleGenerativeAI, GoogleGenerativeAIFetchError } from "@google/generative-ai";
import { setTimeout as wait } from "node:timers/promises";

// Discovery and application scoring must use the same model and dimensions.
export async function embedMatchingText(text: string, requestSignal: AbortSignal) {
    if (!process.env.GEMINI_API_KEY) throw new Error("Missing model configuration");
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: "gemini-embedding-001" });
    // Keep applicant matching in the original 3,072-dimensional space. Limit
    // both attempts together so a profile save can still finish without a score.
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(15000)]);
    const send = () => model.embedContent(text.trim(), { signal });
    const result = await send().catch(async error => {
        if (!(error instanceof GoogleGenerativeAIFetchError) || ![502, 503, 504].includes(error.status ?? 0)) throw error;
        await wait(1000, undefined, { signal });
        return send();
    });
    const values = result.embedding.values;
    if (values.length !== 3072 || !values.every(Number.isFinite) || !values.some(value => value !== 0)) {
        throw new Error("Invalid embedding");
    }
    return values;
}
