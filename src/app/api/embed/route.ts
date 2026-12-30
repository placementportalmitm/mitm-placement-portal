import { aiGateway, aiProblem } from "@/lib/ai-gateway";
import { embedMatchingText } from "@/lib/gemini-matching";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
    try {
        const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
        if (!token) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
        const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            global: { headers: { Authorization: "Bearer " + token } },
            auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data } = await client.auth.getUser(token);
        if (!data.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
        const { data: account, error } = await client.from("users")
            .select("is_active,role,tpo_approved_at").eq("id", data.user.id).maybeSingle();
        if (error) return NextResponse.json({ error: "Unable to verify access" }, { status: 503 });
        if (!account?.is_active || (account.role !== "student" && account.role !== "hr" &&
            !(account.role === "tpo" && account.tpo_approved_at))) {
            return NextResponse.json({ error: "Active portal account required" }, { status: 403 });
        }
        if (account.role === "hr") {
            const { data: hr, error: reviewError } = await client.from("recruiters")
                .select("is_verified_by_tpo,approval_reviewed_at").eq("id", data.user.id).maybeSingle();
            if (reviewError) return NextResponse.json({ error: "Unable to verify approval" }, { status: 503 });
            if (!hr?.is_verified_by_tpo || !hr.approval_reviewed_at) {
                return NextResponse.json({ error: "Recruiter approval required" }, { status: 403 });
            }
        }
        const { text } = await req.json();
        if (typeof text !== "string" || !text.trim() || text.length > 32000) {
            return NextResponse.json({ error: "Invalid matching text" }, { status: 400 });
        }
        const key = process.env.GEMINI_API_KEY?.trim();
        if (!key) return NextResponse.json({ error: "Match unavailable" }, { status: 503 });
        const values = await embedMatchingText(text, req.signal, aiGateway(client, data.user.id, key, "matching"));
        if (values instanceof Response) return aiProblem(values, "Match unavailable");
        return NextResponse.json({ embedding: values }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        return NextResponse.json({ error: "Match unavailable" }, { status: 503 });
    }
}
