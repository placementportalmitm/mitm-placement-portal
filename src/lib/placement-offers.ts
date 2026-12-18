export type Offer = {
    id: string;
    job_id: string;
    tier: string;
    offered_ctc: number;
    company_at_issue: string | null;
    issued_at: string;
    expires_at: string;
    accepted_by_student: boolean | null;
    responded_at: string | null;
    expired_at: string | null;
    jobs: { title: string } | null;
};

export const offerFields = "id, job_id, offered_ctc, tier, company_at_issue, issued_at, expires_at, accepted_by_student, responded_at, expired_at, jobs(title)";

export function offerStatus(offer: Pick<Offer, "accepted_by_student" | "expires_at" | "expired_at">, now: number) {
    if (offer.accepted_by_student !== null) return offer.accepted_by_student ? "Accepted" : "Declined";
    return offer.expired_at || Date.parse(offer.expires_at) <= now ? "Expired" : "Pending";
}

export function offerDeadlineDefault(now: number) {
    // Round up to the next minute, since datetime-local has minute resolution.
    return new Date((Math.ceil(now / 60000) + 7 * 24 * 60 + 330) * 60000).toISOString().slice(0, 16);
}

export async function pdfPayload(file: Blob) {
    if (file.size > 5 * 1024 * 1024 || await file.slice(0, 5).text() !== "%PDF-") {
        throw new Error("Choose a valid PDF up to 5 MB.");
    }
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(new Error("Could not read the letter."));
        reader.readAsDataURL(file);
    });
}
