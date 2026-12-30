import { createClient } from "@supabase/supabase-js";

export function reply(data: object, status = 200) {
    return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function policySession(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return null;
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        global: { headers: { Authorization: "Bearer " + token } },
        auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.auth.getUser(token);
    return !error && data.user ? { db, user: data.user.id } : null;
}

export async function readPolicyBody(request: Request, limit: number): Promise<unknown> {
    if (!request.body || Number(request.headers.get("content-length")) > limit) return null;
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) {
                await reader.cancel();
                return null;
            }
            chunks.push(value);
        }
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
        return null;
    }
}

export function policyError(code?: string) {
    if (code === "42501") return reply({ error: "This account does not have access." }, 403);
    if (code === "PT409") return reply({ error: "The rules changed. Reload the current version and try again." }, 409);
    if (code === "PT429") return reply({ error: "Please wait a minute before asking another question." }, 429);
    if (code === "22023") return reply({ error: "Check the wording and remove duplicate or blank rules." }, 400);
    return reply({ error: "Could not verify the published rules. Please try again." }, 503);
}
