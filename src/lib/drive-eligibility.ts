export type StudentAcademics = {
    cgpa: number | null;
    active_backlogs: number | null;
    branch: string | null;
    department: string | null;
    is_blacklisted: boolean;
    is_placed: boolean;
    has_pending_offer: boolean;
    academic_verified_at: string | null;
};

type DriveRequirements = {
    min_cgpa: number;
    max_backlogs_allowed: number;
    allowed_departments: string[] | null;
};

export function applicationBlockReason(
    student: StudentAcademics, job: DriveRequirements, profileGaps: readonly string[] | null = [],
): string | null {
    if (student.has_pending_offer) return "Respond to your pending offer before applying to another drive.";
    if (student.is_placed) return "You are already placed. Further applications are closed.";
    if (student.is_blacklisted !== false) return "Your profile is restricted from applying.";
    if (profileGaps === null) return "Retry the profile check before applying.";
    if (profileGaps.length) return "Complete the missing items listed above before applying.";
    if (!student.academic_verified_at) return "Your CGPA, backlogs and branch are awaiting TPO verification.";

    if (!Number.isFinite(job.min_cgpa) || job.min_cgpa < 0 || job.min_cgpa > 10
        || !Number.isInteger(job.max_backlogs_allowed) || job.max_backlogs_allowed < 0) {
        return "The drive’s academic requirements are incomplete.";
    }
    if (student.cgpa === null || !Number.isFinite(student.cgpa) || student.cgpa < 0 || student.cgpa > 10) {
        return "Add a valid CGPA to your profile.";
    }
    if (student.cgpa < job.min_cgpa) return `This drive requires a CGPA of at least ${job.min_cgpa}.`;

    const backlogs = student.active_backlogs;
    if (backlogs === null || !Number.isInteger(backlogs) || backlogs < 0) return "Add a valid backlog count to your profile.";
    if (backlogs > job.max_backlogs_allowed) return `This drive allows up to ${job.max_backlogs_allowed} active backlogs.`;

    const branch = (student.branch?.trim() || student.department?.trim())?.toLowerCase();
    if (!branch) return "Add your branch to your profile.";
    if (!job.allowed_departments?.some(dept => dept?.trim().toLowerCase() === branch)) {
        return "Your branch is outside this drive’s list of eligible branches.";
    }
    return null;
}
