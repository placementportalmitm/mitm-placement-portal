import { supabase } from "@/lib/supabase";

export class AccessDenied extends Error {}

export async function getDashboardPath(userId: string): Promise<"/student" | "/hr" | "/tpo"> {
    const { data, error } = await supabase.from("users")
        .select("role, is_active, tpo_approved_at")
        .eq("id", userId)
        .maybeSingle();

    if (error) throw new Error("Unable to verify portal access. Please try again or contact the placement office.");
    if (!data) throw new AccessDenied("Your login has no portal role. Contact the placement office.");
    if (!data.is_active) throw new AccessDenied("Your portal account is inactive. Contact the placement office.");
    if (data.role === "student") return "/student";
    if (data.role === "hr") return "/hr";
    if (data.role === "tpo" && data.tpo_approved_at) return "/tpo";
    throw new AccessDenied("Your account needs placement office approval to access this dashboard.");
}
