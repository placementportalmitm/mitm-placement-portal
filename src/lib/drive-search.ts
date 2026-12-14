import type { StudentDrive } from "../components/drive-details";

export type DriveFilters = {
    query: string;
    location: string;
    minimum: string;
    maximum: string;
    status: "all" | "eligible" | "ineligible" | "open" | "applied" | "closed";
    sort: "open-first" | "earliest" | "latest";
    savedOnly: boolean;
};

export const initialDriveFilters: DriveFilters = {
    query: "", location: "", minimum: "", maximum: "", status: "all", sort: "open-first", savedOnly: false,
};

export const acceptsApplications = (job: Pick<StudentDrive, "is_active" | "deadline">, now: number) =>
    job.is_active && Date.parse(job.deadline) > now;

export type DriveListing = {
    job: StudentDrive;
    closed: boolean;
    blockReason: string | null;
};

const normalize = (text: string | null) => (text ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function packageError({ minimum, maximum }: DriveFilters) {
    if ([minimum, maximum].some(value => value !== "" &&
        (!/^(?:\d+\.?\d*|\.\d+)$/.test(value) || !Number.isFinite(Number(value))))) {
        return "Enter a package of zero or more in LPA.";
    }
    if (minimum && maximum && Number(minimum) > Number(maximum)) {
        return "Minimum package must be less than or equal to the maximum.";
    }
    return null;
}

export function filterDrives(listings: DriveListing[], filters: DriveFilters, saved: ReadonlySet<string>) {
    if (packageError(filters)) return [];
    const search = normalize(filters.query);
    const location = normalize(filters.location);
    const results = listings.filter(({ job, closed, blockReason }) => {
        if (filters.savedOnly && !saved.has(job.id)) return false;
        if (search && !normalize(job.title).includes(search) && !normalize(job.company_name).includes(search)) return false;
        if (location && !normalize(job.location).includes(location)) return false;
        if (filters.minimum || filters.maximum) {
            if (job.ctc_lpa == null || !Number.isFinite(job.ctc_lpa)) return false;
            if (filters.minimum && job.ctc_lpa < Number(filters.minimum)) return false;
            if (filters.maximum && job.ctc_lpa > Number(filters.maximum)) return false;
        }
        switch (filters.status) {
            case "eligible": return !closed && !job.application_status && !blockReason;
            case "ineligible": return !closed && !job.application_status && !!blockReason;
            case "applied": return !!job.application_status;
            case "open": return !closed;
            case "closed": return closed;
            default: return true;
        }
    });

    return results.sort((a, b) => {
        if (filters.sort === "open-first" && a.closed !== b.closed) return a.closed ? 1 : -1;
        const first = Date.parse(a.job.deadline);
        const second = Date.parse(b.job.deadline);
        if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
        if (!Number.isFinite(second)) return -1;
        const descending = filters.sort === "latest" || (filters.sort === "open-first" && a.closed);
        return descending ? second - first : first - second;
    });
}
