export type PlacementRules = {
    version: number;
    rules: string[];
};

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
