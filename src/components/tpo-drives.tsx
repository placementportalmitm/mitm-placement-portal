import { useEffect, useRef, useState } from "react";
import { ManageDrive } from "./manage-drive";
import { DriveMonitor } from "./drive-monitor";
import { supabase } from "@/lib/supabase";
import { formatStageTime } from "@/lib/application-history";
import { actionLabels, actionsFor, driveState, managementFields, type ManagedDrive } from "@/lib/drive-management";
import { useDriveClock } from "@/lib/use-drive-clock";
import {
    assignmentOptions, changeFields, historyLabels, newDrive,
    type Assignee, type HistoryEntry, type TpoDrive, type TpoDriveAction,
} from "@/lib/tpo-drives";

export async function readTpoDrives() {
    const jobs: TpoDrive[] = [];
    const limit = 250;
    for (;;) {
        const { data, count, error } = await supabase.from("jobs")
            .select(managementFields + ",recruiter_id,recruiters(company_name,full_name)", { count: "exact" })
            .order("created_at", { ascending: false }).order("id").range(jobs.length, jobs.length + limit - 1);
        if (error || !data || count == null) throw Error("Campus drives unavailable.");
        jobs.push(...data as unknown as TpoDrive[]);
        if (jobs.length === count && new Set(jobs.map(job => job.id)).size === count) return jobs;
        if (!data.length || jobs.length >= count) throw Error("Drive list changed while loading.");
    }
}

function valueFor(key: string, value: unknown) {
    if (value == null) return "—";
    if (key === "deadline") return formatStageTime(String(value));
    if (key === "is_active") return value ? "Yes" : "No";
    if (key === "recruiter" && typeof value === "object" && "company" in value && "name" in value) {
        return [value.company, value.name].join(" · ");
    }
    return Array.isArray(value) ? value.join(", ") : String(value);
}

