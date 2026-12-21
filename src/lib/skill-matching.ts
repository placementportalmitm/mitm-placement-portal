const aliases = new Map([
    ["js", "javascript"], ["ts", "typescript"], ["react.js", "react"], ["reactjs", "react"],
    ["node", "node.js"], ["nodejs", "node.js"], ["nextjs", "next.js"],
    ["postgres", "postgresql"], ["tailwind", "tailwind css"], ["tailwindcss", "tailwind css"],
]);

export function skillKey(name: string) {
    const key = name.trim().toLowerCase().replace(/\s+/g, " ");
    return aliases.get(key) ?? key;
}

// Free-text PDF matching needs token boundaries. For instance, JavaScript is not evidence of Java.
export function mentionsSkill(text: string, name: string) {
    const key = skillKey(name);
    if (!key) return false;
    const variants = [key, ...[...aliases].filter(([, value]) => value === key).map(([alias]) => alias)];
    return variants.some(value => {
        const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
        // A standalone JS abbreviation counts, the suffix in Next.js does not.
        const boundary = value === "js" ? "(?<![\\p{L}\\p{N}_+#.])" : "(?<![\\p{L}\\p{N}_+#])";
        return new RegExp(boundary + escaped + "(?![\\p{L}\\p{N}_+#])", "iu").test(text);
    });
}

export function matchResumeTerms(text: string, terms: string[]) {
    const matched: string[] = [];
    const missing: string[] = [];
    for (const term of terms) (mentionsSkill(text, term) ? matched : missing).push(term);
    return { matched, missing };
}

// Only supplementary terms actually printed in the posting can contribute to the score.
export function descriptionKeywords(description: string, required: string[], proposed: string[]) {
    const seen = new Set(required.map(skillKey));
    const result: string[] = [];
    for (const value of proposed) {
        const term = value.trim().replace(/\s+/g, " ");
        const key = skillKey(term);
        if (seen.has(key) || !description.toLowerCase().includes(term.toLowerCase()) || !mentionsSkill(description, term)) continue;
        seen.add(key);
        result.push(term);
    }
    return result;
}

export function parseSkills(input: string) {
    const unique = new Map<string, string>();
    for (const item of input.split(/[,;\n|]+/)) {
        const key = skillKey(item);
        if (key && !unique.has(key)) unique.set(key, item.trim());
    }
    return [...unique.values()];
}

export function compareSkills(required: string[], listed: string) {
    const keys = new Set(parseSkills(listed).map(skillKey));
    const matched: string[] = [];
    const missing: string[] = [];
    for (const skill of required) {
        if (keys.has(skillKey(skill))) matched.push(skill);
        else missing.push(skill);
    }
    return { matched, missing };
}

// Keep the student's checklist consistent with recruiter matching. Count aliases only once.
export function skillCoverage(required: string[], listed: string) {
    const skills = parseSkills(required.join(","));
    const profile = parseSkills(listed);
    const { matched, missing } = compareSkills(skills, listed);
    return { matched, missing, profile, total: skills.length };
}
