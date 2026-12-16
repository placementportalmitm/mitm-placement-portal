
import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime } from "@/lib/application-history";
import { maxRounds, prepareFeedback, type DriveFeedback } from "@/lib/drive-feedback";

const field = "mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal text-slate-900 focus:border-indigo-600 focus:outline-indigo-500 sm:text-sm";
const primary = "rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60";

function Rating({ name, label, value, experience = false }: {
    name: string; label: string; value?: number; experience?: boolean;
}) {
    return (
        <fieldset className="min-w-0">
            <legend className="font-semibold text-slate-900">{label}</legend>
            <div className="mt-2 flex gap-1.5">
                {[1, 2, 3, 4, 5].map(score => (
                    <label key={score} className="flex-1 cursor-pointer">
                        <input type="radio" required name={name} value={score} defaultChecked={value === score} className="peer sr-only" />
                        <span className="block rounded-lg border border-slate-300 bg-white py-2 text-center font-semibold hover:border-indigo-400 peer-checked:border-indigo-600 peer-checked:bg-indigo-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-400 peer-focus-visible:ring-offset-2">{score}</span>
                    </label>
                ))}
            </div>
            <div className="mt-1 flex justify-between text-xs text-slate-500">
                <span>{experience ? "Poor" : "Easy"}</span><span>{experience ? "Excellent" : "Very hard"}</span>
            </div>
        </fieldset>
    );
}