function History({ job, close }: { job: TpoDrive; close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        const controller = new AbortController();
        async function load() {
            try {
                const { data, error } = await supabase.rpc("tpo_drive_history", { p_job_id: job.id }).abortSignal(controller.signal);
                if (error || !Array.isArray(data)) throw Error("Could not load changes.");
                if (!controller.signal.aborted) setEntries(data);
            } catch {
                if (!controller.signal.aborted) setFailed(true);
            }
        }
        void load();
        return () => { controller.abort(); node.close(); };
    }, [job.id]);

    return <dialog aria-label="Change history" ref={dialog} onCancel={close}
        className="m-auto max-h-[90dvh] w-[min(94vw,46rem)] rounded-2xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-5 py-4">
            <div>
                <p className="font-semibold text-indigo-700">{job.recruiters?.company_name} · {job.title}</p>
                <h2 className="text-xl font-bold">Change history</h2>
            </div>
            <button type="button" onClick={close} className="rounded-lg border border-slate-200 px-3 py-2 font-semibold">Close</button>
        </header>
        <div className="space-y-3 p-5">
            {failed ? <p role="alert">Could not load history. Check your TPO access and try again.</p>
                : !entries ? <p role="status">Loading changes…</p>
                : <>
                    {(!entries.length || entries[entries.length - 1].revision > 1) && <p className="text-slate-600">
                        This drive predates change tracking. Only changes made since tracking began are available.
                    </p>}
                    {entries.map((entry, index) => (
                        <details key={entry.revision} open={index === 0} className="rounded-xl border border-slate-200">
                            <summary className="cursor-pointer rounded-xl bg-slate-50 p-4">
                                <strong>{historyLabels[entry.action]}</strong>
                                <span className="ml-2 text-xs text-slate-500">Revision {entry.revision}</span>
                                <span className="mt-1 block break-words text-xs leading-5 text-slate-600">
                                    {formatStageTime(entry.recorded_at)} · {entry.actor_role.toUpperCase()} · {entry.actor_name}
                                </span>
                            </summary>
                            <dl className="divide-y divide-slate-100 px-4">
                                {Object.entries(entry.changes).map(([field, pair]) => (
                                    <div key={field} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr]">
                                        <dt className="font-semibold">{changeFields[field] ?? field}</dt>
                                        <dd className="space-y-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                            {entry.action !== "create" && <p className="text-slate-500">Before · {valueFor(field, pair.before)}</p>}
                                            <p>{entry.action !== "create" && "After · "}{valueFor(field, pair.after)}</p>
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </details>
                    ))}
                </>}
        </div>
    </dialog>;
}

const secondary = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
type Props = {
    jobs: TpoDrive[];
    failed: boolean;
    update: (jobs: TpoDrive[] | null) => void;
    showRoster: (id: string) => void;
    branches: string[];
};

export function TpoDrives({ jobs, failed, update, showRoster, branches }: Props) {
    const [now] = useDriveClock(jobs);
    const [draft, setDraft] = useState<{
        job: ManagedDrive; action: TpoDriveAction; owners: Assignee[]; current?: string;
    } | null>(null);
    const [history, setHistory] = useState<TpoDrive | null>(null);
    const [monitor, setMonitor] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [search, setSearch] = useState("");
    const active = useRef(false);
    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    async function refresh(receipt = "") {
        setDraft(null);
        setBusy(true);
        setError("");
        setMessage(receipt);
        if (receipt) setSearch("");
        try {
            const rows = await readTpoDrives();
            if (active.current) update(rows);
        } catch {
            if (active.current) update(null);
        } finally {
            if (active.current) setBusy(false);
        }
    }

    async function start(action: TpoDriveAction, job?: TpoDrive) {
        if (busy) return;
        setBusy(true);
        setMessage("");
        setError("");
        try {
            let owners: Assignee[] = [];
            if (action === "create" || action === "assign") {
                const { data, error } = await supabase.rpc("tpo_drive_recruiters");
                if (error || !Array.isArray(data)) throw Error("Recruiter list unavailable");
                owners = assignmentOptions(data, job);
            }
            if (active.current) setDraft({
                action, job: job ?? newDrive(), owners,
                current: job?.recruiters ? [job.recruiters.company_name, job.recruiters.full_name].join(" · ") : undefined,
            });
        } catch {
            setError("Could not load approved recruiters. Refresh drives and check your TPO access.");
        } finally {
            setBusy(false);
        }
    }

    if (monitor) return <DriveMonitor key={monitor} jobId={monitor} officer onBack={() => { setMonitor(null); void refresh(); }} />;

    const query = search.trim().toLowerCase();
    const visible = jobs.filter(j => [j.title, j.recruiters?.company_name, j.recruiters?.full_name]
        .some(field => field?.toLowerCase().includes(query)));

    return <section aria-label="Campus drive management" className="space-y-4 text-sm text-slate-800">
        <header className="flex flex-wrap items-center gap-3">
            <div className="mr-auto">
                <h2 className="text-2xl font-bold text-slate-950">Campus drives</h2>
                <p className="mt-1 text-slate-600">Publish for a company and manage its application window.</p>
            </div>
            <button className={secondary} disabled={busy} onClick={() => void refresh()}>Refresh drives</button>
            <button className="rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                disabled={busy} onClick={() => void start("create")}>Create campus drive</button>
        </header>
        {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 font-medium text-emerald-900">{message}</p>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
        {failed ? <p role="alert">Could not load campus drives. Refresh drives to try again.</p> : <>
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search campus drives"
                placeholder="Search company, job title or recruiter" className="w-full rounded-lg border border-slate-200 bg-white px-4 py-2.5 sm:max-w-sm" />
            {!visible.length && <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-600">
                {jobs.length ? "No matching drives." : "No campus drives have been posted."}
            </p>}
            <div className="grid gap-5 lg:grid-cols-2">
                {visible.map(job => {
                    const state = driveState(job, now);
                    return <article key={job.id} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm [overflow-wrap:anywhere]">
                        <header className="flex items-start justify-between gap-2">
                            <div>
                                <p className="font-semibold text-indigo-700">{job.recruiters?.company_name || "Company unavailable"}</p>
                                <h3 className="mt-1 text-xl font-bold text-slate-950">{job.title}</h3>
                                <p className="mt-1 text-slate-600">Recruiter · {job.recruiters?.full_name || "Unavailable"}</p>
                            </div>
                            <span className={"rounded-full px-3 py-1 text-xs font-bold " + (state === "Open" ? "bg-emerald-50 text-emerald-800" :
                                state === "Cancelled" ? "bg-rose-50 text-rose-800" : "bg-slate-100 text-slate-600")}>{state}</span>
                        </header>
                        <div className="space-y-1 rounded-xl bg-slate-50 p-3">
                            <p className="font-semibold">{job.ctc_lpa} LPA · {job.tier} · {job.location || "Location unspecified"}</p>
                            <p>Deadline · {formatStageTime(job.deadline)}</p>
                            <p>Minimum CGPA {job.min_cgpa} · Maximum backlogs {job.max_backlogs_allowed}</p>
                            <p className="text-xs leading-5 text-slate-600">{job.allowed_departments?.join(", ") || "No branches selected"}</p>
                        </div>
                        {job.cancellation_reason && <p className="text-rose-800">{job.cancellation_reason}</p>}
                        <div className="mt-auto flex flex-wrap gap-2">
                            {actionsFor(state).map(action => <button key={action} disabled={busy} onClick={() => void start(action, job)}
                                className={secondary + (action === "cancel" ? " text-rose-700" : "")}>{actionLabels[action]}</button>)}
                            {state !== "Cancelled" && <button disabled={busy} className={secondary} onClick={() => void start("assign", job)}>Reassign recruiter</button>}
                        </div>
                        <footer className="flex flex-wrap justify-between gap-3 border-t border-slate-100 pt-3 font-semibold text-indigo-700">
                            <button className="hover:underline" onClick={() => setMonitor(job.id)}>Live monitor</button>
                            <button onClick={() => showRoster(job.id)} className="hover:underline">View eligible students</button>
                            <button onClick={() => setHistory(job)} className="hover:underline">Change history</button>
                        </footer>
                    </article>;
                })}
            </div>
        </>}
        {draft && <ManageDrive job={draft.job} action={draft.action} onClose={() => setDraft(null)} onSaved={notice => void refresh(notice)}
            tpo={{ owners: draft.owners, current: draft.current, branches }} />}
        {history && <History job={history} close={() => setHistory(null)} />}
    </section>;
}
