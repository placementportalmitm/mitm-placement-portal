export type Terms = { matched: string[]; missing: string[] };
export type Check = { label: string; found: boolean; tip: string };
export type Advice = { title: string; action: string; example: string };
export type ResumeReport = {
    score: number | null;
    required: Terms;
    keywords: Terms;
    checks: Check[];
    breakdown: { label: string; points: number; max: number }[];
    suggestions: Advice[];
    // Verified phrases suggested by the model are for coaching only.
    extra?: Terms;
};

export function resumeRequest(input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const record = input as Record<string, unknown>;
    if (Object.keys(record).length !== 1 || typeof record.job !== "string" ||
        !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(record.job)) return null;
    return record.job;
}

export function resumeChecks(text: string): Check[] {
    return [
        { label: "Contact email", found: /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text),
            tip: "Include a professional email address as selectable text." },
        { label: "Education", found: /\b(education|academics?|qualifications?|degrees?|b\.?\s?tech|bachelor|m\.?\s?tech|mba|mca)\b/i.test(text),
            tip: "Add an Education section with your degree and graduation year." },
        { label: "Skills", found: /\b(skills?|technologies|tech stack|competencies|toolkit)\b/i.test(text),
            tip: "Group the tools you can use under a clear Skills heading." },
        { label: "Projects or experience", found: /\b(projects?|experience|internships?|employment|work history)\b/i.test(text),
            tip: "Describe a project or internship and your specific contribution." },
    ];
}

export function jobText(text: string, limit: number) {
    return text.slice(0, limit).normalize("NFKC").replace(/\S+@\S+|https?:\/\/\S+|\b\d{10,}\b/gi, "[omitted]")
        .replace(/\s+/g, " ").trim();
}

export function resumeBody(text: string) {
    // A portfolio URL or contact address is not evidence of a skill.
    return text.normalize("NFKC").replace(/\S+@\S+|(?:https?:\/\/|www\.)\S+/gi, " ").replace(/\s+/g, " ").trim();
}

export function scoreResume(required: Terms, keywords: Terms, checks: Check[], suggestions: Advice[]): ResumeReport | null {
    const skills = required.matched.length + required.missing.length;
    const phrases = keywords.matched.length + keywords.missing.length;
    if ((!skills && !phrases) || checks.length !== 4) return null;
    const breakdown = [];
    if (skills) {
        const max = phrases ? 60 : 80;
        breakdown.push({ label: "Required skills", points: Math.round(max * required.matched.length / skills), max });
    }
    if (phrases) {
        const max = skills ? 20 : 80;
        breakdown.push({ label: "Job description keywords", points: Math.round(max * keywords.matched.length / phrases), max });
    }
    breakdown.push({ label: "Résumé basics", points: checks.filter(c => c.found).length * 5, max: 20 });
    return { score: breakdown.reduce((sum, row) => sum + row.points, 0), required, keywords, checks, breakdown, suggestions };
}
