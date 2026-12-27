import type { Application } from "./applicant-search";

export type DiscoveryHit = {
    id: string;
    fts_rank: number | null;
    semantic_rank: number | null;
    evidence: string[];
    resume_matches?: string[];
    project_matches?: string[];
    semantic_source?: "profile skills" | "confirmed evidence" | null;
    score: number;
};

export type DiscoveryResult = {
    query: string;
    profiles: number;
    indexed: number;
    semantic: boolean;
    hits: DiscoveryHit[];
};

export const queryHint = "Describe skills or project work in up to 300 characters. Leave out personal details, contact information and links.";

export function discoveryRequest(input: unknown) {
    if (!input || typeof input !== "object" || Object.keys(input).length !== 2) return null;
    const { job, query } = input as { job?: unknown; query?: unknown };
    if (typeof job !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(job) ||
        typeof query !== "string" || query.length > 300 || !/[\p{L}\p{N}]/u.test(query) ||
        /@|https?:|www\.|\b\d[a-z]{2}\d{2}[a-z]{2}\d{3}\b|(?:\d[\s().+-]*){7}|\0/i.test(query)) return null;
    return { job, query: query.trim().replace(/\s+/g, " ") };
}

// A stage change doesn't affect relevance. An updated skill list or a new applicant does.
export function discoveryRoster(applicants: Application[]) {
    return JSON.stringify(applicants.map(row => [row.id, row.student?.extracted_skills_text]).sort(([a], [b]) =>
        String(a).localeCompare(String(b))));
}

export function rankApplicants(rows: Application[], hits: DiscoveryHit[]) {
    const allowed = new Map(rows.map(row => [row.id, row]));
    return hits.flatMap(hit => {
        const row = allowed.get(hit.id);
        if (!row?.student) return [];
        allowed.delete(hit.id);
        return [row];
    });
}

export function discoveryCounts(hits: DiscoveryHit[]) {
    let both = 0, keywords = 0, related = 0;
    for (const hit of hits) {
        if (hit.fts_rank && hit.semantic_rank) both++;
        else if (hit.fts_rank) keywords++;
        else if (hit.semantic_rank) related++;
    }
    return { both, keywords, related };
}
