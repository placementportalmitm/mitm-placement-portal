import type { DriveAction, ManagedDrive } from "./drive-management";

export type TpoDriveAction = DriveAction | "create" | "assign";
export type Assignee = { id: string; full_name: string; company_name: string; designation: string };
export type TpoDrive = ManagedDrive & { recruiter_id: string; recruiters?: Pick<Assignee, "company_name" | "full_name"> | null };
export type HistoryEntry = {
    action: TpoDriveAction;
    revision: number;
    actor_name: string;
    actor_role: string;
    recorded_at: string;
    changes: Record<string, { before: unknown; after: unknown }>;
};

export const historyLabels: Record<TpoDriveAction, string> = {
    create: "Drive published", edit: "Details edited", assign: "Recruiter changed",
    extend: "Deadline extended", close: "Applications closed early", reopen: "Applications reopened", cancel: "Drive cancelled",
};

export const changeFields: Record<string, string> = {
    recruiter: "Recruiter", title: "Job title", description: "Job description", location: "Location",
    required_skills: "Required skills", ctc_lpa: "Annual CTC (LPA)", tier: "Tier", min_cgpa: "Minimum CGPA",
    max_backlogs_allowed: "Maximum backlogs", allowed_departments: "Eligible branches", deadline: "Deadline",
    is_active: "Applications enabled", cancellation_reason: "Cancellation reason",
};

function companyKey(name: string) {
    return name.trim().replace(/\s+/g, " ").toLowerCase();
}

// The RPC returns only currently approved, active HR. Supabase rechecks under
// lock when saving. A handoff keeps applications within the same company.
export function assignmentOptions(available: Assignee[], drive?: TpoDrive) {
    const company = companyKey(drive?.recruiters?.company_name ?? "");
    return available.filter(owner => !drive ||
        (company && owner.id !== drive.recruiter_id && companyKey(owner.company_name) === company));
}

export function driveReceipt(action: TpoDriveAction, count: number, unavailable: boolean) {
    return historyLabels[action] + ". " + count + (count === 1 ? " student notified." : " students notified.") +
        (unavailable ? " AI matching is unavailable for this description." : "");
}

export function newDrive(): ManagedDrive {
    return {
        id: crypto.randomUUID(), revision: 0, title: "", description: "", location: "", ctc_lpa: 0, tier: "Mass",
        min_cgpa: 0, max_backlogs_allowed: 0, required_skills: [], allowed_departments: [],
        deadline: "", is_active: true, cancelled_at: null, cancellation_reason: null,
    };
}
