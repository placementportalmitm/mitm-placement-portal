export type Suspension = {
    reason: string;
    expires_at: string | null;
};

export type SuspensionCase = Suspension & {
    id: string;
    started_at: string;
    officer: string;
    ended_at: string | null;
    resolution: "restored" | "expired" | null;
    restored_by: string | null;
    resolution_reason: string | null;
};

export function placementNotice(event: string | null) {
    switch (event) {
        case "suspended": return "Placement eligibility suspended";
        case "restored": return "Placement suspension lifted";
        case "expired": return "Placement suspension expired";
        default: return "Placement status updated";
    }
}

// History is newest first. Only Supabase can close an expired case.
export function suspensionRequest(studentId: string, history: SuspensionCase[], reason: string,
    timed: boolean, expiry: string | null, now: number) {
    const latest = history[0];
    const restoring = latest?.ended_at === null;
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length > 500) return { error: "Enter a reason of 1 to 500 characters." };
    if (!restoring && timed && (!expiry || !(Date.parse(expiry) > now))) {
        return { error: "Choose a future date and time in IST." };
    }
    return { payload: {
        p_student_id: studentId, p_expected_id: latest?.id ?? null,
        p_action: restoring ? "restore" : "suspend", p_reason: trimmed,
        p_expires_at: !restoring && timed ? expiry : null,
    } };
}
