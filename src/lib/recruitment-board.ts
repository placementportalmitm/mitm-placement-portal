import type { Application } from "./applicant-search";

export const columns = [
    ["applied", "Applied", "bg-slate-500"],
    ["shortlisted", "Shortlisted", "bg-indigo-500"],
    ["aptitude_cleared", "Aptitude cleared", "bg-sky-500"],
    ["interviewing", "Interviewing", "bg-violet-500"],
    ["technical_cleared", "Technical cleared", "bg-blue-600"],
    ["hr_cleared", "HR cleared", "bg-teal-500"],
    ["offered", "Offer pending", "bg-amber-500"],
    ["rejected", "Rejected", "bg-rose-500"],
    ["absent", "Absent", "bg-orange-500"],
    ["accepted", "Offer accepted", "bg-emerald-600"],
    ["declined", "Offer declined", "bg-rose-600"],
    ["drive_cancelled", "Drive cancelled", "bg-slate-500"],
    ["offer_expired", "Offer expired", "bg-slate-400"],
] as const;

const editable = new Set<string>([
    "applied", "shortlisted", "aptitude_cleared", "interviewing", "technical_cleared", "hr_cleared", "rejected", "absent",
]);

export const canMove = (app: Application) => !!app.student && editable.has(app.status);

export function moveAction(app: Application, to: string) {
    if (!canMove(app) || to === app.status) return null;
    const closed = app.status === "rejected" || app.status === "absent";
    if (to === "offered") {
        const s = app.student;
        return s && !closed && !s.is_blacklisted && !s.is_placed && !s.has_pending_offer && s.academic_verified_at ? "offer" : null;
    }
    if (to === "interviewing") return closed ? null : "schedule";
    if (!editable.has(to)) return null;
    if (closed || app.interview_at || to === "rejected" || to === "absent") return "confirm";
    return "move";
}

// Input already has the active filters and AI rank order. Group before slicing
// so a busy first column never hides applicants in later stages.
export function groupByStage(rows: Application[]) {
    const groups = new Map<string, Application[]>();
    for (const [stage] of columns) groups.set(stage, []);
    for (const app of rows) groups.get(app.status)?.push(app);
    return columns.map(([stage, label, color]) => ({ stage, label, color, rows: groups.get(stage)! }))
        .filter(group => group.rows.length || editable.has(group.stage) || group.stage === "offered");
}
