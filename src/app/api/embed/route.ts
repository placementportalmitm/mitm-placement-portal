import { embedMatchingText } from "@/lib/gemini-matching";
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
        const values = await embedMatchingText(text, req.signal);
        return NextResponse.json({ embedding: values }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        return NextResponse.json({ error: "Match unavailable" }, { status: 503 });
    }
}
