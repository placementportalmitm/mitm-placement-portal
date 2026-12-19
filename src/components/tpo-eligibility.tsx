import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime, stageNames } from "@/lib/application-history";
import { checkRoster, filterRoster, sameRoster, scopes, type Roster, type Scope } from "@/lib/tpo-eligibility";

const pageSize = 50;
const action = "rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50";

async function fetchRoster(jobId: string, signal: AbortSignal) {
    const { error, data } = await supabase.rpc("tpo_eligibility_roster", { p_job_id: jobId }).abortSignal(signal);
    if (error) throw Error(error.code === "42501" ? "Only active, approved TPOs can view this list." :
        "Could not load eligibility. Refresh to check your access and the drive.");
    return checkRoster(data, jobId);
}

export function TpoEligibility({ jobId, onBack }: { jobId: string; onBack: () => void }) {
    const [roster, setRoster] = useState<Roster | null>(null);
    const [scope, setScope] = useState<Scope>("eligible");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(0);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState<"load" | "export" | null>("load");
    const request = useRef<AbortController | null>(null);

    const refresh = useCallback(async () => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy("load");
        setError("");
        setNotice("");
        try {
            const next = await fetchRoster(jobId, controller.signal);
            if (!controller.signal.aborted) setRoster(next);
        } catch (e) {
            if (!controller.signal.aborted) {
                setRoster(null);
                setError(e instanceof Error ? e.message : "Could not check eligibility.");
            }
        } finally {
            if (request.current === controller) {
                request.current = null;
                setBusy(null);
            }
        }
    }, [jobId]);

    useEffect(() => {
        const show = () => { if (!document.hidden) void refresh(); };
        const start = window.setTimeout(show, 0);
        const timer = window.setInterval(show, 60000);
        document.addEventListener("visibilitychange", show);
        return () => {
            window.clearTimeout(start);
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", show);
            request.current?.abort();
            request.current = null;
        };
    }, [refresh]);

    useEffect(() => {
        if (roster?.drive.state !== "Open") return;
        const remaining = Date.parse(roster.drive.deadline) - Date.parse(roster.checked_at);
        if (remaining > 60000) return;
        const timer = window.setTimeout(refresh, Math.max(0, remaining) + 100);
        return () => window.clearTimeout(timer);
    }, [roster, refresh]);

    const rows = roster ? filterRoster(roster.students, scope, search) : [];
    const start = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1)) * pageSize;
    const visible = rows.slice(start, start + pageSize);

    async function download() {
        if (!roster || !rows.length || request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy("export");
        setNotice("");
        setError("");
        let authorized = false;
        try {
            const fresh = await fetchRoster(jobId, controller.signal);
            controller.signal.throwIfAborted();
            authorized = true;
            setRoster(fresh);
            if (!sameRoster(roster, fresh)) {
                setNotice("Eligibility or applications changed. Review the refreshed list and export again.");
                setPage(0);
                return;
            }
            const { eligibilityWorkbook } = await import("@/lib/eligibility-workbook");
            const label = scopes[scope] + (search.trim() ? " (filtered)" : "");
            const { blob, filename } = await eligibilityWorkbook(fresh, filterRoster(fresh.students, scope, search), label, stageNames);
            controller.signal.throwIfAborted();
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
            setNotice("Excel download started for " + rows.length + (rows.length === 1 ? " student." : " students."));
        } catch (e) {
            if (!controller.signal.aborted) {
                if (!authorized) setRoster(null);
                setError(!authorized && e instanceof Error ? e.message : "Unable to export this list. Try again.");
            }
        } finally {
            if (request.current === controller) {
                request.current = null;
                setBusy(null);
            }
        }
    }

    return (
        <section aria-label="Drive eligibility" className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <button type="button" className="font-semibold text-indigo-700 hover:underline" onClick={onBack}>← All campus drives</button>
                <div className="flex flex-wrap items-center gap-3">
                    {roster && <span className="text-xs text-slate-600">Checked {formatStageTime(roster.checked_at)}</span>}
                    <button type="button" className={action} onClick={refresh} disabled={!!busy}>
                        {busy === "load" ? "Checking…" : "Refresh list"}
                    </button>
                </div>
            </div>
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
            {roster && <>
                <header>
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="text-xl font-bold text-slate-950">{roster.drive.title}</h2>
                        <span className={"rounded-full px-3 py-1 text-xs font-semibold " + (roster.drive.state === "Open"
                            ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")}>{roster.drive.state}</span>
                    </div>
                    <p className="mt-1 text-slate-600">{roster.drive.company} · Deadline {formatStageTime(roster.drive.deadline)}</p>
                    <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 leading-6">
                        <strong>Minimum CGPA</strong> {roster.drive.min_cgpa ?? "—"} · <strong>Maximum backlogs</strong> {roster.drive.max_backlogs_allowed ?? "—"}
                        {" · "}<strong>Branches</strong> {roster.drive.allowed_departments.join(", ") || "None selected"}
                    </p>
                </header>
                {roster.drive.state !== "Open" && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
                    This drive is not accepting applications. Eligibility reflects current student records, even after the deadline.
                </p>}
                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Filter by eligibility or applications">
                        {(Object.keys(scopes) as Scope[]).map(key =>
                            <button key={key} type="button" aria-pressed={scope === key} disabled={busy === "export"}
                                onClick={() => { setScope(key); setPage(0); setNotice(""); }}
                                className={"flex flex-col justify-between rounded-xl border p-3 text-left font-semibold last:col-span-2 sm:last:col-span-1 " +
                                    (key === scope ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 text-slate-700 hover:bg-indigo-50")}>
                                <span>{scopes[key]}</span>
                                <span className="mt-1 text-2xl font-bold tabular-nums">{roster.counts[key]}</span>
                            </button>
                        )}
                    </div>
                    <p className="text-slate-600">
                        {roster.counts.eligible_applied} of {roster.counts.eligible} currently eligible students have applied.
                        {" "}Applied includes everyone who submitted, even if their eligibility changed.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <input type="search" aria-label="Search roster" placeholder="Search name, USN or branch" value={search}
                        onChange={e => { setSearch(e.target.value); setPage(0); setNotice(""); }} disabled={busy === "export"}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 sm:w-72" />
                    <span role="status" className="mr-auto text-slate-600">{scopes[scope]} · {rows.length} {rows.length === 1 ? "student" : "students"}</span>
                    <button type="button" onClick={download} disabled={!rows.length || !!busy}
                        className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                        {busy === "export" ? "Preparing Excel…" : "Export Excel (" + rows.length + ")"}
                    </button>
                </div>
                {notice && <p role="status" className="rounded-lg bg-indigo-50 p-3 text-indigo-950">{notice}</p>}
                {visible.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-600">
                        {search.trim() ? "No matches in this group. Clear the search or choose another group." : "No students in this group."}
                    </p>
                ) : (
                    <table aria-label="Student eligibility" className="block w-full text-left lg:table">
                        <thead className="hidden bg-slate-100 text-xs uppercase tracking-wide text-slate-600 lg:table-header-group">
                            <tr>{["Student", "Branch", "CGPA", "Backlogs", "Eligibility and reasons", "Application"].map(label =>
                                <th className="px-3 py-3" scope="col" key={label}>{label}</th>)}</tr>
                        </thead>
                        <tbody className="block space-y-3 lg:table-row-group lg:divide-y lg:divide-slate-100">
                            {visible.map((student, i) => (
                                <tr key={student.usn ?? start + i}
                                    className="block space-y-2 rounded-xl border border-slate-200 p-3 align-top [overflow-wrap:anywhere] lg:table-row lg:space-y-0 lg:border-0 lg:*:px-3 lg:*:py-4">
                                    <td className="block font-semibold lg:table-cell">
                                        {student.full_name || "Unnamed student"}
                                        <span className="mt-1 block font-mono text-xs font-normal text-slate-600">{student.usn || "USN missing"}</span>
                                    </td>
                                    <td className="block text-slate-600 lg:table-cell lg:max-w-52">{student.branch || "Branch missing"}</td>
                                    <td className="inline-block pr-4 tabular-nums lg:table-cell"><span className="lg:hidden">CGPA </span>{student.cgpa ?? "—"}</td>
                                    <td className="inline-block tabular-nums lg:table-cell"><span className="lg:hidden">Backlogs </span>{student.active_backlogs ?? "—"}</td>
                                    <td className="block lg:table-cell">
                                        {student.reasons.length ? <>
                                            <span className="font-bold text-amber-800">Ineligible</span>
                                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-700">
                                                {student.reasons.map(reason => <li key={reason}>{reason}</li>)}
                                            </ul>
                                        </> : <span className="font-bold text-emerald-700">Eligible</span>}
                                    </td>
                                    <td className="block lg:table-cell">
                                        {student.application_status ? (
                                            <span className="font-semibold text-indigo-800">
                                                Applied{student.application_status !== "applied" && " · " + (stageNames[student.application_status] ?? student.application_status)}
                                            </span>
                                        ) : <span className="text-slate-500">Not applied</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <p className="mr-auto">Confidential · Excel includes every matching row across pages. Counts cover the whole drive.</p>
                    {rows.length > pageSize && <>
                        <button className={action} type="button" disabled={!start} onClick={() => setPage(start / pageSize - 1)}>Previous</button>
                        <span>{start + 1}–{start + visible.length} of {rows.length}</span>
                        <button className={action} type="button" disabled={start + visible.length >= rows.length} onClick={() => setPage(start / pageSize + 1)}>Next</button>
                    </>}
                </div>
            </>}
        </section>
    );
}
