export type PlacementSummary = {
    students: number;
    placed: number;
    manual: number;
    salaries: number;
    lowest: number | null;
    highest: number | null;
    average: number | null;
    median: number | null;
};

export type Outcomes = {
    issued: number;
    accepted: number;
    declined: number;
    pending: number;
    expired: number;
};
export type Breakdown = Outcomes & { label: string };
export type Company = Breakdown & {
    drives: number;
    applications: number;
    applicants: number;
    average: number | null;
    highest: number | null;
};
export type PlacementAnalytics = {
    checked_at: string;
    summary: PlacementSummary;
    offers: Outcomes;
    branches: (PlacementSummary & { label: string })[];
    companies: Company[];
    months: Breakdown[];
    tiers: Breakdown[];
};

export const outcomes = ["accepted", "declined", "pending", "expired"] as const;
export const ratio = (part: number, total: number) => total > 0 ? part / total : null;
export const decisionRate = (o: Outcomes, kind: "accepted" | "declined") => ratio(o[kind], o.accepted + o.declined);
const percent = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });
export const asPercent = (value: number | null) => value == null ? "—" : percent.format(value);
export const asLpa = (value: number | null) => value == null ? "—" : value.toFixed(2);
const monthFormat = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const monthLabel = (month: string) => monthFormat.format(new Date(month + "-01T00:00:00+05:30"));

function validCount(n: number) {
    return Number.isSafeInteger(n) && n >= 0;
}
function validOutcome(row: Outcomes) {
    return validCount(row.issued) && outcomes.every(key => validCount(row[key])) &&
        outcomes.reduce((sum, key) => sum + row[key], 0) === row.issued;
}
function validPlacement(row: PlacementSummary) {
    const { students, placed, salaries, manual, lowest, highest, average, median } = row;
    return [students, placed, salaries, manual].every(validCount) && placed <= students && manual + salaries === placed &&
        [lowest, highest, average, median].every(v => salaries ? v !== null && Number.isFinite(v) && v >= 0 : v === null);
}

// Fail closed on incomplete data so a partial set never becomes an official report.
export function checkAnalytics(data: PlacementAnalytics | null): PlacementAnalytics {
    if (data?.summary && data.offers && Number.isFinite(Date.parse(data.checked_at)) &&
        validPlacement(data.summary) && validOutcome(data.offers) && data.summary.salaries === data.offers.accepted &&
        Array.isArray(data.branches) && data.branches.every(validPlacement) &&
        (["students", "placed", "manual", "salaries"] as const).every(key =>
            data.branches.reduce((n, b) => n + b[key], 0) === data.summary[key]) &&
        [data.months, data.tiers, data.companies].every(group => Array.isArray(group) && group.every(validOutcome) &&
            outcomes.every(key => group.reduce((n, row) => n + row[key], 0) === data.offers[key]))) {
        return data;
    }
    throw Error("The placement totals could not be verified. Refresh the report.");
}

// One set of denominators for the screen and every worksheet.
export function analyticsView(report: PlacementAnalytics) {
    const placement = <T extends PlacementSummary>(row: T) => ({
        ...row, unplaced: row.students - row.placed, placement: ratio(row.placed, row.students),
    });
    const decisions = <T extends Outcomes>(row: T) => ({
        ...row, acceptance: decisionRate(row, "accepted"), decline: decisionRate(row, "declined"),
    });
    return {
        checked_at: report.checked_at,
        summary: placement(report.summary),
        offers: decisions(report.offers),
        branches: report.branches.map(placement),
        companies: report.companies.map(decisions),
        months: report.months.map(row => ({ ...decisions(row), month: monthLabel(row.label) })),
        tiers: report.tiers.map(decisions),
    };
}

export type AnalyticsView = ReturnType<typeof analyticsView>;
