export type Interview = {
    interview_at: string | null;
    interview_end_at: string | null;
    interview_round: string | null;
    interview_location: string | null;
    interview_note: string | null;
    interviewer_name: string | null;
    interview_url: string | null;
};

export type ApplicationEvent = Omit<Interview, "interview_url"> & {
    id: number;
    kind: string;
    status: string;
    recorded_at: string;
};

export type StudentApplication = Interview & {
    id: string;
    job_id: string;
    status: string;
    applied_at: string;
    rules_version: number | null;
    accepted_rules: string[] | null;
    rules_accepted_at: string | null;
    application_events: ApplicationEvent[];
};

export const stageNames: Record<string, string> = {
    applied: "Applied", shortlisted: "Shortlisted", aptitude_cleared: "Aptitude cleared",
    interviewing: "Interviewing", technical_cleared: "Technical round cleared",
    hr_cleared: "HR round cleared", offered: "Offer pending", accepted: "Offer accepted",
    drive_cancelled: "Drive cancelled", declined: "Offer declined", offer_expired: "Offer expired", rejected: "Not selected", absent: "Marked absent",
};

export const finalStages = new Set(["drive_cancelled", "accepted", "declined", "offer_expired", "rejected", "absent"]);

export function eventTitle(event: Pick<ApplicationEvent, "kind" | "status">) {
    const label = stageNames[event.status] ?? event.status;
    switch (event.kind) {
        case "reminder_day": return "Interview reminder · within 24 hours";
        case "reminder_hour": return "Interview reminder · within one hour";
        case "reminder_retired": return "Previous interview reminder · schedule changed";
        case "scheduled": return "Interview scheduled";
        case "rescheduled": return "Interview rescheduled";
        case "updated": return "Interview details updated";
        case "cancelled": return "Interview cancelled";
        case "snapshot": return `${label} (recorded when tracking started)`;
        default: return label;
    }
}

const dateFormat = new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    timeZone: "Asia/Kolkata", timeZoneName: "short",
});

export const formatStageTime = (iso: string) => dateFormat.format(new Date(iso));

// HR enters campus time regardless of the browser's local timezone.
export function toCampusInput(iso: string) {
    return new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 16);
}

export function fromCampusInput(local: string) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
    const instant = new Date(local + ":00+05:30");
    if (!Number.isFinite(instant.getTime()) || toCampusInput(instant.toISOString()) !== local) return null;
    return instant.toISOString();
}

const rangeFormat = new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    timeZone: "Asia/Kolkata",
});

export function formatInterviewTime(start: string, end: string | null) {
    // Older timeline entries may only have a start time.
    if (!end) return formatStageTime(start);
    return rangeFormat.formatRange(new Date(start), new Date(end)) + " IST";
}

export function suggestedEnd(start: string, previousStart: string, previousEnd: string) {
    const next = fromCampusInput(start);
    if (!next) return "";
    const oldStart = fromCampusInput(previousStart);
    const oldEnd = fromCampusInput(previousEnd);
    const duration = oldStart && oldEnd ? Date.parse(oldEnd) - Date.parse(oldStart) : 0;
    return toCampusInput(new Date(Date.parse(next) + (duration > 0 ? duration : 30 * 60000)).toISOString());
}

export function activeInterviews(applications: StudentApplication[], now: number) {
    return applications.filter((app): app is StudentApplication & { interview_at: string; interview_end_at: string } =>
        app.status === "interviewing" && !!app.interview_at && !!app.interview_end_at && Date.parse(app.interview_end_at) > now
    ).sort((a, b) => Date.parse(a.interview_at) - Date.parse(b.interview_at));
}

export function meetingLink(value: string | null) {
    if (!value || !/^https:\/\/[a-z0-9][a-z0-9.-]*(?::\d{1,5})?(?:[/?#][^\s\\]*)?$/i.test(value)) return null;
    try {
        const url = new URL(value);
        return url.username || url.password || url.hostname.endsWith(".") ? null : url.href;
    } catch {
        return null;
    }
}

export function interviewSlots(start: string, minutes: number, gap: number, count: number) {
    const first = fromCampusInput(start);
    if (!first || !Number.isInteger(minutes) || minutes < 1 || !Number.isInteger(gap) || gap < 0 || count < 1) return [];
    const last = Date.parse(first) + ((minutes + gap) * (count - 1) + minutes) * 60000;
    if (!Number.isFinite(new Date(last).getTime())) return [];
    return Array.from({ length: count }, (_, i) => {
        const time = Date.parse(first) + (minutes + gap) * i * 60000;
        return { start: new Date(time).toISOString(), end: new Date(time + minutes * 60000).toISOString() };
    });
}

export function monthDays(month: string) {
    const first = new Date(month + "-01T00:00:00Z");
    const year = first.getUTCFullYear();
    const index = first.getUTCMonth();
    const days = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
    const offset = (first.getUTCDay() + 6) % 7;
    return Array.from({ length: offset + days }, (_, i) =>
        i < offset ? "" : month + "-" + String(i - offset + 1).padStart(2, "0"));
}