export function FeedbackEditor({ title, jobId, review, onClose, onSaved }: {
    title: string; jobId: string; review?: DriveFeedback; onClose: () => void; onSaved: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [rounds, setRounds] = useState(() => (review?.rounds ?? []).map((round, i) => ({ ...round, key: String(i) })));
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const element = dialog.current!;
        element.showModal();
        return () => element.close();
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (saving) return;
        const values = new FormData(event.currentTarget);
        const read = (key: string) => String(values.get(key) ?? "");
        const result = prepareFeedback({
            experience_rating: Number(read("experience")), difficulty_level: Number(read("difficulty")),
            feedback_text: read("summary"), preparation_tips: read("tips"),
            rounds: rounds.map(({ key }) => ({
                name: read("name-" + key), difficulty: Number(read("level-" + key)), questions: read("topics-" + key),
            })),
        });
        if ("error" in result) return setError(result.error);

        setError("");
        setSaving(true);
        try {
            const table = supabase.from("post_drive_feedback");
            const query = review ? table.update(result.payload).eq("id", review.id)
                : table.insert({ ...result.payload, job_id: jobId });
            const { error } = await query.select("id").single();
            if (!error) return onSaved();
            if (error.code === "23505") return setError("You already submitted feedback. Close this form and refresh My Applications to edit it.");
            if (error.code === "42501" || error.code === "PGRST116") {
                return setError("You can only review your own final result. Refresh My Applications to check its status.");
            }
            setError("Could not save your feedback. Check your connection and try again.");
        } catch {
            setError("Could not reach Recruvia. Your answers are still here. Try again.");
        } finally {
            setSaving(false);
        }
    }

    return (
        <dialog ref={dialog} aria-labelledby="feedback-heading" onCancel={event => {
            event.preventDefault();
            if (!saving) onClose();
        }} className="m-auto max-h-[92dvh] w-[min(42rem,94vw)] max-w-none overflow-hidden rounded-2xl bg-white text-sm text-slate-700 shadow-xl backdrop:bg-slate-950/50">
            <form onSubmit={submit} className="flex max-h-[92dvh] flex-col">
                <header className="shrink-0 border-b border-slate-200 px-5 py-4">
                    <p className="truncate font-semibold text-indigo-700">{title}</p>
                    <h3 id="feedback-heading" className="mt-1 text-xl font-bold text-slate-950">Post-drive feedback</h3>
                </header>
                <div className="min-h-0 overflow-y-auto overscroll-contain p-5">
                    <fieldset disabled={saving} className="min-w-0 space-y-5">
                        <p className="rounded-lg bg-indigo-50 p-3 text-indigo-950">Only you and approved placement officers can read your feedback. Leave out names, contact details and confidential questions.</p>
                        <div className="grid gap-5 sm:grid-cols-2">
                            <Rating name="experience" label="Overall experience" value={review?.experience_rating} experience />
                            <Rating name="difficulty" label="Overall difficulty" value={review?.difficulty_level} />
                        </div>
                        <label className="block font-semibold text-slate-900">Your recruitment experience
                            <textarea name="summary" required maxLength={2000} rows={3} defaultValue={review?.feedback_text}
                                className={field} placeholder="What went well? What could the placement office improve?" />
                        </label>
                        <section aria-label="Recruitment rounds" className="space-y-3">
                            <div>
                                <h4 className="font-semibold text-slate-900">Rounds you attended <span className="font-normal text-slate-500">(optional)</span></h4>
                                <p className="text-xs text-slate-600">Add up to {maxRounds} rounds in the order you attended them.</p>
                            </div>
                            {rounds.map((round, i) => (
                                <div key={round.key} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                                    <div className="flex items-center justify-between">
                                        <strong className="text-indigo-700">Round {i + 1}</strong>
                                        <button type="button" aria-label={"Remove round " + (i + 1)} className="font-semibold text-red-700 hover:underline"
                                            onClick={() => setRounds(rounds.filter(r => r.key !== round.key))}>Remove</button>
                                    </div>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <label className="font-medium">Round name
                                            <input name={"name-" + round.key} required maxLength={80} className={field}
                                                defaultValue={round.name} placeholder="e.g. Technical interview" />
                                        </label>
                                        <Rating name={"level-" + round.key} label="Round difficulty" value={round.difficulty} />
                                    </div>
                                    <label className="block font-medium">Questions or topics (optional)
                                        <textarea name={"topics-" + round.key} maxLength={800} rows={2} className={field}
                                            defaultValue={round.questions} placeholder="e.g. SQL joins and database design" />
                                    </label>
                                </div>
                            ))}
                            {rounds.length < maxRounds && <button type="button" className="rounded-lg border border-indigo-200 px-3 py-2 font-semibold text-indigo-700 hover:bg-indigo-50"
                                onClick={() => setRounds([...rounds, { key: crypto.randomUUID(), name: "", difficulty: 0, questions: "" }])}>+ Add round</button>}
                        </section>
                        <label className="block font-semibold text-slate-900">Preparation tips <span className="font-normal text-slate-500">(optional)</span>
                            <textarea name="tips" maxLength={1000} rows={2} defaultValue={review?.preparation_tips}
                                className={field} placeholder="What would you practise before this drive?" />
                        </label>
                    </fieldset>
                </div>
                <footer className="shrink-0 border-t border-slate-200 px-5 py-4">
                    {error && <p role="alert" className="mb-3 text-red-800">{error}</p>}
                    <div className="flex items-center justify-end gap-4">
                        <button type="button" disabled={saving} className="font-semibold text-slate-700" onClick={onClose}>Cancel</button>
                        <button disabled={saving} className={primary}>{saving ? "Saving…" : review ? "Save changes" : "Submit feedback"}</button>
                    </div>
                </footer>
            </form>
        </dialog>
    );
}

export function StudentFeedback({ review, message, onEdit }: {
    review?: DriveFeedback; message?: string; onEdit: () => void;
}) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
            <div>
                <p className="font-semibold text-slate-900">Post-drive feedback</p>
                <p role="status" className="mt-1 text-xs text-slate-600">{message || (review
                    ? "Submitted " + formatStageTime(review.created_at)
                    : "Share your experience privately with the placement office.")}</p>
            </div>
            <button type="button" className={primary} onClick={onEdit}>
                {review ? "Edit feedback" : "Give feedback"}
            </button>
        </div>
    );
}
