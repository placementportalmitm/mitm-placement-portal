export const labels = {
    profile: "Incomplete profile", verification: "Academic review", drive: "Eligible drive", skill: "Skill help",
} as const;

export type Signal = {
    key: string; kind: keyof typeof labels; message: string; job: string | null; deadline: string | null;
    state: "open" | "contacted" | "resolved" | "dismissed"; due: string | null; scheduled: boolean;
    reminded: string | null; version: string | null; updated: string | null;
};
export type SupportRow = {
    id: string; name: string; usn: string; branch: string | null; batch: number | null;
    applications: number; placed: boolean; verified: boolean; complete: boolean;
    eligible: number; participating: number; signals: Signal[];
};
export type Snapshot = { checked: string; rows: SupportRow[] };
export const initialFilters = { branch: "", batch: "", query: "", kind: "", state: "active" };
export const batchOf = (row: SupportRow) => row.batch ? "Batch " + String(row.batch).slice(-2) : "Unassigned";
export const branchOf = (row: SupportRow) => row.branch?.trim() || "Unassigned";
export const active = (s: Signal) => s.state === "open" || s.state === "contacted";
export const due = (s: Signal, today: string) => active(s) && !!s.due && s.due <= today;
export const istDate = (value: string) => new Date(value).toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });

export function summary(rows: SupportRow[], today: string) {
    return {
        total: rows.length,
        ready: rows.filter(r => r.complete && r.verified).length,
        eligible: rows.filter(r => r.eligible > 0).length,
        participating: rows.filter(r => r.participating > 0).length,
        attention: rows.filter(r => r.signals.some(active)).length,
        due: rows.filter(r => r.signals.some(s => due(s, today))).length,
    };
}

export function supportView(snapshot: Snapshot, filter: typeof initialFilters) {
    const today = istDate(snapshot.checked);
    const cohort = snapshot.rows.filter(r => (!filter.branch || branchOf(r) === filter.branch)
        && (!filter.batch || batchOf(r) === filter.batch));
    const groups = new Map<string, SupportRow[]>();
    for (const r of cohort) {
        const branch = branchOf(r);
        if (!groups.has(branch)) groups.set(branch, []);
        groups.get(branch)!.push(r);
    }
    const branches = Array.from(groups, ([branch, rows]) => ({ branch, ...summary(rows, today) }))
        .sort((a, b) => a.branch.localeCompare(b.branch));
    const term = filter.query.trim().toLowerCase();
    const queue = cohort.flatMap(row => {
        if (term && ![row.usn, row.name].some(s => s?.toLowerCase().includes(term))) return [];
        return row.signals.filter(s => (!filter.kind || filter.kind === s.kind)
            && (filter.state === "active" ? active(s) : filter.state === "due" ? due(s, today) : filter.state === s.state))
            .map(signal => ({ row, signal }));
    }).sort((a, b) => Number(due(b.signal, today)) - Number(due(a.signal, today))
        || (a.signal.due ?? a.signal.deadline ?? "z").localeCompare(b.signal.due ?? b.signal.deadline ?? "z"));
    return { today, branches, summary: summary(cohort, today), queue };
}

export function exportRows(view: ReturnType<typeof supportView>) {
    return [
        ["Branch", "Students", "Complete and verified", "Eligible for open drives", "Applied to eligible drives", "Need support", "Due"],
        ...view.branches.map(b => [b.branch, b.total, b.ready, b.eligible, b.participating, b.attention, b.due]),
        [], ["Student", "USN", "Branch", "Batch", "Applications", "Reason", "Status", "Follow-up (IST)", "Reminder"],
        ...view.queue.map(({ row: r, signal: s }) => [r.name || "Student", r.usn || "—", branchOf(r), batchOf(r),
            r.applications, labels[s.kind], s.state, s.due ?? "—", s.reminded ? "Sent" : s.scheduled ? "Scheduled" : "—"]),
    ];
}
