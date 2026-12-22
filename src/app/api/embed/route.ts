import { GoogleGenerativeAI, GoogleGenerativeAIFetchError } from "@google/generative-ai";
import { setTimeout as wait } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
    try {
        const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
        if (!token) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
        const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data } = await client.auth.getUser(token);
        if (!data.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
        const { text } = await req.json();
        if (typeof text !== "string" || !text.trim() || text.length > 32000) {
            return NextResponse.json({ error: "Invalid matching text" }, { status: 400 });
        }
        if (!process.env.GEMINI_API_KEY) throw new Error("Missing model configuration");
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: "gemini-embedding-001" });
        // Keep applicant matching in the original 3,072-dimensional space. Limit
        // both attempts together so a profile save can still finish without a score.
        const signal = AbortSignal.any([req.signal, AbortSignal.timeout(15000)]);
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
        return NextResponse.json({ embedding: values }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        return NextResponse.json({ error: "Match unavailable" }, { status: 503 });
    }
}
