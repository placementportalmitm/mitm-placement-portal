export type Audience = "all" | "filtered" | "eligible" | "outstanding";
export const audiences: Record<Audience, string> = {
    filtered: "By branch or semester",
    eligible: "Eligible for a drive",
    outstanding: "Eligible and yet to apply",
    all: "All active students",
};

export type Target = {
    audience: Audience;
    branches: string[];
    semesters: number[];
    drive_label: string | null;
};

export type Announcement = Target & {
    id: string;
    title: string;
    body: string;
    author: string;
    state: "scheduled" | "sent" | "skipped" | "cancelled";
    outcome: string | null;
    send_at: string;
    finished_at: string | null;
    read: number;
    unread: number;
};

export const driveAudience = (audience: Audience) => audience === "eligible" || audience === "outstanding";

export function targetLabel(target: Target) {
    const { audience, branches, semesters, drive_label } = target;
    return [
        audience === "filtered" ? null : audiences[audience],
        drive_label,
        branches.join(", "),
        semesters.length ? (semesters.length === 1 ? "Semester " : "Semesters ") + semesters.join(", ") : null,
    ].filter(Boolean).join(" · ");
}

export function announcementError(draft: Target & {
    title: string; body: string; scheduled: boolean; sendAt: string | null; deadline: string | null;
}, now: number) {
    if (!draft.title.trim() || !draft.body.trim() || draft.title.length > 140 || draft.body.length > 3000) {
        return "Enter a title up to 140 characters and a message up to 3,000 characters.";
    }
    if (draft.audience === "filtered" && !draft.branches.length && !draft.semesters.length) {
        return "Choose at least one branch or semester.";
    }
    if (draft.scheduled && !(Date.parse(draft.sendAt ?? "") > now)) return "Choose a future delivery time in IST.";
    if (driveAudience(draft.audience) && (!draft.deadline ||
        !(Date.parse(draft.deadline) > (draft.sendAt ? Date.parse(draft.sendAt) : now)))) {
        return "Choose an open drive and send before its deadline.";
    }
    return null;
}
