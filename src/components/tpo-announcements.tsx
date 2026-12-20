import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime, fromCampusInput } from "@/lib/application-history";
import { driveState } from "@/lib/drive-management";
import { useDriveClock } from "@/lib/use-drive-clock";
import type { TpoDrive } from "@/lib/tpo-drives";
import { announcementError, audiences, driveAudience, targetLabel, type Announcement, type Audience } from "@/lib/announcements";

const input = "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal text-slate-900 focus:outline-indigo-600";
const secondary = "rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-indigo-700 px-4 py-2.5 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50";
const label = (job: TpoDrive) => [job.recruiters?.company_name, job.title].filter(Boolean).join(" · ");
type Props = { branches: string[]; drives: TpoDrive[] };
type Preview = {
    id: string; title: string; body: string; audience: Audience; driveId: string | null;
    branches: string[]; semesters: number[]; drive_label: string | null; sendAt: string | null; count: number;
};

function Composer({ branches, drives, close }: Props & { close: (receipt?: string) => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [audience, setAudience] = useState<Audience>("filtered");
    const [scheduled, setScheduled] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [preview, setPreview] = useState<Preview | null>(null);
    const [uncertain, setUncertain] = useState(false);
    const [now] = useDriveClock(drives);
    const available = drives.filter(d => driveState(d, now) === "Open");
    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        return () => node.close();
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || uncertain) return;
        const form = new FormData(event.currentTarget);
        const read = (key: string) => String(form.get(key) ?? "").trim();
        const drive = available.find(job => job.id === read("drive"));
        const draft = preview ?? {
            id: crypto.randomUUID(), title: read("title"), body: read("body"), audience,
            branches: form.getAll("branch").map(String), semesters: form.getAll("semester").map(Number),
            driveId: drive?.id ?? null, drive_label: drive ? label(drive) : null,
            sendAt: scheduled ? fromCampusInput(read("time")) : null,
        };
        const invalid = announcementError({ ...draft, scheduled, deadline: drive?.deadline ?? null }, now);
        if (invalid) return setError(invalid);
        setError("");
        setBusy(true);
        try {
            const { data, error } = await supabase.rpc("prepare_announcement", {
                p_id: draft.id, p_title: draft.title, p_body: draft.body, p_audience: draft.audience,
                p_branches: draft.branches, p_semesters: draft.semesters, p_drive: draft.driveId,
                p_send_at: draft.sendAt, p_expected: preview?.count ?? null,
            });
            if (error) {
                if (!error.code || error.code === "23505") throw Error();
                if (error.code === "PAN01") setPreview(null);
                return setError(error.message);
            }
            if (!Number.isInteger(data)) throw Error();
            if (preview) {
                close(draft.sendAt ? "Announcement scheduled for " + formatStageTime(draft.sendAt) + "."
                    : "Sent to " + data + (data === 1 ? " student." : " students."));
            } else {
                setPreview({ ...draft, count: data });
                dialog.current?.scrollTo(0, 0);
            }
        } catch {
            setUncertain(!!preview);
            setError(preview ? "Delivery could not be confirmed. Close and check the announcement list before retrying."
                : "Could not preview the announcement. Please retry.");
        } finally {
            setBusy(false);
        }
    }

    return <dialog ref={dialog} aria-label="New announcement" onCancel={e => { e.preventDefault(); if (!busy) close(); }}
        className="m-auto max-h-[92dvh] w-[min(94vw,40rem)] rounded-2xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <form onSubmit={submit}>
            <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <h2 className="text-xl font-bold">{preview ? "Review announcement" : "New announcement"}</h2>
                <button type="button" className={secondary} disabled={busy} onClick={() => close()}>Close</button>
            </header>
            <fieldset hidden={!!preview} disabled={busy} className="min-w-0 space-y-4 p-5 font-semibold">
                <label className="block">Title
                    <input name="title" className={input} maxLength={140} required placeholder="e.g. Interview preparation workshop" />
                </label>
                <label className="block">Message
                    <textarea name="body" className={input} maxLength={3000} rows={5} required placeholder="Include dates, venue and any action students should take." />
                </label>
                <label className="block">Audience
                    <select className={input} name="audience" value={audience} onChange={e => setAudience(e.target.value as Audience)}>
                        {Object.entries(audiences).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
                    </select>
                </label>
                {driveAudience(audience) && <label className="block">Campus drive
                    <select className={input} name="drive" defaultValue="" required>
                        <option value="" disabled>{available.length ? "Select an open drive" : "No open drives available"}</option>
                        {available.map(d => <option key={d.id} value={d.id}>{label(d)} · {formatStageTime(d.deadline)}</option>)}
                    </select>
                </label>}
                {audience === "all" ? <p className="rounded-lg bg-amber-50 p-3 font-medium text-amber-900">
                    Everyone with an active student profile will receive this message, including placed and suspended students.
                </p> : <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                    <p className="font-normal text-slate-600">Leave a group empty to include all options. Students must match both groups when both are selected.</p>
                    <fieldset>
                        <legend>Branches</legend>
                        <div className="mt-2 max-h-36 space-y-2 overflow-auto">
                            {branches.map(b => <label key={b} className="flex items-center gap-2 break-words font-normal">
                                <input type="checkbox" name="branch" value={b} />{b}
                            </label>)}
                            {!branches.length && <p className="font-normal text-slate-600">No branches in the directory.</p>}
                        </div>
                    </fieldset>
                    <fieldset>
                        <legend>Semesters</legend>
                        <div className="mt-2 flex flex-wrap gap-2">
                            {[1,2,3,4,5,6,7,8].map(n => <label key={n} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 has-checked:border-indigo-600 has-checked:bg-indigo-50">
                                <input type="checkbox" aria-label={"Semester " + n} name="semester" value={n} />{n}
                            </label>)}
                        </div>
                    </fieldset>
                </div>}
                <label className="flex items-center gap-2">
                    <input type="checkbox" checked={scheduled} onChange={e => setScheduled(e.target.checked)} />
                    Schedule for later
                </label>
                {scheduled && <label className="block">Delivery date and time (IST)
                    <input className={input} name="time" type="datetime-local" required />
                </label>}
            </fieldset>
            {preview && <div className="space-y-4 p-5 [overflow-wrap:anywhere]">
                <div className="space-y-1 rounded-xl bg-indigo-50 p-4 text-indigo-950">
                    <p className="text-lg font-bold">{preview.count} {preview.count === 1 ? "student matches" : "students match"} now</p>
                    <p>{targetLabel(preview)}</p>
                    <p className="font-semibold">{preview.sendAt ? formatStageTime(preview.sendAt) : "Send immediately"}</p>
                </div>
                <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Placement office</p>
                    <h3 className="text-lg font-bold">{preview.title}</h3>
                    <p className="whitespace-pre-wrap leading-6">{preview.body}</p>
                </div>
                <p>Students get a private inbox message. Students who enabled browser alerts also get a notification when the portal is closed.</p>
                {preview.sendAt ? <p>Recipients are checked again at delivery. If nobody matches, the announcement will be skipped.</p>
                    : !preview.count && <p role="alert">No matching students. Edit the audience to send now.</p>}
            </div>}
            <footer className="sticky bottom-0 space-y-3 border-t border-slate-200 bg-white px-5 py-4">
                {error && <p role="alert" className="text-rose-800">{error}</p>}
                <div className="flex flex-wrap justify-end gap-3">
                    {preview && !uncertain && <button className={secondary} disabled={busy} type="button"
                        onClick={() => { setPreview(null); setError(""); }}>Edit</button>}
                    {!uncertain && <button className={primary} disabled={busy || (!!preview && !preview.count && !scheduled)}>
                        {busy ? "Checking…" : !preview ? "Preview announcement" : scheduled ? "Confirm schedule" : "Send announcement"}
                    </button>}
                </div>
            </footer>
        </form>
    </dialog>;
}

