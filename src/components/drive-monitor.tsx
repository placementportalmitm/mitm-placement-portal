"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useDriveUpdates } from "@/lib/use-drive-updates";
import { stageNames, formatStageTime, formatInterviewTime } from "@/lib/application-history";
import { funnelStages } from "@/lib/recruitment-funnel";
import { batchLabel, institution } from "@/lib/placement-report";
import { marks, markOf, monitorSnapshot, percent,
    type Monitor, type Mark, type Round, type MonitoredStudent } from "@/lib/drive-monitor";

const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const box = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const input = "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 font-normal text-slate-900";
const labels = { stages: funnelStages, names: stageNames, time: formatStageTime, batch: batchLabel, institution };
const pageSize = 25;

async function readMonitor(jobId: string, signal: AbortSignal) {
    const { data, error } = await supabase.rpc("live_drive_monitor", { p_job_id: jobId }).abortSignal(signal);
    if (error || !data) throw Error("Drive unavailable.");
    return monitorSnapshot(data, jobId, labels);
}

type Props = { jobId: string; onBack: () => void; officer?: boolean };

export function DriveMonitor({ jobId, onBack, officer = false }: Props) {
    const [data, setData] = useState<Monitor | null>(null);
    const [error, setError] = useState(false);
    const [message, setMessage] = useState("");
    const [saving, setSaving] = useState("");
    const [exporting, setExporting] = useState("");
    const [search, setSearch] = useState("");
    const [branch, setBranch] = useState("");
    const [stage, setStage] = useState("");
    const [round, setRound] = useState<Round>("checkin");
    const [mark, setMark] = useState("");
    const [page, setPage] = useState(1);
    const register = useRef<HTMLElement>(null);
    const request = useRef<AbortController | null>(null);
    const exporter = useRef<AbortController | null>(null);
    const active = useRef(false);

    const refresh = useCallback(async () => {
        if (!active.current) return;
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        try {
            const report = await readMonitor(jobId,controller.signal);
            if (controller.signal.aborted) return;
            setData(report);
            setError(false);
        } catch {
            if (!controller.signal.aborted) {
                setData(null);
                setError(true);
                exporter.current?.abort();
            }
        }
    }, [jobId]);

    const live = useDriveUpdates(jobId,refresh);
    useEffect(() => {
        active.current = true;
        queueMicrotask(() => void refresh());
        // Access, student eligibility and time-based deadlines can also change
        // without an application update.
        const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
        return () => {
            active.current = false;
            request.current?.abort();
            exporter.current?.abort();
            window.clearInterval(timer);
        };
    }, [refresh]);

    async function record(student: MonitoredStudent, next: Mark) {
        if (!data || saving || data.cancelled || next === markOf(student,round)) return;
        setSaving(student.id);
        setMessage("");
        try {
            const { error } = await supabase.rpc("mark_drive_attendance", {
                p_job_id: jobId, p_application_id: student.id, p_round: round, p_mark: next,
                p_revision: student.attendance[round]?.revision ?? 0,
            });
            if (active.current) setMessage(error ? error.message : student.name + " · " + marks[next] + " recorded.");
        } catch {
            setMessage("Could not confirm the mark. Check the latest attendance.");
        } finally {
            await refresh();
            if (active.current) setSaving("");
        }
    }

    async function download(kind: "pdf" | "xlsx") {
        if (!data || exporting || saving) return;
        const controller = new AbortController();
        exporter.current = controller;
        setExporting(kind);
        setMessage("");
        try {
            const fresh = await readMonitor(jobId,controller.signal);
            if (controller.signal.aborted || fresh.eligible === null) throw Error();
            const blob = kind === "pdf" ? await (await import("@/lib/placement-report-pdf")).placementPdf(fresh)
                : await (await import("@/lib/placement-report-excel")).placementExcel(fresh);
            if (controller.signal.aborted) return;
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = fresh.filename + "." + kind;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url),60000);
            setMessage("Full drive report downloaded · " + fresh.checked);
        } catch {
            if (active.current) setMessage("Could not generate this report. Refresh and check your TPO access.");
        } finally {
            if (active.current) {
                setExporting("");
                void refresh();
            }
        }
    }

    const query = search.trim().toLowerCase();
    const filtered = data?.students.filter(p =>
        (!query || [p.name,p.usn,p.batch].some(v=>v?.toLowerCase().includes(query))) &&
        (!branch || p.branch.toLowerCase() === branch.toLowerCase()) &&
        (!mark || markOf(p,round) === mark) &&
        (!stage || (stage.startsWith("reached:") ? p.history.includes(stage.slice(8)) : p.stage === stage))
    ) ?? [];
    const pages = Math.max(1,Math.ceil(filtered.length / pageSize));
    const current = Math.min(page,pages);
    const rows = filtered.slice((current-1)*pageSize,current*pageSize);
    function showStage(value: string) {
        setPage(1); setStage(value); setSearch(""); setBranch(""); setMark("");
        register.current?.scrollIntoView({ block:"start" });
    }
    const selected = data?.attendance.find(item=>item.key === round);
    return <section aria-label="Live drive monitor" className="min-w-0 space-y-4 text-sm text-slate-800">
        <header className="flex flex-wrap items-center gap-3">
            <button className={button + " mr-auto"} onClick={onBack}>← All drives</button>
            <span className={live && !error ? "font-semibold text-emerald-700" : "text-slate-600"}>
                {error ? "Updates paused" : live ? "● Live updates" : "Checking every 30 seconds"}
            </span>
            <button className={button} onClick={() => void refresh()}>Refresh monitor</button>
            {officer && <>
                <button className={button} disabled={!data || !!saving || !!exporting} onClick={() => void download("pdf")}>
                    {exporting === "pdf" ? "Preparing…" : "Download PDF"}
                </button>
                <button className="rounded-lg bg-indigo-700 px-3 py-2 font-semibold text-white disabled:opacity-50"
                    disabled={!data || !!saving || !!exporting} onClick={() => void download("xlsx")}>
                    {exporting === "xlsx" ? "Preparing…" : "Download Excel"}
                </button>
            </>}
        </header>
        {error ? <p role="alert" className="text-rose-800">Could not load the drive. Check your access and refresh.</p> :
            !data ? <p>Loading recruitment progress…</p> : <>
            <section className="space-y-4 rounded-2xl bg-[#132f4c] p-5 text-white">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                        <p className="text-sm font-semibold text-teal-200">{data.company}</p>
                        <h2 className="text-2xl font-bold">{data.title}</h2>
                    </div>
                    <div className="text-sm"><p className="font-bold">{data.state}</p><p className="text-slate-200">{data.checked}</p></div>
                </div>
                <dl className="flex flex-wrap justify-between gap-4 border-t border-slate-600 pt-4">
                    {Object.entries({
                        ...(data.eligible !== null ? { "Eligible now": data.eligible, "Eligible and applied": data.eligible_applied } : {}),
                        Applied: data.total, Shortlisted: data.headline.shortlisted, "Offers issued":data.headline.offered,
                        Accepted: data.headline.accepted, "Checked in":data.attendance[0].present,
                    }).map(([key,value]) => <div key={key}><dt className="text-slate-200">{key}</dt><dd className="text-2xl font-bold">{value}</dd></div>)}
                </dl>
                {officer && <p className="text-xs text-slate-200">Application rate among currently eligible students · {percent(data.applicationRate)}. Reports include every applicant on this drive, regardless of table filters.</p>}
            </section>
            <div className={box}>
                <h3 className="text-lg font-bold">Round progression</h3>
                <p className="mb-3 text-slate-600">Select a reached or current count to view students. Skipped rounds stay uncounted.</p>
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[570px] text-right">
                        <thead className="bg-slate-50 text-xs text-slate-600"><tr>
                            <th className="p-3 text-left">Stage</th><th>Reached</th><th>Current</th><th>Advanced from prior</th><th className="pr-3">Conversion</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">{data.rounds.map(r =>
                            <tr key={r.key}>
                                <th className="p-2 text-left font-semibold">{r.name}</th>
                                <td><button className="px-2 py-1 font-semibold text-indigo-700 underline" aria-label={"Reached " + r.name + " " + r.reached}
                                    onClick={()=>showStage("reached:"+r.key)}>{r.reached}</button></td>
                                <td><button className="px-2 py-1 font-semibold text-indigo-700 underline" aria-label={"Current " + r.name + " " + r.current}
                                    onClick={()=>showStage(r.key)}>{r.current}</button></td>
                                <td>{r.base === null ? "—" : r.converted + " of " + r.base}</td>
                                <td className="pr-3"><span className="inline-flex items-center gap-2">
                                    <progress aria-label={r.name + " conversion"} className="h-2 w-14 accent-teal-600" value={r.conversion ?? 0} max={1} />
                                    {percent(r.conversion)}</span></td>
                            </tr>)}</tbody>
                    </table>
                </div>
                <p className="mt-2 text-xs text-slate-600">{data.notes[1]}</p>
                <div className="mt-4 flex flex-wrap gap-2">{data.statuses.filter(s => !data.rounds.some(r=>r.key===s.key)).map(s =>
                    <button key={s.key} className={button} onClick={()=>showStage(s.key)}>{s.name} · {s.total}</button>)}</div>
            </div>
            <section ref={register} aria-label="Attendance register" className={box+" scroll-mt-4 space-y-4"}>
                <h3 className="text-lg font-bold">Attendance register</h3>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {data.attendance.map(row => <button key={row.key} aria-pressed={row.key===round} disabled={!!saving}
                        onClick={()=>{setRound(row.key);setMark("");setPage(1);setMessage("");}}
                        className="rounded-xl border border-slate-200 p-3 text-left aria-pressed:border-teal-700 aria-pressed:bg-teal-50">
                        <span className="flex justify-between gap-1 font-semibold"><span>{row.name}</span><span>{percent(row.rate)}</span></span>
                        <span className="mt-1 block text-xs">{row.present} present · {row.absent} absent · {row.unmarked} unmarked</span>
                    </button>)}
                </div>
                <p className="text-xs text-slate-600">{data.notes[2]} {data.cancelled && "This cancelled drive is read-only."}</p>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="font-semibold">Search students<input type="search" className={input} placeholder="Name, USN or batch"
                        value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} /></label>
                    <label className="font-semibold">Stage<select className={input} value={stage} onChange={e=>{setStage(e.target.value);setPage(1);}}>
                        <option value="">All stages</option>
                        <optgroup label="Reached">{data.rounds.map(row=><option key={row.key} value={"reached:"+row.key}>Reached · {row.name}</option>)}</optgroup>
                        <optgroup label="Current">{data.statuses.map(row=><option key={row.key} value={row.key}>Current · {row.name}</option>)}</optgroup>
                    </select></label>
                    <label className="font-semibold">Branch<select className={input} value={branch} onChange={e=>{setBranch(e.target.value);setPage(1);}}>
                        <option value="">All branches</option>{data.branches.map(b=><option key={b.name}>{b.name}</option>)}
                    </select></label>
                    <label className="font-semibold">Attendance<select className={input} value={mark} onChange={e=>{setMark(e.target.value);setPage(1);}}>
                        <option value="">All marks</option>{Object.entries(marks).map(([key,name])=><option key={key} value={key}>{name}</option>)}
                    </select></label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">{selected?.name} · {filtered.length} of {data.total} applicants</p>
                    <button className={button} onClick={()=>showStage("")}>Clear filters</button>
                </div>
                {message && <p role="status" className="rounded-lg bg-indigo-50 p-3 font-medium text-indigo-900">{message}</p>}
                {!rows.length && <p className="py-6 text-center text-slate-600">{data.total ? "No students match these filters." : "Waiting for the first application."}</p>}
                <div className="divide-y divide-slate-200">
                    {rows.map(person=><article key={person.id} className="grid min-w-0 gap-3 py-4 [overflow-wrap:anywhere] md:grid-cols-[1fr_1fr_1.4fr_10rem]">
                        <div><h4 className="font-bold">{person.name}</h4><p>{person.usn}</p><p className="text-xs text-slate-600">{person.batch} · {person.branch}</p></div>
                        <div><p className="text-xs text-slate-500">Current stage</p><p className="font-semibold">{stageNames[person.stage]}</p></div>
                        <div>{person.interview_at ? <>
                            <p className="font-semibold">{person.interview_round} · {person.interview_location}</p>
                            <p className="text-xs text-slate-600">{formatInterviewTime(person.interview_at,person.interview_end_at)}</p>
                        </> : <p className="text-xs text-slate-500">No interview scheduled</p>}</div>
                        <div>
                            <select className={input} disabled={!!saving || data.cancelled} aria-label={selected?.name+" for "+person.name+" "+person.usn}
                                value={markOf(person,round)} onChange={e=>void record(person,e.target.value as Mark)}>
                                {Object.entries(marks).map(([key,name])=><option key={key} value={key}>{name}</option>)}
                            </select>
                            <p className="mt-1 text-xs text-slate-500">{saving === person.id ? "Saving…" :
                                person.attendance[round] ? formatStageTime(person.attendance[round].recorded_at) : ""}</p>
                        </div>
                    </article>)}
                </div>
                {pages>1 && <nav className="flex items-center justify-center gap-3">
                    <button className={button} disabled={current===1} onClick={()=>setPage(current-1)}>Previous</button>
                    {current} of {pages}
                    <button className={button} disabled={current===pages} onClick={()=>setPage(current+1)}>Next</button>
                </nav>}
            </section>
            <section className={box}>
                <h3 className="mb-3 text-lg font-bold">Branch summary</h3>
                <div className="divide-y divide-slate-100">{data.branches.map(b=><p key={b.name} className="flex flex-wrap justify-between gap-2 py-2">
                    <strong>{b.name}</strong>
                    <span>{b.total} applied · {b.present} checked in · {b.absent} absent · {b.total-b.present-b.absent} unmarked · {b.accepted} accepted</span>
                </p>)}</div>
            </section>
        </>}
    </section>;
}
