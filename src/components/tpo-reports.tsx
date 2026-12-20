import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { allGroups, batchLabel, buildPlacementReport, institution, type Filters, type PlacementReport } from "@/lib/placement-report";
import { asLpa, asPercent } from "@/lib/placement-analytics";

const button = "rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-semibold text-slate-800 disabled:opacity-50";
const field = "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal";
type Format = "pdf" | "xlsx";

async function snapshot(filters: Filters, signal: AbortSignal) {
    const { data, error } = await supabase.rpc("tpo_placement_report", {
        p_year: filters.year, p_branch: filters.branch, p_company: filters.company,
    }).abortSignal(signal);
    if (error || !data) throw Error("Report unavailable. Check your TPO access and try again.");
    return buildPlacementReport(data, filters);
}

export function TpoReports({ directory }: { directory: () => void }) {
    const [report, setReport] = useState<PlacementReport | null>(null);
    const [filters, setFilters] = useState<Filters>(allGroups);
    const [busy, setBusy] = useState<Format | "loading" | null>("loading");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const request = useRef<AbortController | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        request.current = controller;
        snapshot(filters, controller.signal).then(value => {
            if (!controller.signal.aborted) setReport(value);
        }).catch(() => {
            if (controller.signal.aborted) return;
            setReport(null);
            setError("Could not load the report. Check your TPO access and refresh.");
        }).finally(() => { if (!controller.signal.aborted) setBusy(null); });
        return () => { controller.abort(); request.current?.abort(); };
    }, [filters]);

    function load(next: Partial<Filters>) {
        setBusy("loading"); setError(""); setNotice("");
        setFilters({ ...filters, ...next });
    }

    async function download(format: Format) {
        if (busy || !report) return;
        setBusy(format);
        setNotice("");
        setError("");
        const controller = new AbortController();
        request.current = controller;
        try {
            const fresh = await snapshot(filters, controller.signal);
            if (controller.signal.aborted) return;
            setReport(fresh);
            if (JSON.stringify(fresh.tables) !== JSON.stringify(report.tables)) {
                setNotice("Records changed. Review the refreshed totals and download again.");
                return;
            }
            const blob = format === "pdf" ? await (await import("@/lib/placement-report-pdf")).placementPdf(fresh)
                : await (await import("@/lib/placement-report-excel")).placementExcel(fresh);
            if (controller.signal.aborted) return;
            const link = document.createElement("a");
            const url = URL.createObjectURL(blob);
            link.href = url;
            link.download = fresh.filename + "." + format;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            setNotice("Download prepared for " + fresh.scope + ".");
        } catch {
            if (!controller.signal.aborted) setError("Could not verify or generate the file. Refresh and try again.");
        } finally {
            if (!controller.signal.aborted) setBusy(null);
        }
    }

    const options = report?.options;
    const summary = report?.summary;
    const stats = report?.stats;
    return <section aria-label="Placement reports" className="space-y-5 text-sm text-slate-800">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 className="text-2xl font-bold text-slate-950">Placement reports</h2>
                <p className="mt-1 text-slate-600">{institution} · Training and Placement Office</p>
            </div>
            <button className={button} disabled={!!busy} onClick={() => load({})}>Refresh report</button>
        </header>
        <fieldset disabled={!!busy || !options} className="grid min-w-0 gap-3 rounded-xl border border-slate-200 bg-white p-4 font-semibold sm:grid-cols-3">
            <label>Graduating batch
                <select className={field} value={filters.year ?? ""} onChange={e => load({ year: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">All batches</option>
                    {options?.years.map(y => <option value={y} key={y}>{batchLabel(y)}</option>)}
                    <option value="0">Unassigned batch</option>
                </select>
            </label>
            <label>Branch
                <select className={field} value={filters.branch ?? ""} onChange={e => load({ branch: e.target.value || null })}>
                    <option value="">All branches</option>
                    {options?.branches.map(value => <option key={value}>{value}</option>)}
                </select>
            </label>
            <label>Company
                <select className={field} value={filters.company ?? ""} onChange={e => load({ company: e.target.value || null })}>
                    <option value="">All companies</option>
                    {options?.companies.map(value => <option key={value}>{value}</option>)}
                </select>
            </label>
        </fieldset>
        {error && <p role="alert" className="text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-indigo-50 p-3 text-indigo-800">{notice}</p>}
        {busy === "loading" ? <p role="status">Checking student and offer records…</p> :
            report && summary && stats && options && <>
                {options.unassigned > 0 && <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-amber-50 p-4 text-amber-950">
                    <span>{options.unassigned} {options.unassigned === 1 ? "student needs" : "students need"} a graduation batch in the directory.</span>
                    <button className="font-semibold underline" onClick={directory}>Assign batches in Student Directory</button>
                </div>}
                <section className="space-y-5 rounded-2xl bg-[#132F4C] p-5 text-white">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-lg font-bold">{report.scope}</h3>
                        <span className="text-xs text-slate-200">{report.checked}</span>
                    </div>
                    <dl className="flex flex-wrap gap-x-12 gap-y-4">
                        {Object.entries({ Students: summary.students, Placed: summary.placed, Unplaced: summary.unplaced,
                            ...(filters.company ? { "Other placements": summary.other } : { "Manual (included)": summary.manual }),
                            "Placement rate": asPercent(summary.rate) }).map(([key,value]) =>
                            <div key={key}><dt className="text-slate-200">{key}</dt><dd className="mt-1 text-2xl font-bold">{value}</dd></div>)}
                    </dl>
                    <p className="text-xs text-slate-200">{report.notes[0]}</p>
                </section>
                <div className="grid gap-4 lg:grid-cols-2">
                    {[
                        { title: "Accepted CTC · LPA", values: { Packages: summary.salaries, Highest: asLpa(summary.highest),
                            Average: asLpa(summary.average), Median: asLpa(summary.median), Lowest: asLpa(summary.lowest) } },
                        { title: "Offer summary", values: stats },
                    ].map(card => <section key={card.title} className="rounded-xl border border-slate-200 bg-white p-5">
                        <h3 className="font-bold">{card.title}</h3>
                        <dl className="mt-3 flex flex-wrap justify-between gap-3">
                            {Object.entries(card.values).map(([key,value]) => <div key={key}>
                                <dt className="capitalize text-slate-600">{key}</dt><dd className="text-xl font-semibold">{value}</dd>
                            </div>)}
                        </dl>
                    </section>)}
                </div>
                <footer className="flex flex-wrap items-center gap-3">
                    <p className="mr-auto max-w-lg text-slate-600">{summary.students
                        ? "Confidential files include names, USNs, placed and unplaced lists, company results and offer details."
                        : "No matching students. Change a filter to generate a report."}</p>
                    <button className={button} disabled={!!busy || !summary.students} onClick={() => void download("pdf")}>
                        {busy === "pdf" ? "Preparing PDF…" : "Download PDF"}
                    </button>
                    <button className="rounded-lg bg-indigo-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50"
                        disabled={!!busy || !summary.students} onClick={() => void download("xlsx")}>
                        {busy === "xlsx" ? "Preparing Excel…" : "Download Excel"}
                    </button>
                </footer>
            </>}
    </section>;
}