type Report = { items: Announcement[]; total: number };

export function TpoAnnouncements(props: Props) {
    const [report, setReport] = useState<Report | null>(null);
    const [page, setPage] = useState(0);
    const [writing, setWriting] = useState(false);
    const [cancelling, setCancelling] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const current = useRef(0);

    const refresh = useCallback(async (signal?: AbortSignal) => {
        const request = ++current.current;
        const query = supabase.rpc("announcement_report", { p_page: page });
        const { data, error } = await (signal ? query.abortSignal(signal) : query);
        if (signal?.aborted) return;
        if (request !== current.current) return;
        if (error || !Array.isArray(data?.items)) {
            setReport(null);
            setError("Could not load announcements. Check your TPO access and refresh.");
            return;
        }
        setError("");
        setReport(data);
    }, [page]);

    useEffect(() => {
        const controller = new AbortController();
        const visible = () => { if (!document.hidden && !controller.signal.aborted) void refresh(controller.signal); };
        const timer = window.setInterval(visible, 30000);
        document.addEventListener("visibilitychange", visible);
        queueMicrotask(visible);
        return () => {
            controller.abort();
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [refresh]);

    async function cancel(id: string) {
        setBusy(true);
        const { error } = await supabase.rpc("cancel_announcement", { p_id: id });
        setNotice(error ? "Cancellation could not be confirmed. Check the latest status." : "Schedule cancelled.");
        setCancelling(null);
        setBusy(false);
        await refresh();
    }

    function changePage(index: number) {
        setReport(null);
        setCancelling(null);
        setPage(index);
    }

    return <section aria-label="Placement announcements" className="space-y-4 text-sm text-slate-800">
        <header className="flex flex-wrap items-center gap-3">
            <div className="mr-auto">
                <h2 className="text-2xl font-bold text-slate-950">Announcements</h2>
                <p className="mt-1 text-slate-600">Read counts reflect messages marked as read in student inboxes.</p>
            </div>
            <button className={secondary} onClick={() => void refresh()}>Refresh counts</button>
            <button className={primary} onClick={() => { setNotice(""); setWriting(true); }}>New announcement</button>
        </header>
        {error && <p role="alert" className="text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl bg-indigo-50 p-4 font-medium text-indigo-900">{notice}</p>}
        {!error && !report && <p>Loading announcements…</p>}
        {report && !report.total && <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-600">
            No announcements yet. Preview a message to see how many students it will reach.
        </p>}
        {report?.items.map(item => <article key={item.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm [overflow-wrap:anywhere]">
            <header className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <h3 className="text-lg font-bold text-slate-950">{item.title}</h3>
                    <p className="mt-1 text-slate-600">{item.author} · {formatStageTime(item.finished_at ?? item.send_at)}</p>
                </div>
                <span className={"rounded-full px-3 py-1 text-xs font-bold capitalize " +
                    (item.state === "sent" ? "bg-emerald-50 text-emerald-800" : item.state === "scheduled" ? "bg-indigo-50 text-indigo-800" : "bg-amber-50 text-amber-900")}>
                    {item.state}
                </span>
            </header>
            <p className="font-medium text-indigo-800">{targetLabel(item)}</p>
            <p className="max-h-44 overflow-auto whitespace-pre-wrap leading-6">{item.body}</p>
            {item.outcome && <p className="text-slate-600">{item.outcome}</p>}
            {item.state === "sent" && <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3 font-semibold">
                <span>{item.read + item.unread} {item.read + item.unread === 1 ? "recipient" : "recipients"}</span>
                <span className="text-emerald-800">{item.read} read</span>
                <span className="text-indigo-800">{item.unread} unread</span>
                <progress aria-label="Announcements read" className="h-2 w-40 accent-emerald-600" value={item.read} max={item.read + item.unread || 1} />
            </div>}
            {item.state === "scheduled" && <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                {cancelling === item.id ? <>
                    <p>Cancel this scheduled announcement?</p>
                    <button className={secondary} disabled={busy} onClick={() => setCancelling(null)}>Keep schedule</button>
                    <button className="font-semibold text-rose-700" disabled={busy} onClick={() => void cancel(item.id)}>Confirm cancellation</button>
                </> : <button className={secondary} onClick={() => setCancelling(item.id)}>Cancel schedule</button>}
            </div>}
        </article>)}
        {report && report.total > 10 && <nav aria-label="Announcement pages" className="flex items-center justify-center gap-3">
            <button className={secondary} disabled={!page} onClick={() => changePage(page - 1)}>Previous</button>
            <span>Page {page + 1} of {Math.ceil(report.total / 10)}</span>
            <button className={secondary} disabled={(page + 1) * 10 >= report.total} onClick={() => changePage(page + 1)}>Next</button>
        </nav>}
        {writing && <Composer {...props} close={receipt => {
            setWriting(false);
            if (receipt) setNotice(receipt);
            if (page && receipt) changePage(0);
            else void refresh();
        }} />}
    </section>;
}
