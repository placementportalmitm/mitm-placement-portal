export type JobBrief = { title: string; experience: string; requirements: string };
export type JobDraft = { description: string; responsibilities: string[]; requiredSkills: string[] };

export const briefLimits = { title: 180, experience: 160, requirements: 1600 };

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Explicitly project the three fields that may leave the portal.
export function jobBrief(value: unknown): JobBrief | null {
    if (!record(value) || typeof value.title !== "string") return null;
    const { title, experience = "", requirements = "" } = value;
    if (typeof experience !== "string" || typeof requirements !== "string" ||
        !title.trim() || title.length > briefLimits.title || experience.length > briefLimits.experience ||
        requirements.length > briefLimits.requirements) return null;
    return { title: title.trim(), experience: experience.trim(), requirements: requirements.trim() };
}

function entries(input: unknown, limit: number, width: number) {
    if (!Array.isArray(input) || !input.length || input.length > limit) return null;
    const distinct = new Map<string, string>();
    for (const entry of input) {
        if (typeof entry !== "string") return null;
        const clean = entry.replace(/^\s*(?:[-*•]|\d+[.)])\s+/u, "").trim();
        if (!clean || clean.length > width || /[\r\n]/.test(clean)) return null;
        if (!distinct.has(clean.toLowerCase())) distinct.set(clean.toLowerCase(), clean);
    }
    return [...distinct.values()];
}

export function jobDraft(value: unknown): JobDraft | null {
    if (!record(value) || typeof value.description !== "string") return null;
    const description = value.description.trim();
    const responsibilities = entries(value.responsibilities, 12, 500);
    const requiredSkills = entries(value.requiredSkills, 24, 100);
    if (!description || description.length > 5000 || !responsibilities || !requiredSkills ||
        requiredSkills.some(skill => /[,;|]/.test(skill))) return null;
    return { description, responsibilities, requiredSkills };
}

// Existing drive descriptions preserve line breaks on the student portal and
// are embedded as a whole for applicant matching. Keep responsibilities there.
export function driveDescription(draft: JobDraft) {
    return draft.description + "\n\nResponsibilities\n" + draft.responsibilities.map(line => "• " + line).join("\n");
}

// Split only the bullet format used above. Free-form descriptions still render intact.
export function descriptionSections(text: string) {
    const marker = "\n\nResponsibilities\n";
    const index = text.lastIndexOf(marker);
    if (index > 0) {
        const lines = text.slice(index + marker.length).split("\n");
        if (lines.every(line => line.startsWith("• ") && line.slice(2).trim())) {
            return { overview: text.slice(0, index), responsibilities: lines.map(line => line.slice(2)) };
        }
    }
    return { overview: text, responsibilities: [] };
}
