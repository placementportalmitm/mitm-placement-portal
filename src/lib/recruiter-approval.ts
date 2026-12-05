export function hasRecruiterApproval(profile: { is_verified_by_tpo: boolean; approval_reviewed_at: string | null }) {
    return profile.is_verified_by_tpo && Boolean(profile.approval_reviewed_at);
}
