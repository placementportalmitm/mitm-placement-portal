import { BreakdownChart } from "./breakdown-chart";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime } from "@/lib/application-history";
import {
    analyticsView, asLpa, asPercent, checkAnalytics, outcomes, type AnalyticsView, type Breakdown,
} from "@/lib/placement-analytics";

const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";
const heading = "text-lg font-bold text-slate-950";
const secondary = "rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50";
const colors = { accepted: "bg-emerald-600", declined: "bg-rose-500", pending: "bg-amber-400", expired: "bg-slate-400" };

async function loadReport(signal: AbortSignal) {
    const { data, error } = await supabase.rpc("tpo_placement_analytics").abortSignal(signal);
    if (error) throw Error(error.code === "42501"
        ? "Only active, approved TPOs can open this report." : "Could not load placement analytics. Try refreshing.");
    return analyticsView(checkAnalytics(data));
}

function PlacementCards({ report }: { report: AnalyticsView }) {
    const { summary: s } = report;
    return (
        <div className="grid gap-4 lg:grid-cols-[minmax(21rem,0.95fr)_1.5fr]">
            <div className="flex flex-wrap items-center gap-5 rounded-2xl bg-indigo-950 p-5 text-white shadow-sm sm:p-6">
                <div className="grid size-28 shrink-0 place-items-center rounded-full"
                    style={{ background: "conic-gradient(#5eead4 " + (s.placement ?? 0) * 100 + "%, #39376a 0)" }}>
                    <div className="grid size-24 place-items-center rounded-full bg-indigo-950 text-2xl font-bold">
                        {asPercent(s.placement)}
                    </div>
                </div>
                <div className="min-w-36 flex-1">
                    <h3 className="font-semibold text-indigo-200">Placement rate</h3>
                    <p className="mt-1 text-2xl font-bold">{s.placed} <span className="text-base font-medium">of {s.students} placed</span></p>
                    <p className="mt-2 text-indigo-100">{s.unplaced} unplaced</p>
                    <p className="mt-1 text-xs text-indigo-200">{s.manual} recorded manually</p>
                </div>
            </div>
            <div className={card}>
                <h3 className="font-bold text-slate-950">Accepted CTC <span className="font-normal text-slate-500">· LPA</span></h3>
                <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(["highest", "average", "median", "lowest"] as const).map(key =>
                        <div key={key}>
                            <dt className="capitalize text-slate-600">{key}</dt>
                            <dd className="mt-0.5 text-2xl font-bold text-slate-950">{asLpa(s[key])}</dd>
                        </div>)}
                </dl>
                <p className="mt-3 text-xs text-slate-600">{s.salaries
                    ? "Based on " + s.salaries + " accepted " + (s.salaries === 1 ? "offer." : "offers.") + " Manual placements have no recorded CTC."
                    : "No accepted offers with a recorded CTC yet."}</p>
            </div>
        </div>
    );
}

function OutcomesBar({ row, maximum }: { row: Breakdown; maximum: number }) {
    return (
        <div className="flex h-4 overflow-hidden rounded bg-slate-100" aria-hidden="true">
            {outcomes.map(key => <span key={key} className={colors[key]}
                style={{ width: (maximum ? row[key] / maximum * 100 : 0) + "%" }} />)}
        </div>
    );
}

