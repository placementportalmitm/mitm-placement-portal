"use client";

import { useRef, useState, type FormEvent } from "react";
import { formatStageTime, fromCampusInput, toCampusInput, type Interview } from "@/lib/application-history";

type Props = {
    interview: Interview;
    name?: string;
    onSave: (details: Interview) => Promise<void>;
};

export function InterviewEditor({ interview, name, onSave }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const scheduled = interview.interview_at;
    const action = scheduled ? "Edit interview" : "Schedule interview";

    async function save(details: Interview) {
        if (saving) return;
        setSaving(true);
        try {
            await onSave(details);
        } finally {
            setSaving(false);
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const time = fromCampusInput(String(fields.get("time")));
        const round = String(fields.get("round")).trim();
        const location = String(fields.get("location")).trim();
        if (!round || !location) return setError("Enter the round and venue or meeting link.");
        if (!time || Date.parse(time) <= Date.now()) return setError("Choose a future time in IST.");
        setError("");
        const details = {
            interview_at: time, interview_round: round, interview_location: location,
            interview_note: String(fields.get("note")).trim() || null,
        };
        if (scheduled && Date.parse(time) === Date.parse(scheduled) && round === interview.interview_round && location === interview.interview_location &&
            details.interview_note === interview.interview_note) return dialog.current?.close();
        void save(details);
    }

    function cancelInterview() {
        if (confirm("Cancel this interview? The student will see the cancellation in My Applications.")) {
            void save({ interview_at: null, interview_round: null, interview_location: null, interview_note: null });
        }
    }

    const field = "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-normal";
    return (
        <div className="mt-2 text-sm">
            {scheduled && <p className="mb-1 text-xs text-gray-700">{formatStageTime(scheduled)}</p>}
            <button type="button" className="font-semibold text-indigo-700 hover:underline"
                onClick={() => { setError(""); dialog.current?.showModal(); }}>{action}</button>
            <dialog ref={dialog} aria-label={action} className="m-auto w-[min(92vw,30rem)] rounded-2xl bg-white text-left whitespace-normal text-gray-900 shadow-xl backdrop:bg-slate-950/50">
                <form onSubmit={submit} className="space-y-4 p-6 font-medium">
                    <h3 className="text-xl font-bold">{action}</h3>
                    <p className="text-gray-600">Saving sets {name || "the applicant"}’s stage to Interviewing. These details will appear in their timeline.</p>
                    <label className="block">Interview round
                        <input className={field} name="round" required maxLength={80} placeholder="Technical round 1" defaultValue={interview.interview_round ?? ""} />
                    </label>
                    <label className="block">Date and time (IST)
                        <input className={field} name="time" type="datetime-local" required defaultValue={scheduled ? toCampusInput(scheduled) : ""} />
                    </label>
                    <label className="block">Venue or meeting link
                        <input className={field} name="location" required maxLength={500} defaultValue={interview.interview_location ?? ""} />
                    </label>
                    <label className="block">Instructions for the student (optional)
                        <textarea className={field} rows={3} name="note" maxLength={1000} defaultValue={interview.interview_note ?? ""} />
                    </label>
                    {error && <p role="alert" className="text-red-700">{error}</p>}
                    <div className="flex flex-wrap items-center justify-end gap-3">
                        {scheduled && <button type="button" disabled={saving} className="mr-auto text-red-700" onClick={cancelInterview}>Cancel interview</button>}
                        <button type="button" disabled={saving} onClick={() => { dialog.current?.querySelector("form")?.reset(); dialog.current?.close(); }}>Close</button>
                        <button disabled={saving} className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white">{saving ? "Saving…" : "Save interview"}</button>
                    </div>
                </form>
            </dialog>
        </div>
    );
}
