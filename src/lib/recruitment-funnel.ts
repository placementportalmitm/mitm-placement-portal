export const funnelStages = [
    ["applied", "Applied"], ["shortlisted", "Shortlisted"], ["aptitude_cleared", "Aptitude cleared"],
    ["interviewing", "Interviewing"], ["technical_cleared", "Technical round cleared"], ["hr_cleared", "HR round cleared"],
    ["offered", "Offer issued"], ["accepted", "Offer accepted"],
] as const;

type Step = typeof funnelStages[number][0];

export const scoreBands = [
    ["from90", "90–100%"], ["from75", "75–89.99%"], ["from60", "60–74.99%"],
    ["from40", "40–59.99%"], ["under40", "Below 40%"], ["unscored", "Match unavailable"],
] as const;

export type RecruitmentReport = {
    total: number;
    students: number;
    progression: Record<Step, { reached: number; converted: number; prior: Step | null }>;
    current: Record<string, number>;
    offers: { accepted: number; declined: number; pending: number; expired?: number };
    branches: { label: string; count: number }[];
    scores: Partial<Record<typeof scoreBands[number][0], number>>;
};

const percent = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });
export const rate = (part: number, base: number) => base ? percent.format(part / base) : "—";

export function offerMetrics(offers: RecruitmentReport["offers"], applications: number) {
    const decided = offers.accepted + offers.declined;
    const issued = decided + offers.pending + (offers.expired ?? 0);
    return {
        issued, decided, offerRate: rate(issued, applications),
        acceptance: rate(offers.accepted, decided), decline: rate(offers.declined, decided),
    };
}

export function stageMetrics(report: RecruitmentReport) {
    return funnelStages.map(([key, name]) => {
        const { reached, converted, prior } = report.progression[key];
        const base = prior ? report.progression[prior].reached : 0;
        return { key, name, reached, share: rate(reached, report.total), converted, base, conversion: rate(converted, base) };
    });
}
