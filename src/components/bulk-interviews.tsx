import { useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import type { Application } from "@/lib/applicant-search";
import { formatInterviewTime, fromCampusInput, interviewSlots } from "@/lib/application-history";
import { InterviewFields, readInterviewFields } from "./interview-details";

const field = "mt-1 block min-w-0 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal";
const button = "rounded-lg bg-indigo-600 px-3 py-2 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45";

export function BulkInterviews({ jobId, title, chosen, onSaved }: {
    jobId: string; title: string; chosen: Application[]; onSaved: (count: number) => Promise<void>;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [start, setStart] = useState("");
    const [minutes, setMinutes] = useState("30");
    const [gap, setGap] = useState("5");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [rows, setRows] = useState<Application[]>([]);
    const slots = interviewSlots(start, Number(minutes), Number(gap), rows.length);
    const blocked = !chosen.length || chosen.some(app => app.interview_at);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const extra = readInterviewFields(new FormData(event.currentTarget));
        if (typeof extra === "string") return setError(extra);
        const first = fromCampusInput(start);
        if (!first || Date.parse(first) <= Date.now() || !slots.length) return setError("Choose a future time and valid slot lengths.");
        setError("");
        setBusy(true);
        try {
            const { data, error } = await supabase.rpc("schedule_drive_interviews", {
                p_job_id: jobId, p_applications: rows.map(({ id, updated_at }) => ({ id, updated_at })),
                p_start: first, p_minutes: Number(minutes), p_gap: Number(gap),
                p_round: extra.interview_round, p_interviewer: extra.interviewer_name,
                p_location: extra.interview_location, p_url: extra.interview_url, p_note: extra.interview_note,
            });
            if (error?.code === "23P01") return setError("A student or interviewer is already booked. No slots were saved. Change the time or schedule individually for alternatives.");
            if (error?.code === "PBK01") return setError("The selection changed. No interviews were booked. Close and refresh the applicants.");
            if (error?.code === "42501") return setError("Only the approved recruiter for this drive can schedule interviews.");
            if (error || data !== rows.length) return setError("Could not confirm these slots. Check the calendar before retrying.");
            await onSaved(data);
            dialog.current?.close();
        } catch {
            setError("Could not confirm the schedule. Check the calendar before retrying.");
        } finally {
            setBusy(false);
        }
    }

    return <>
        <button type="button" disabled={!!blocked || busy} className="rounded-lg border border-indigo-200 bg-white px-3 py-2 font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-45"
            onClick={() => {
                setRows(chosen);
                setStart(""); setMinutes("30"); setGap("5"); setError("");
                dialog.current?.querySelector("form")?.reset();
                dialog.current?.showModal();
            }}>Schedule selected</button>
        <dialog ref={dialog} aria-label="Schedule selected applicants" onCancel={e => { if (busy) e.preventDefault(); }}
            onClose={() => setRows([])} className="m-auto max-h-[94dvh] w-[min(94vw,48rem)] max-w-none overflow-hidden rounded-2xl bg-white text-left text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
            <form onSubmit={submit} onChange={() => setError("")} className="flex max-h-[94dvh] flex-col">
                <header className="border-b border-slate-200 px-5 py-4">
                    <p className="truncate font-semibold text-indigo-700">{title}</p>
                    <h3 className="text-xl font-bold text-slate-950">Schedule interviews</h3>
                </header>
                <div className="min-h-0 overflow-y-auto p-5">
                    <fieldset disabled={busy} className="grid min-w-0 gap-5 font-medium sm:grid-cols-2">
                        <div className="min-w-0 space-y-3">
                            <label className="block">Round
                                <input name="round" required maxLength={80} placeholder="Technical interview" className={field} />
                            </label>
                            <label className="block">First slot (IST)
                                <input required type="datetime-local" className={field} value={start} onChange={e => setStart(e.target.value)} />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                                <label>Minutes per slot<input className={field} type="number" required min={1} value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
                                <label>Gap (minutes)<input className={field} type="number" required min={0} value={gap} onChange={e => setGap(e.target.value)} /></label>
                            </div>
                            <InterviewFields />
                        </div>
                        <div className="min-w-0 space-y-3">
                            <div className="rounded-xl bg-indigo-50 p-4 text-indigo-950">
                                <h4 className="font-bold">Slot preview · {rows.length}</h4>
                                <p className="mt-1 text-xs leading-5">Students are booked in the order shown. Everyone receives the same panel, venue and link. Use a waiting room for shared links.</p>
                            </div>
                            <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200 px-3">
                                {rows.map((row, i) => <li className="py-3 [overflow-wrap:anywhere]" key={row.id}>
                                    <p className="font-semibold">{row.student?.full_name}</p>
                                    <p className="text-xs text-slate-500">{row.student?.usn}</p>
                                    <p className="mt-1 text-xs font-semibold text-indigo-800">{slots[i] ? formatInterviewTime(slots[i].start, slots[i].end) : "Choose a start time"}</p>
                                </li>)}
                            </ol>
                        </div>
                    </fieldset>
                </div>
                <footer className="space-y-2 border-t border-slate-200 px-5 py-4">
                    {error && <p role="alert" className="text-red-800">{error}</p>}
                    <div className="flex flex-wrap justify-end gap-4">
                        <button type="button" className="font-semibold" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
                        <button className={button} disabled={busy || !slots.length}>{busy ? "Booking…" : "Confirm schedule"}</button>
                    </div>
                </footer>
            </form>
        </dialog>
    </>;
}
