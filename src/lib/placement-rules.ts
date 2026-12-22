export type PlacementRules = {
    version: number;
    rules: string[];
};

export type Rulebook = PlacementRules & {
    publishedAt: string | null;
    indexed: number;
    history: (PlacementRules & { publishedAt: string | null })[];
};

export function isRulebook(value: unknown): value is Rulebook {
    return isPlacementRules(value) && "indexed" in value && typeof value.indexed === "number"
        && Number.isInteger(value.indexed) && value.indexed >= 0 && value.indexed <= value.rules.length
        && "publishedAt" in value && (value.publishedAt === null || typeof value.publishedAt === "string")
        && "history" in value && Array.isArray(value.history) && value.history.every(isPlacementRules);
}

export function ruleProblem(rules: string[]) {
    if (!rules.length || rules.length > 30) return "Publish between 1 and 30 rules.";
    if (rules.some(rule => typeof rule !== "string" || !rule.trim() || rule.length > 500)) {
        return "Each rule needs 1 to 500 characters.";
    }
    const unique = new Set(rules.map(rule => rule.trim().toLowerCase().replace(/\s+/g, " ")));
    return unique.size !== rules.length ? "Remove duplicate rules before publishing." : "";
}

export type Acceptance = {
    rules_version: number;
    accepted_rules: string[];
};

export function isPlacementRules(value: unknown): value is PlacementRules {
    if (!value || typeof value !== "object") return false;
    const { version, rules } = value as Partial<PlacementRules>;
    return typeof version === "number" && Number.isSafeInteger(version) && version > 0
        && Array.isArray(rules) && rules.length > 0
        && rules.every(rule => typeof rule === "string" && rule.trim().length > 0);
}

// Keep the published order even when students tick the boxes out of order.
// Only the database can set the acceptance timestamp.
export function acceptanceFor(policy: PlacementRules | null, checked: ReadonlySet<number>): Acceptance | null {
    if (!isPlacementRules(policy) || checked.size !== policy.rules.length ||
        !policy.rules.every((_, index) => checked.has(index))) return null;
    return { rules_version: policy.version, accepted_rules: [...policy.rules] };
}
