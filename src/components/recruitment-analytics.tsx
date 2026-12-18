"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { stageNames } from "@/lib/application-history";
import { offerMetrics, rate, scoreBands, stageMetrics, type RecruitmentReport } from "@/lib/recruitment-funnel";

type Drive = { id: string; title: string; deadline: string };
const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const heading = "text-base font-bold text-slate-950";
const caption = "mt-1 text-xs leading-5 text-slate-600";
const campusDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

function Bar({ count, total, color }: { count: number; total: number; color: string }) {
    return (
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div className={"h-full rounded-full " + color} style={{ width: total ? (100 * count / total) + "%" : "0%" }} />
        </div>
    );
}

function Distribution({ title, subtitle, items, total }: {
    title: string; subtitle: string; items: { label: string; count: number; color: string }[]; total: number;
}) {
    return (
        <section aria-label={title} className={card}>
            <h3 className={heading}>{title}</h3>
            <p className={caption}>{subtitle}</p>
            <ul className="mt-4 space-y-3">
                {items.map(({ label, count, color }) => (
                    <li key={label}>
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                            <span className="font-medium text-slate-800 [overflow-wrap:anywhere]">{label}</span>
                            <span className="shrink-0 tabular-nums"><strong>{count}</strong>
                                <span className="inline-block w-16 text-right text-xs text-slate-600">{rate(count, total)}</span>
                            </span>
                        </div>
                        <Bar count={count} total={total} color={color} />
                    </li>
                ))}
            </ul>
        </section>
    );
}

