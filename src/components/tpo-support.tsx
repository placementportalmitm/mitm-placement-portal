"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { batchOf, branchOf, due, exportRows, initialFilters, labels, supportView,
    type Signal, type Snapshot, type SupportRow } from "@/lib/placement-support";

const field = "min-w-0 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900";
const button = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50";
const time = (v: string) => new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const actions: Record<string, string> = { send: "Inbox reminder sent", contact: "Contact recorded", resolve: "Resolved",
    reopen: "Reopened", schedule: "Reminder scheduled", automatic: "Scheduled reminder sent", cancel: "Schedule cancelled",
    dismiss: "Dismissed by student", withdraw: "Request withdrawn" };
const reasons = { profile: "Ask the student to update their profile.", verification: "Review the marks cards in Student Directory.",
    drive: "Offer a reminder. Applying is optional.", skill: "Arrange a study session or recommend the drive’s skill plan." };
type Event = { id: number; action: string; due: string | null; recorded_by: string; occurred_at: string };

function FollowUp({ row, signal: s, today, refresh, directory }: { row: SupportRow; signal: Signal; today: string;
    refresh: (notice: string) => Promise<void>; directory: (usn: string) => void }) {
    const [date, setDate] = useState(s.due ?? "");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [history, setHistory] = useState<Event[] | null>(null);
    async function act(action: string) {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const { data, error } = await supabase.rpc("tpo_support", { p_student: row.id, p_key: s.key, p_action: action,
                p_version: s.version, p_due: ["contact", "schedule"].includes(action) && date ? date : null });
            if (error) {
                setError(error.code === "PT409" ? "This case changed. Refresh before acting." :
                    error.code === "22023" ? "Check the date. Schedule before the deadline and within 90 days." :
                    "Cannot update this case. Refresh and check your access.");
            } else if (action === "history") setHistory(data);
            else await refresh(actions[action]);
        } catch { setError("Connection lost. Refresh to check the latest status."); }
        finally { setBusy(false); }
    }
    return <div className="space-y-3 border-t border-slate-200 bg-slate-50 p-4">
        <p className="font-medium">{reasons[s.kind]} {s.deadline && "Deadline · " + time(s.deadline) + " IST"}</p>
        {s.kind === "verification" && <button className={button} onClick={() => directory(row.usn)}>Open Student Directory</button>}
        {s.reminded && <p>Reminder sent {time(s.reminded)} IST. Only one reminder per reason.</p>}
        {s.scheduled && <p>Reminder scheduled for {s.due} at 9 am IST. Resolving or cancelling stops delivery.</p>}
        <fieldset disabled={busy} className="flex flex-wrap items-end gap-2">
            {s.state === "resolved" ? <button className={button} onClick={() => act("reopen")}>Reopen</button> :
                s.state !== "dismissed" && <>
                    {!s.scheduled && <>
                        <label className="max-w-full text-xs font-semibold">Follow-up date (IST)
                            <input type="date" className={field + " mt-1 block"} min={today} value={date} onChange={e => setDate(e.target.value)} />
                        </label>
                        <button className={button} onClick={() => act("contact")}>Record contact</button>
                        {!s.reminded && <button className={button} disabled={date <= today} onClick={() => act("schedule")}>Schedule reminder</button>}
                    </>}
                    {s.scheduled && <button className={button} onClick={() => act("cancel")}>Cancel reminder</button>}
                    {!s.reminded && !s.scheduled && <button className={primary} onClick={() => act("send")}>Send reminder now</button>}
                    <button className={button} onClick={() => act("resolve")}>Resolve</button>
                </>}
            <button className={button} onClick={() => history ? setHistory(null) : act("history")}>{history ? "Hide history" : "History"}</button>
        </fieldset>
        {!s.scheduled && !s.reminded && s.state !== "resolved" && s.state !== "dismissed" &&
            <p className="text-xs text-slate-600">Recording contact sets an optional staff follow-up. Scheduling sends the message above once at 9 am IST on a future date within 90 days.</p>}
        {error && <p role="alert" className="text-rose-800">{error}</p>}
        {history && <ul className="space-y-1 text-xs">{history.length ? history.map(h =>
            <li key={h.id}>{time(h.occurred_at)} IST · {actions[h.action]} · {h.recorded_by}{h.due && " · Due " + h.due}</li>)
            : <li>No actions recorded.</li>}</ul>}
    </div>;
}

