export const tools = {
    policy: "Ask Recruvia", interview_start: "Interview questions", interview_review: "Interview feedback",
    interview_retry: "Interview reassessment", plan: "Skill gap plan", notes: "Revision notes",
    quiz: "Adaptive quizzes", ats: "Résumé coaching", career: "Career guidance", project: "GitHub project review",
    matching: "Application matching", discovery: "Candidate discovery", draft: "Job description drafts", rulebook: "Rulebook indexing",
};
export type Tool = keyof typeof tools;
export const features = Object.keys(tools) as Tool[];
export type Limits = {
    minute_limit: number; day_limit: number; parallel_limit: number;
    day_usd: number; month_usd: number; inr_rate: number;
};
export type Settings = Limits & { paused: Tool[]; revision: number; since: string; changed_at: string };
const empty = {
    attempts: 0, successes: 0, hits: 0, shared: 0, limited: 0, pauses: 0, quota: 0, cooldown: 0,
    timeouts: 0, unavailable: 0, elapsed_ms: 0, input_tokens: 0, output_tokens: 0, approx_tokens: 0,
    usd: 0, saved: 0, unpriced: 0, helpful: 0, unhelpful: 0,
};
export type Usage = typeof empty & { feature: Tool; day: string };
export type Operations = {
    today: string; month: string; rows: Usage[]; settings: Settings; configured: boolean;
    current: { day: number; month: number; quota: number; cooldown: number; last_quota: string | null;
        last_event: string | null; unpriced: number };
};

export function ratio(top: number, bottom: number) {
    if (!bottom) return "—";
    const percent = top * 100 / bottom;
    if (percent > 0 && percent < 0.1) return "<0.1%";
    if (percent < 100 && percent > 99.9) return ">99.9%";
    return Number(percent.toFixed(1)) + "%";
}
export function money(value: number, rupees = false) {
    const small = value > 0 && value < 0.000001;
    return (small ? "<" : "") + (rupees ? "₹" : "$") + (small ? "0.000001" :
        value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.01 ? 6 : 2 }));
}
export function latency(ms: number | null) {
    return ms === null ? "—" : ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(2) + " s";
}
export function summarize(rows: Usage[]) {
    const sum = { ...empty };
    const keys = Object.keys(sum) as (keyof typeof empty)[];
    for (const row of rows) for (const key of keys) sum[key] += row[key] ?? 0;
    const { attempts, successes, hits, shared, elapsed_ms, helpful, unhelpful } = sum;
    return { ...sum, avoided: hits + shared, votes: helpful + unhelpful, failures: attempts - successes,
        tokens: sum.input_tokens + sum.output_tokens + sum.approx_tokens,
        successRate: ratio(successes, attempts), failureRate: ratio(attempts - successes, attempts),
        average: attempts ? elapsed_ms / attempts : null,
        hitRate: ratio(hits, attempts + hits + shared), reuseRate: ratio(hits + shared, attempts + hits + shared),
        satisfaction: ratio(helpful, helpful + unhelpful) };
}
export function byDay(data: Operations) {
    const prefix = data.month.slice(0, 7);
    const year = Number(prefix.slice(0,4));
    const month = Number(prefix.slice(5));
    const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return Array.from({ length }, (_, i) => {
        const day = prefix + "-" + String(i + 1).padStart(2, "0");
        return { day, ...summarize(data.rows.filter(row => row.day === day)) };
    });
}
export function warnings({ current, settings, configured }: Operations) {
    const alerts: string[] = [];
    if (!configured) alerts.push("Usage reporting needs a server key. Totals may be incomplete.");
    if (current.quota) alerts.push("Gemini returned " + current.quota + " quota or rate limit responses today. Check provider quotas before increasing limits.");
    if (current.cooldown) alerts.push(current.cooldown + " calls skipped today while Gemini was cooling down.");
    for (const period of ["day", "month"] as const) {
        const spent = current[period], threshold = period === "day" ? settings.day_usd : settings.month_usd;
        if (spent >= threshold * 0.8) alerts.push((period === "day" ? "Daily" : "Monthly") +
            (spent >= threshold ? " spending alert reached" : " spending alert approaching") +
            " · " + money(spent) + " of " + money(threshold) + " (" + ratio(spent, threshold) + ").");
    }
    if (current.unpriced) alerts.push(current.unpriced + " provider attempts this month have no cost estimate.");
    return alerts;
}