function Funnel({ report }: { report: RecruitmentReport }) {
    const [current, setCurrent] = useState(false);
    const stages = stageMetrics(report);
    return (
        <section aria-label="Recruitment funnel" className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={heading}>Recruitment funnel</h3>
                <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-semibold">
                    {["Stages reached", "Current status"].map((name, i) => (
                        <button key={name} type="button" aria-pressed={current === Boolean(i)} onClick={() => setCurrent(Boolean(i))}
                            className={"rounded-md px-3 py-2 " + (current === Boolean(i) ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600")}>
                            {name}
                        </button>
                    ))}
                </div>
            </div>
            {current ? <>
                <p className={caption}>Each application appears once at its latest stage.</p>
                <ul className="mt-3 space-y-3">
                    {Object.entries(stageNames).map(([key, name]) => {
                        const n = report.current[key] ?? 0;
                        return <li key={key} className="grid grid-cols-[minmax(0,1fr)_0.8fr_2rem_3.5rem] items-center gap-2 text-xs sm:text-sm">
                            <span>{key === "rejected" ? "Rejected by HR" : key === "declined" ? "Declined by student" : name}</span>
                            <Bar count={n} total={report.total} color="bg-indigo-500" />
                            <strong className="text-right">{n}</strong>
                            <span className="text-right text-xs text-slate-600">{rate(n, report.total)}</span>
                        </li>;
                    })}
                </ul>
            </> : <>
                <p className={caption}>Each application counts once at every stage it reached.</p>
                <table className="mt-3 w-full table-fixed text-left text-xs tabular-nums sm:text-sm">
                    <thead className="text-xs text-slate-500">
                        <tr>
                            <th scope="col" className="w-[35%] py-2 font-medium">Stage</th>
                            <th scope="col" className="w-[31%] px-1 font-medium">Reached</th>
                            <th scope="col" className="text-right font-medium">From previous</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {stages.map(stage => (
                            <tr key={stage.key}>
                                <th scope="row" className="py-2 pr-2 font-medium text-slate-800">{stage.name}</th>
                                <td className="px-1 py-2">
                                    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1">
                                        <strong>{stage.reached}</strong>
                                        <span className="text-xs text-slate-600">{stage.share}</span>
                                    </div>
                                    <Bar count={stage.reached} total={report.total} color={stage.key === "accepted" ? "bg-emerald-600" : "bg-indigo-500"} />
                                </td>
                                <td className="py-1.5 text-right">
                                    <strong>{stage.conversion}</strong>
                                    {stage.base > 0 && <span className="block text-xs text-slate-500">{stage.converted} of {stage.base}</span>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <p className="mt-3 rounded-lg bg-indigo-50 px-3 py-2 text-xs leading-5 text-indigo-950">
                    “Reached” shows the share of all applications. “From previous” shows how many moved from the previous stage to this one. Skipped or unrecorded rounds don’t count as conversions.
                </p>
            </>}
        </section>
    );
}

function Report({ report }: { report: RecruitmentReport }) {
    const { offers, total, students } = report;
    const { issued, decided, offerRate, acceptance, decline } = offerMetrics(offers, total);
    const responses = [
        { label: "Accepted", count: offers.accepted, color: "bg-emerald-600" },
        { label: "Declined", count: offers.declined, color: "bg-rose-500" },
        { label: "Pending", count: offers.pending, color: "bg-amber-400" },
        { label: "Expired", count: offers.expired ?? 0, color: "bg-slate-400" },
    ];
    const summaries = [
        ["Applications", total, students + (students === 1 ? " distinct student" : " distinct students"), "text-slate-950"],
        ["Offer rate", offerRate, issued + (issued === 1 ? " offer from " : " offers from ") + total + (total === 1 ? " application" : " applications"), "text-indigo-700"],
        ["Offer acceptance", acceptance, decided ? offers.accepted + " of " + decided + " accepted" : "No decisions yet", "text-emerald-700"],
        ["Offer rejection", decline, decided ? offers.declined + " of " + decided + " declined" : "No decisions yet", "text-rose-700"],
    ];
    return (
        <div className="space-y-5 tabular-nums">
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {summaries.map(([title, value, note, color]) => (
                    <div key={title} className={card}>
                        <dt className="text-xs font-semibold text-slate-600 sm:text-sm">{title}</dt>
                        <dd className={"mt-2 text-2xl font-bold tracking-tight sm:text-3xl " + color}>{value}</dd>
                        <dd className={caption}>{note}</dd>
                    </div>
                ))}
            </dl>
            <div className="grid items-start gap-5 lg:grid-cols-[1.45fr_1fr]">
                <Funnel report={report} />
                <div className="min-w-0 space-y-5">
                    <section aria-label="Offer decisions" className={card}>
                        <div className="flex items-center justify-between gap-2">
                            <h3 className={heading}>Offer decisions</h3>
                            <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold">{issued} issued</span>
                        </div>
                        {issued ? <>
                            <div aria-hidden="true" className="mt-4 flex h-4 overflow-hidden rounded-lg bg-slate-100">
                                {responses.map(r => <div key={r.label} className={r.color} style={{ width: 100 * r.count / issued + "%" }} />)}
                            </div>
                            <ul className="mt-4 space-y-2 text-sm">
                                {responses.map(r => <li key={r.label} className="flex items-center gap-2">
                                    <span className={"size-2.5 rounded-full " + r.color} aria-hidden="true" />
                                    <span className="flex-1">{r.label}</span>
                                    <strong>{r.count}</strong>
                                    <span className="w-16 text-right text-xs text-slate-600">{rate(r.count, issued)}</span>
                                </li>)}
                            </ul>
                            <p className="mt-4 border-t border-slate-100 pt-3 text-xs leading-5 text-slate-600">
                                This chart includes all offers. Acceptance and rejection rates above use only offers students have answered.
                            </p>
                        </> : <p className="mt-3 text-sm text-slate-600">No offers issued yet.</p>}
                    </section>
                    <Distribution title="Applications by branch" total={total} subtitle="Share of all applications using the current student profile."
                        items={report.branches.map(row => ({ ...row, color: "bg-teal-600" }))} />
                </div>
            </div>
            <Distribution title="AI match scores" total={total}
                subtitle={(total - (report.scores.unscored ?? 0)) + " of " + total + " scored. Shares include applications without a score."}
                items={scoreBands.map(([key, label]) => ({
                    label, count: report.scores[key] ?? 0, color: key === "unscored" ? "bg-slate-400" : "bg-indigo-500",
                }))} />
        </div>
    );
}

export function RecruitmentAnalytics({ jobs, initialDrive, onBack }: {
    jobs: Drive[]; initialDrive: string; onBack: () => void;
}) {
    const [drive, setDrive] = useState(initialDrive);
    const [revision, setRevision] = useState(0);
    const [report, setReport] = useState<RecruitmentReport | null>(null);
    const [error, setError] = useState("");

    function refresh(id: string) {
        setDrive(id);
        setReport(null);
        setError("");
        setRevision(previous => previous + 1);
    }

    useEffect(() => {
        const controller = new AbortController();
        const unavailable = "Could not load recruitment analytics. Please try refreshing.";
        async function load() {
            const { data, error } = await supabase.rpc("hr_recruitment_funnel", { p_job_id: drive || null })
                .abortSignal(controller.signal);
            if (controller.signal.aborted) return;
            if (error || !data) {
                setError(error?.code === "42501" ? "Only approved recruiters can view analytics for their own drives." : unavailable);
            } else {
                setReport(data);
            }
        }
        void load().catch(() => { if (!controller.signal.aborted) setError(unavailable); });
        const onVisible = () => { if (!document.hidden) refresh(drive); };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            controller.abort();
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [drive, revision]);

    return (
        <section aria-label="Recruitment analytics" className="space-y-5 text-slate-800">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <button type="button" onClick={onBack} className="mb-2 text-sm font-semibold text-indigo-700 hover:underline">← Back to drives</button>
                    <h2 className="text-2xl font-bold tracking-tight text-slate-950">Recruitment analytics</h2>
                    <p className={caption}>Includes closed drives. Each application counts separately across drives.</p>
                </div>
                <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
                    <select aria-label="Analytics drive" className="min-w-0 flex-1 truncate rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm sm:max-w-xs"
                        value={drive} onChange={e => refresh(e.target.value)}>
                        <option value="">All my drives</option>
                        {jobs.map(job => <option key={job.id} value={job.id}>{job.title} · {campusDate.format(new Date(job.deadline))}</option>)}
                    </select>
                    <button type="button" onClick={() => refresh(drive)} aria-label="Refresh analytics"
                        className="rounded-lg border border-indigo-200 bg-white px-3 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">Refresh</button>
                </div>
            </div>
            {error ? <p role="alert" className="rounded-xl bg-red-50 p-5 text-red-800">{error}</p>
                : !report ? <p role="status" className={card}>Loading analytics…</p>
                : !report.total ? <div className={card}>
                    <h3 className={heading}>No applications yet</h3>
                    <p className={caption}>The funnel and distributions will appear once students apply.</p>
                </div> : <Report report={report} />}
        </section>
    );
}