async function download(view: ReturnType<typeof supportView>) {
    const { default: write } = await import("write-excel-file/universal-single-thread");
    const cells = exportRows(view).map((row, i) => row.map(v => typeof v === "number" ? { type: Number, value: v }
        : { type: String, value: v, fontWeight: i === 0 || i === view.branches.length + 2 ? "bold" as const : undefined }));
    const blob = await write(cells, { sheet: "Placement support", columns: [32, 20, 28, 28, 30, 27, 18, 22, 18].map(width => ({ width })) }).toBlob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "Recruvia-Support-" + view.today + ".xlsx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function TpoSupport({ directory }: { directory: (usn: string) => void }) {
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [filter, setFilter] = useState(initialFilters);
    const [page, setPage] = useState(0);
    const [expanded, setExpanded] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(true);
    const request = useRef(0);
    const load = useCallback(async (message = "", exporting = false) => {
        const id = ++request.current;
        setBusy(true);
        try {
            const { data, error } = await supabase.rpc("tpo_support", { p_action: "list" });
            if (request.current !== id) return;
            if (error || !data) throw Error();
            setSnapshot(data);
            setNotice(message);
            return data as Snapshot;
        } catch {
            if (request.current === id) { setSnapshot(null); setNotice("Could not load placement support. Check your access and try again."); }
        } finally { if (request.current === id && !exporting) setBusy(false); }
    }, []);
    useEffect(() => {
        const timer = setTimeout(() => void load(), 0);
        const visible = () => { if (!document.hidden) void load(); };
        document.addEventListener("visibilitychange", visible);
        const interval = setInterval(visible, 120000);
        return () => { clearTimeout(timer); clearInterval(interval); document.removeEventListener("visibilitychange", visible); };
    }, [load]);
    const view = useMemo(() => snapshot && supportView(snapshot, filter), [snapshot, filter]);
    function change(next: Partial<typeof initialFilters>) { setFilter({ ...filter, ...next }); setPage(0); setExpanded(""); }
    async function exportSheet() {
        try {
            const current = await load("", true);
            if (current) await download(supportView(current, filter));
        } catch { setNotice("Could not prepare the workbook."); }
        finally { setBusy(false); }
    }
    const start = Math.min(page * 20, Math.floor(Math.max(0, (view?.queue.length ?? 0) - 1) / 20) * 20);
    const options = (get: (r: SupportRow) => string) => Array.from(new Set(snapshot?.rows.map(get))).sort().map(v => <option key={v}>{v}</option>);
    return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800 shadow-sm sm:p-6" aria-label="Placement support">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-xl font-bold text-slate-950">Placement readiness</h2>
                <p className="mt-1 text-slate-600">Follow up on current needs. These indicators never affect selection or eligibility.</p></div>
            <div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => load()}>Refresh support</button>
                <button className={primary} disabled={busy || !view?.summary.total} onClick={exportSheet}>Export Excel</button></div>
        </div>
        <p role="status" className="text-xs font-medium text-indigo-800">{busy ? "Refreshing…" : notice || (snapshot && "Checked " + time(snapshot.checked) + " IST")}</p>
        {snapshot && view && <>
            <div className="grid gap-3 sm:grid-cols-2">
                <label>Graduating batch<select className={field} value={filter.batch} onChange={e => change({ batch: e.target.value })}>
                    <option value="">All batches</option>{options(batchOf)}</select></label>
                <label>Branch<select className={field} value={filter.branch} onChange={e => change({ branch: e.target.value })}>
                    <option value="">All branches</option>{options(branchOf)}</select></label>
            </div>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[["Students", view.summary.total], ["Complete and verified", view.summary.ready],
                    ["Need support", view.summary.attention], ["Follow-ups due", view.summary.due]].map(([label, count]) =>
                    <div key={label} className="rounded-xl bg-slate-50 p-4 first:bg-indigo-950 first:text-white">
                        <dt className="text-xs font-medium">{label}</dt><dd className="mt-1 text-2xl font-bold tabular-nums">{count}</dd>
                    </div>)}
            </dl>
            <details className="rounded-xl border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold">Branch readiness · {view.summary.participating} of {view.summary.eligible} eligible students applied to an open drive</summary>
                <div className="mt-3 grid gap-3 md:grid-cols-2">{view.branches.map(b => <div key={b.branch}>
                    <div className="flex justify-between gap-2"><strong>{b.branch}</strong><span>{b.ready}/{b.total} complete and verified</span></div>
                    <progress className="w-full accent-teal-600" value={b.ready} max={b.total} />
                    <p className="text-xs">{b.participating} of {b.eligible} eligible students applied · {b.attention} need support</p>
                </div>)}</div>
            </details>
            <div className="flex items-center justify-between gap-2"><h3 className="text-lg font-bold">Follow-up queue · {view.queue.length}</h3>
                <button className="font-semibold text-indigo-700" onClick={() => change(initialFilters)}>Reset filters</button></div>
            <div className="grid gap-3 sm:grid-cols-3">
                <label>Student<input className={field} placeholder="Name or USN" value={filter.query} onChange={e => change({ query: e.target.value })} /></label>
                <label>Reason<select className={field} value={filter.kind} onChange={e => change({ kind: e.target.value })}>
                    <option value="">All reasons</option>{Object.entries(labels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
                <label>Status<select className={field} value={filter.state} onChange={e => change({ state: e.target.value })}>
                    <option value="active">Open and contacted</option><option value="due">Due today or earlier</option>
                    {["open","contacted","resolved","dismissed"].map(v => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}</select></label>
            </div>
            <p className="text-xs text-slate-600">One row per current reason. A student can have several rows. Cleared reasons leave the queue. Excel includes the cohort totals and all filtered rows.</p>
            {!view.queue.length && <p className="rounded-xl bg-slate-50 p-6 text-center">No current reasons match these filters.</p>}
            {view.queue.slice(start, start + 20).map(({ row: r, signal: s }) => {
                const key = r.id + s.key;
                return <article key={key} className="overflow-hidden rounded-xl border border-slate-200 [overflow-wrap:anywhere]">
                    <div className="grid items-center gap-3 p-4 md:grid-cols-[1fr_1.5fr_auto]">
                        <div><h4 className="font-bold">{r.name || "Student"} · {r.usn}</h4><p className="text-xs text-slate-600">{branchOf(r)} · {batchOf(r)}</p>
                            <p className="mt-1 text-xs">{r.applications} applications · {r.participating}/{r.eligible} eligible open drives</p></div>
                        <div><p className="mb-1 font-semibold text-indigo-800">{labels[s.kind]} · {s.state}
                            {s.due && <span className={due(s, view.today) ? "text-rose-700" : ""}> · {s.scheduled ? "Scheduled" : "Due"} {s.due}</span>}</p>
                            <p>{s.message}</p></div>
                        <button className={button} aria-expanded={expanded === key} onClick={() => setExpanded(expanded === key ? "" : key)}>{expanded === key ? "Close" : "Review"}</button>
                    </div>
                    {expanded === key && <FollowUp key={s.version} signal={s} row={r} today={view.today} directory={directory}
                        refresh={async message => { setExpanded(""); await load(message); }} />}
                </article>;
            })}
            {view.queue.length > 20 && <div className="flex items-center justify-between">
                <button className={button} disabled={!start} onClick={() => setPage(start/20-1)}>Previous</button>
                <span>{start+1}–{Math.min(start+20,view.queue.length)} of {view.queue.length}</span>
                <button className={button} disabled={start+20>=view.queue.length} onClick={() => setPage(start/20+1)}>Next</button>
            </div>}
        </>}
    </section>;
}