function OfferTrends({ report }: { report: AnalyticsView }) {
    const [range, setRange] = useState("6");
    const { offers: o, tiers } = report;
    const months = report.months.slice(-Number(range));
    const maxMonth = Math.max(1, ...months.map(row => row.issued));
    const maxTier = Math.max(1, ...tiers.map(row => row.issued));
    return (
        <section className={card} aria-label="Offer performance">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className={heading}>Offer outcomes <span className="text-sm font-medium text-slate-500">· {o.issued} issued</span></h3>
                <p className="text-slate-600">{o.accepted + o.declined ? <>
                    Student responses · <strong className="text-emerald-800">{asPercent(o.acceptance)} accepted</strong>
                    {" · "}<strong className="text-rose-700">{asPercent(o.decline)} declined</strong>
                </> : "No student decisions yet"}</p>
            </div>
            {o.issued > 0 ? <BreakdownChart unit="Offers" items={outcomes.map(key=>({label:key[0].toUpperCase()+key.slice(1),count:o[key]}))}/> :
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {outcomes.map(key => (
                    <div key={key} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                        <span className={"size-2.5 rounded-sm " + colors[key]} />
                        <span className="mr-auto capitalize">{key}</span>
                        <strong className="text-lg text-slate-950">{o[key]}</strong>
                    </div>
                ))}
            </div>}
            <div className="mt-5 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-bold text-slate-950">Monthly offer trends</h4>
                        {!!report.months.length && <select aria-label="Months shown" className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                            value={range} onChange={e => setRange(e.target.value)}>
                            <option value="6">Last 6 months</option>
                            <option value="12">Last 12 months</option>
                            <option value="0">All months</option>
                        </select>}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">By issue month in IST, with each offer’s current outcome.</p>
                    {months.length ? (
                        <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
                            {months.map(row => <div key={row.label}>
                                <div className="grid grid-cols-[5.2rem_1fr_2.5rem] items-center gap-2">
                                    <span>{row.month}</span>
                                    <OutcomesBar row={row} maximum={maxMonth} />
                                    <strong className="text-right">{row.issued}</strong>
                                </div>
                                <p className="mt-1 text-xs text-slate-600 sm:pl-[5.7rem]">
                                    {outcomes.map(key => row[key] + " " + key).join(" · ")}
                                </p>
                            </div>)}
                        </div>
                    ) : <p className="mt-4 rounded-lg bg-slate-50 p-5 text-slate-600">Monthly trends will appear when HR issues the first offer.</p>}
                </div>
                <div className="min-w-0 lg:border-l lg:border-slate-200 lg:pl-6">
                    <h4 className="font-bold text-slate-950">Offers by tier</h4>
                    <p className="mt-1 text-xs text-slate-600">Accepted / issued across all months</p>
                    <div className="mt-4 space-y-3">
                        {tiers.map(row => <div key={row.label} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2">
                            <span>{row.label}</span>
                            <OutcomesBar row={row} maximum={maxTier} />
                            <span className="font-semibold">{row.accepted} / {row.issued}</span>
                            <span className="sr-only">{row.declined} declined, {row.pending} pending, {row.expired} expired</span>
                        </div>)}
                    </div>
                </div>
            </div>
        </section>
    );
}

function ReportTables({ report }: { report: AnalyticsView }) {
    const [query, setQuery] = useState("");
    const companies = report.companies.filter(row => row.label.toLowerCase().includes(query.trim().toLowerCase()));
    const table = "block w-full text-right lg:table [&_thead]:hidden lg:[&_thead]:table-header-group " +
        "[&_th]:whitespace-nowrap [&_th]:bg-slate-50 [&_th]:px-3 [&_th]:py-3 [&_th]:text-xs [&_th]:font-semibold [&_th]:text-slate-600 " +
        "[&_tbody]:block lg:[&_tbody]:table-row-group [&_tbody_tr]:grid [&_tbody_tr]:grid-cols-2 [&_tbody_tr]:gap-y-3 " +
        "[&_tbody_tr]:py-4 lg:[&_tbody_tr]:table-row lg:[&_td]:px-3 lg:[&_td]:py-3 [&_tr>:first-child]:text-left " +
        "[&_td]:text-left lg:[&_td]:text-right [&_td:first-child]:col-span-2 [&_td:first-child]:[overflow-wrap:anywhere] " +
        "[&_td[data-metric]]:before:block [&_td[data-metric]]:before:text-xs [&_td[data-metric]]:before:text-slate-500 " +
        "[&_td[data-metric]]:before:font-normal [&_td[data-metric]]:before:content-[attr(data-metric)] lg:[&_td[data-metric]]:before:hidden";
    return (
        <>
            <section aria-label="Branch performance" className={card}>
                <h3 className={heading}>Branch performance</h3>
                <p className="mt-1 text-slate-600">Placed students as a share of all registered profiles in each branch.</p>
                {!report.branches.length ? <p className="mt-4">No student profiles yet.</p> : (
                    <div className="mt-4 overflow-x-auto">
                        <table className={table} aria-label="Placements by branch">
                            <thead><tr>{["Branch", "Students", "Placed", "Unplaced", "Placement rate", "Average LPA", "Highest LPA"].map(name =>
                                <th scope="col" key={name}>{name}</th>)}</tr></thead>
                            <tbody className="divide-y divide-slate-100">{report.branches.map(row =>
                                <tr key={row.label}>
                                    <td className="min-w-36 font-semibold">{row.label}</td>
                                    <td data-metric="Students">{row.students}</td><td data-metric="Placed">{row.placed}</td>
                                    <td data-metric="Unplaced">{row.unplaced}</td>
                                    <td data-metric="Placement rate">
                                        <div className="flex items-center gap-2 lg:min-w-32">
                                            <div className="h-2 flex-1 rounded-full bg-indigo-50">
                                                <div className="h-full rounded-full bg-indigo-600" style={{ width: (row.placement ?? 0) * 100 + "%" }} />
                                            </div>
                                            <strong className="w-14 text-indigo-800">{asPercent(row.placement)}</strong>
                                        </div>
                                    </td>
                                    <td data-metric="Average LPA">{asLpa(row.average)}</td><td data-metric="Highest LPA">{asLpa(row.highest)}</td>
                                </tr>)}</tbody>
                        </table>
                    </div>
                )}
            </section>
            <section aria-label="Company performance" className={card}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className={heading}>Company performance</h3>
                    <input type="search" aria-label="Search companies" placeholder="Search companies" value={query}
                        className="max-w-full rounded-lg border border-slate-200 px-3 py-2" onChange={e => setQuery(e.target.value)} />
                </div>
                <p className="mt-1 text-slate-600">Grouped by current company name across drives. Acceptance uses accepted and declined offers only.</p>
                {!companies.length ? <p className="mt-4">{query.trim() ? "No matching companies." : "No companies have posted a drive yet."}</p> : (
                    <div className="mt-4 overflow-x-auto">
                        <table className={table} aria-label="Recruitment by company">
                            <thead><tr>{["Company", "Drives", "Applicants", "Applications", "Issued", "Accepted", "Acceptance", "Average LPA", "Highest LPA"].map(name =>
                                <th scope="col" key={name}>{name}</th>)}</tr></thead>
                            <tbody className="divide-y divide-slate-100">{companies.map(row =>
                                <tr key={row.label}>
                                    <td className="min-w-36 font-semibold">{row.label}</td><td data-metric="Drives">{row.drives}</td>
                                    <td data-metric="Applicants">{row.applicants}</td><td data-metric="Applications">{row.applications}</td>
                                    <td data-metric="Issued">{row.issued}</td>
                                    <td data-metric="Accepted" className="font-semibold text-emerald-800">{row.accepted}</td>
                                    <td data-metric="Acceptance">{asPercent(row.acceptance)}</td>
                                    <td data-metric="Average LPA">{asLpa(row.average)}</td><td data-metric="Highest LPA">{asLpa(row.highest)}</td>
                                </tr>)}</tbody>
                        </table>
                    </div>
                )}
            </section>
        </>
    );
}

