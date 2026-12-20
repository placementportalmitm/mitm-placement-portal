export type ManagedDrive = {
    id: string;
    title: string;
    description: string | null;
    location: string | null;
    ctc_lpa: number;
    tier: string;
    min_cgpa: number;
    max_backlogs_allowed: number;
    required_skills: string[];
    allowed_departments: string[];
    deadline: string;
    is_active: boolean;
    revision: number;
    cancelled_at: string | null;
    cancellation_reason: string | null;
};

export const managementFields = "id,title,description,location,ctc_lpa,tier,min_cgpa,max_backlogs_allowed,required_skills,allowed_departments,deadline,is_active,revision,cancelled_at,cancellation_reason";
export const branches = [
    "Information Science and Engineering", "Computer Science and Engineering",
    "Electronics and Communication", "Mechanical Engineering",
];

export function driveState(job: Pick<ManagedDrive, "is_active" | "deadline" | "cancelled_at">, now: number) {
    if (job.cancelled_at) return "Cancelled";
    return job.is_active && Date.parse(job.deadline) > now ? "Open" : "Closed";
}

export const actionLabels = {
    edit: "Edit details",
    extend: "Extend deadline",
    close: "Close early",
    reopen: "Reopen drive",
    cancel: "Cancel drive",
};
export type DriveAction = keyof typeof actionLabels;

export function actionsFor(state: ReturnType<typeof driveState>): DriveAction[] {
    if (state === "Cancelled") return [];
    return state === "Open" ? ["edit", "extend", "close", "cancel"] : ["edit", "reopen", "cancel"];
}

export const noticeTitles: Record<DriveAction | "assign", string> = {
    assign: "Drive recruiter changed",
    edit: "Campus drive updated",
    extend: "Application deadline extended",
    close: "Applications closed early",
    reopen: "Applications reopened",
    cancel: "Campus drive cancelled",
};

export function deadlineError(value: string | null, current: string, action: "extend" | "reopen", now: number) {
    const time = value ? Date.parse(value) : NaN;
    if (!Number.isFinite(time) || time <= now) return "Choose a future deadline in IST.";
    if (action === "extend" && time <= Date.parse(current)) return "Choose a deadline later than the current one.";
    return null;
}
