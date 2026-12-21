const aliases = new Map([
    ["js", "javascript"], ["ts", "typescript"], ["react.js", "react"], ["reactjs", "react"],
    ["node", "node.js"], ["nodejs", "node.js"], ["nextjs", "next.js"],
    ["postgres", "postgresql"], ["tailwind", "tailwind css"], ["tailwindcss", "tailwind css"],
]);

export function skillKey(name: string) {
    const key = name.trim().toLowerCase().replace(/\s+/g, " ");
    return aliases.get(key) ?? key;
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
