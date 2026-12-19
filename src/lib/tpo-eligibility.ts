export type RosterStudent = {
    full_name: string | null;
    usn: string | null;
    branch: string | null;
    cgpa: number | null;
    active_backlogs: number | null;
    application_status: string | null;
    reasons: string[];
};

export const scopes = {
    total: "All students",
    eligible: "Eligible",
    ineligible: "Ineligible",
    applied: "Applied",
    outstanding: "Eligible · not applied",
};
export type Scope = keyof typeof scopes;
export type Roster = {
    drive: {
        id: string;
        title: string;
        company: string;
        state: "Open" | "Closed" | "Cancelled" | "Recruiter unavailable";
        deadline: string;
        min_cgpa: number | null;
        max_backlogs_allowed: number | null;
        allowed_departments: string[];
    };
    checked_at: string;
    counts: Record<Scope | "eligible_applied", number>;
    students: RosterStudent[];
};

export function filterRoster(students: RosterStudent[], scope: Scope, search: string) {
    const query = search.trim().toLowerCase();
    return students.filter(row => {
        const eligible = row.reasons.length === 0;
        if (scope === "eligible" && !eligible) return false;
        if (scope === "ineligible" && eligible) return false;
        if (scope === "applied" && row.application_status === null) return false;
        if (scope === "outstanding" && (!eligible || row.application_status !== null)) return false;
        return !query || [row.full_name, row.usn, row.branch].some(value => value?.toLowerCase().includes(query));
    });
}

// A failed or truncated response must never look like a complete placement report.
export function checkRoster(data: Roster | null, jobId: string): Roster {
    if (!data || data.drive?.id !== jobId || !Array.isArray(data.students) || !data.counts ||
        !Number.isFinite(Date.parse(data.checked_at)) || !Array.isArray(data.drive.allowed_departments) ||
        data.students.some(row => !Array.isArray(row.reasons) || row.application_status === undefined) ||
        (Object.keys(scopes) as Scope[]).some(scope => filterRoster(data.students, scope, "").length !== data.counts[scope]) ||
        data.counts.eligible_applied !== data.counts.eligible - data.counts.outstanding) {
        throw Error("Incomplete roster. Refresh the list before exporting.");
    }
    return data;
}

export function sameRoster(a: Roster, b: Roster) {
    // Both snapshots come from the same ordered JSONB query. Ignore only the check time.
    return JSON.stringify(a.drive) === JSON.stringify(b.drive) && JSON.stringify(a.students) === JSON.stringify(b.students);
}