export function TpoAnalytics() {
    const [report, setReport] = useState<AnalyticsView | null>(null);
    const [busy, setBusy] = useState<"refresh" | "export" | null>("refresh");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const request = useRef<AbortController | null>(null);

    const refresh = useCallback(async (download = false) => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(download ? "export" : "refresh");
        setError("");
        setNotice("");
        let loaded = false;
        try {
            // Reauthorize and export the same fresh snapshot that is shown on screen.
            const fresh = await loadReport(controller.signal);
            controller.signal.throwIfAborted();
            loaded = true;
            setReport(fresh);
            if (download) {
                const { analyticsWorkbook } = await import("@/lib/placement-analytics-workbook");
                const { blob, filename } = await analyticsWorkbook(fresh);
                controller.signal.throwIfAborted();
                const link = document.createElement("a");
                link.href = URL.createObjectURL(blob);
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
                setNotice("Report refreshed. The Excel download includes all companies and months.");
            }
        } catch (e) {
            if (!controller.signal.aborted) {
                if (!loaded) setReport(null);
                setError(loaded ? "Could not create the workbook. Please retry." :
                    e instanceof Error ? e.message : "Could not load the report.");
            }
        } finally {
            if (request.current === controller) {
                request.current = null;
                setBusy(null);
            }
        }
    }, []);

    useEffect(() => {
        const show = () => { if (!document.hidden) void refresh(); };
        const timer = window.setTimeout(show, 0);
        document.addEventListener("visibilitychange", show);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener("visibilitychange", show);
            request.current?.abort();
            request.current = null;
        };
    }, [refresh]);

    return (
        <section aria-label="Placement analytics" className="space-y-5 text-sm text-slate-800 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-2xl font-bold text-slate-950">Placement analytics</h2>
                    <p className="mt-1 text-slate-600">All student profiles · All drives{report && " · Updated " + formatStageTime(report.checked_at)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void refresh()} disabled={!!busy} className={secondary}>
                        {busy === "refresh" ? "Refreshing…" : "Refresh"}
                    </button>
                    <button type="button" onClick={() => void refresh(true)} disabled={!!busy || !report}
                        className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                        {busy === "export" ? "Preparing Excel…" : "Export full report"}
                    </button>
                </div>
            </div>
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-900">{error}</p>}
            {notice && <p role="status" className="rounded-lg bg-indigo-50 p-3 text-indigo-950">{notice}</p>}
            {report && <>
                <PlacementCards report={report} />
                <OfferTrends report={report} />
                <ReportTables report={report} />
                <p className="text-xs text-slate-600">Excel includes the summary, every branch and company, monthly outcomes and offer tiers.
                    A dash means there is no recorded value or no base for a percentage.</p>
            </>}
        </section>
    );
}
