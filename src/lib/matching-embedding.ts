import { supabase } from "./supabase";

export async function matchingEmbedding(text: string): Promise<number[] | null> {
    if (!text.trim()) return null;
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return null;
        const response = await fetch("/api/embed", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ text }),
            signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) return null;
        const { embedding } = await response.json();
        return Array.isArray(embedding) && embedding.length === 3072 && embedding.every(Number.isFinite) ? embedding : null;
    } catch {
        // Profile saves and drive publication can proceed without a score.
        return null;
    }
}
