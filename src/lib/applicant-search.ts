import type { Interview } from "./application-history";

export interface Application extends Interview {
    rules_version: number | null;
    rules_accepted_at: string | null;
    updated_at: string;
    id: string;
    status: string;
    match_score: number | null;
    student: {
        id: string;
        full_name: string;
        usn: string;
        branch: string | null;
        department: string;
        cgpa: number;
        active_backlogs: number;
        resume_url: string | null;
        is_placed: boolean;
        has_pending_offer: boolean;
        is_blacklisted: boolean;
        academic_verified_at: string | null;
        extracted_skills_text: string | null;
    } | null;
}

export const initialApplicantFilters = {
    query: "", branch: "", skills: "", cgpa: "", match: "", stage: "", unscored: false,
};
export type ApplicantFilters = typeof initialApplicantFilters;
export type BulkDecision = "shortlisted" | "rejected";
export const branchOf = (app: Application) => app.student?.branch?.trim() || app.student?.department?.trim() || "";

export function filterError(filters: ApplicantFilters) {
    for (const [value, max, name] of [[filters.cgpa, 10, "CGPA"], [filters.match, 100, "AI match"]] as const) {
        if (value !== "" && (!/^\d+(?:\.\d*)?$/.test(value.trim()) || Number(value) > max)) {
            return name + " must be between 0 and " + max + ".";
        }
    }
    return "";
}

export function filterApplicants(rows: Application[], filters: ApplicantFilters, hasSkills: (listed: string) => boolean) {
    if (filterError(filters)) return [];
    const search = filters.query.trim().toLowerCase();
    return rows.filter(app => {
        const s = app.student;
        if (filters.stage && app.status !== filters.stage) return false;
        if (filters.branch && branchOf(app) !== filters.branch) return false;
        if (filters.cgpa && (s?.cgpa == null || s.cgpa < Number(filters.cgpa))) return false;
        if (filters.unscored && app.match_score !== null) return false;
        if (filters.match && (app.match_score === null || app.match_score < Number(filters.match))) return false;
        if (search && ![s?.full_name, s?.usn, s?.extracted_skills_text].some(value => value?.toLowerCase().includes(search))) return false;
        return !filters.skills.trim() || hasSkills(s?.extracted_skills_text ?? "");
    });
}

const openStages = new Set(["applied", "shortlisted", "aptitude_cleared", "interviewing", "technical_cleared", "hr_cleared"]);

export function canDecide(app: Application, action: BulkDecision) {
    return !!app.student && (action === "shortlisted" ? app.status === "applied" : openStages.has(app.status));
}

// Identify the exact version HR reviewed, including PostgreSQL's sub-millisecond precision.
export function selectedApplicants(visible: Application[], selection: Map<string, string>) {
    return visible.filter(app => canDecide(app, "rejected") && selection.get(app.id) === app.updated_at);
}
