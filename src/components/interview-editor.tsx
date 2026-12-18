"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { InterviewFields, readInterviewFields } from "./interview-details";
import { supabase } from "@/lib/supabase";
import { formatInterviewTime, fromCampusInput, suggestedEnd, toCampusInput, type Interview } from "@/lib/application-history";

type Props = {
    interview: Interview & { id: string };
    name?: string;
    showTime?: boolean;
    onDismiss?: () => void;
    onSave: (details: Interview) => Promise<"conflict" | void>;
};

type Slot = { slot_start: string; slot_end: string };

export function InterviewEditor({ interview, name, onSave, showTime = true, onDismiss }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [alternatives, setAlternatives] = useState<Slot[]>([]);
    const scheduled = interview.interview_at;
    const standalone = Boolean(onDismiss);
    useEffect(() => {
        if (standalone && !dialog.current?.open) dialog.current?.showModal();
    }, [standalone]);
    const initialStart = scheduled ? toCampusInput(scheduled) : "";
    const initialEnd = interview.interview_end_at ? toCampusInput(interview.interview_end_at) : "";
    const [start, setStart] = useState(initialStart);
    const [end, setEnd] = useState(initialEnd);
    const action = scheduled ? "Edit interview" : "Schedule interview";

    function setTimes(begins: string, ends: string) {
        setStart(begins);
        setEnd(ends);
        setError("");
        setAlternatives([]);
    }

    async function save(details: Interview) {
        if (saving) return;
        setSaving(true);
        setError("");
        setAlternatives([]);
        try {
            if (await onSave(details) !== "conflict") return;
            const { data, error } = await supabase.rpc("interview_alternatives", {
                p_application_id: interview.id, p_start: details.interview_at, p_end: details.interview_end_at, p_interviewer: details.interviewer_name,
            });
            setError(error || !data?.length
                ? "This student or interviewer is already booked. Choose another time and try again."
                : "This student or interviewer is already booked. Choose a free slot below or enter a different time.");
            if (!error && data) setAlternatives(data);
        } catch {
            setError("Couldn’t confirm this booking. Check the applicant’s current schedule before retrying.");
        } finally {
            setSaving(false);
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const time = fromCampusInput(start);
        const finish = fromCampusInput(end);
        const extra = readInterviewFields(fields);
        if (typeof extra === "string") return setError(extra);
        if (!time || Date.parse(time) <= Date.now()) return setError("Choose a future start time in IST.");
        if (!finish || Date.parse(finish) <= Date.parse(time)) return setError("End time must be after the start time.");
        const details = { ...extra, interview_at: time, interview_end_at: finish };
        if (start === initialStart && end === initialEnd && extra.interview_round === interview.interview_round &&
            extra.interviewer_name === interview.interviewer_name && extra.interview_url === interview.interview_url &&
            extra.interview_location === interview.interview_location && details.interview_note === interview.interview_note) {
            dialog.current?.close();
            return;
        }
        void save(details);
    }

    function cancelInterview() {
        if (confirm("Cancel this interview? The student will see the cancellation in My Applications.")) {
            void save({ interview_at: null, interview_end_at: null, interview_round: null, interview_location: null, interview_note: null, interviewer_name: null, interview_url: null });
        }
    }

    const field = "mt-1 block min-w-0 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal";
    return (
        <div className="mt-2 text-sm">
            {!standalone && scheduled && showTime && <p className="mb-1 text-xs text-gray-700">{formatInterviewTime(scheduled, interview.interview_end_at)}</p>}
            {!standalone && <button type="button" className="font-semibold text-indigo-700 hover:underline"
                onClick={() => {
                    dialog.current?.querySelector("form")?.reset();
                    setTimes(initialStart, initialEnd);
                    dialog.current?.showModal();
                }}>{action}</button>}
            <dialog ref={dialog} onClose={onDismiss} aria-label={action} onCancel={event => { if (saving) event.preventDefault(); }}
                className="m-auto max-h-[92dvh] w-[min(94vw,36rem)] rounded-2xl bg-white text-left whitespace-normal text-gray-900 shadow-xl backdrop:bg-slate-950/50">
                <form onChange={() => { setError(""); setAlternatives([]); }} onSubmit={submit} className="p-5 sm:p-6">
                    <fieldset disabled={saving} className="min-w-0 space-y-4 font-medium">
                        <h3 className="text-xl font-bold">{action}</h3>
                        <p className="text-gray-600">Saving sets {name || "the applicant"}’s stage to Interviewing. These details will appear in their timeline.</p>
                        <label className="block">Interview round
                            <input className={field} name="round" required maxLength={80} placeholder="Technical round 1" defaultValue={interview.interview_round ?? ""} />
                        </label>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="min-w-0">Start time (IST)
                                <input className={field} name="time" type="datetime-local" required value={start}
                                    onChange={event => setTimes(event.target.value, suggestedEnd(event.target.value, start, end))} />
                            </label>
                            <label className="min-w-0">End time (IST)
                                <input className={field} name="end" type="datetime-local" required value={end}
                                    onChange={event => setTimes(start, event.target.value)} />
                            </label>
                        </div>
                        {error && <div role="alert" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
                            <p>{error}</p>
                            {!!alternatives.length && <>
                                <div className="grid gap-1.5">
                                    {alternatives.map(slot => <button key={slot.slot_start} type="button"
                                        className="rounded-lg border border-amber-200 bg-white px-3 py-2 text-left font-semibold text-indigo-800 hover:border-indigo-500"
                                        onClick={() => setTimes(toCampusInput(slot.slot_start), toCampusInput(slot.slot_end))}>
                                        {formatInterviewTime(slot.slot_start, slot.slot_end)}
                                    </button>)}
                                </div>
                                <p className="text-xs">Selecting a slot fills the times. Save to confirm availability.</p>
                            </>}
                        </div>}
                        <InterviewFields current={interview} />
                        <div className="flex flex-wrap items-center justify-end gap-3">
                            {scheduled && <button type="button" className="mr-auto text-red-700" onClick={cancelInterview}>Cancel interview</button>}
                            <button type="button" onClick={() => dialog.current?.close()}>Close</button>
                            <button className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white">{saving ? "Saving…" : "Save interview"}</button>
                        </div>
                    </fieldset>
                </form>
            </dialog>
        </div>
    );
}
