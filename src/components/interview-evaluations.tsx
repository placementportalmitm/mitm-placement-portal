import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime } from "@/lib/application-history";
import { evaluationInput, recommendations, suggestedRounds, type Evaluation, type EvaluationHistory } from "@/lib/interview-evaluations";

type Props = {
    applicant: {
        id: string;
        interview_round: string | null;
        student: { full_name: string; usn: string } | null;
    };
    title: string;
    onClose: () => void;
};

const primary = "rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold hover:bg-slate-50 disabled:opacity-50";
const input = "mt-1.5 block w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2.5 font-normal focus:outline-indigo-600";
const choice = "block cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-2.5 text-center font-semibold text-slate-600 hover:border-indigo-400 peer-checked:border-indigo-600 peer-checked:bg-indigo-50 peer-checked:text-indigo-800 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500";
const colors = { advance: "bg-emerald-50 text-emerald-800", hold: "bg-amber-50 text-amber-900", do_not_advance: "bg-rose-50 text-rose-800" };

export function EvaluationButton({ onClick }: { onClick: () => void }) {
    return <button type="button" onClick={onClick}
        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">
        <svg aria-hidden="true" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3.5" y="8" width="13" height="10" rx="2" /><path d="M6 8V6a4 4 0 0 1 8 0v2m-4 4v2" />
        </svg>
        Interview evaluations
    </button>;
}

function Rating({ name, label, value }: { name: string; label: string; value?: number }) {
    return <fieldset className="min-w-0">
        <legend className="font-semibold">{label}</legend>
        <div className="mt-2 grid grid-cols-5 gap-1.5">
            {[1, 2, 3, 4, 5].map(score => <label key={score}>
                <input type="radio" name={name} value={score} defaultChecked={value === score} className="peer sr-only" required />
                <span className={choice}>{score}</span>
            </label>)}
        </div>
        <div className="mt-1 flex justify-between text-xs text-slate-500"><span>Needs work</span><span>Excellent</span></div>
    </fieldset>;
}

export function EvaluationDialog({ applicant, title, onClose }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [history, setHistory] = useState<EvaluationHistory | null>(null);
    const [view, setView] = useState<"history" | "new" | Evaluation>("history");
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [saved, setSaved] = useState("");
    const [conflict, setConflict] = useState(false);
    const [dirty, setDirty] = useState(false);
    const editing = typeof view === "object" ? view : null;
    const rounds = history ? suggestedRounds(history, applicant.interview_round) : [];

    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        return () => node.close();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        void supabase.rpc("read_interview_evaluations", { p_application_id: applicant.id })
            .abortSignal(controller.signal).then(({ data, error }) => {
                if (controller.signal.aborted) return;
                if (error || !data) {
                    setError(error?.code === "42501" ? "You no longer have access to these evaluations." : "Could not load evaluations. Try again.");
                    return;
                }
                setHistory(data);
                setView(data.read_only || data.evaluations.length ? "history" : "new");
            });
        return () => controller.abort();
    }, [applicant.id, attempt]);

    function discard() {
        return !dirty || window.confirm("Discard unsaved evaluation changes?");
    }

    function leave() {
        if (!busy && discard()) onClose();
    }

    function show(next: typeof view) {
        setDirty(false);
        setConflict(false);
        setError("");
        setSaved("");
        setView(next);
    }

    function reload() {
        show("history");
        setHistory(null);
        setAttempt(n => n + 1);
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!history || busy || conflict) return;
        const result = evaluationInput(new FormData(event.currentTarget), history, editing);
        if (typeof result === "string") return setError(result);
        setBusy(true);
        setError("");
        try {
            const { error } = await supabase.rpc("save_interview_evaluation", {
                p_application_id: applicant.id, ...result,
            });
            if (error) {
                if (error.code === "PEV01") {
                    setConflict(true);
                    return setError("This round changed in another session. Your version was not saved. Review the latest evaluation before editing.");
                }
                if (error.code === "42501") {
                    reload();
                    return;
                }
                return setError("Could not confirm the save. Review the saved rounds before retrying.");
            }
            reload();
            setSaved(result.p_round + " saved privately.");
        } finally {
            setBusy(false);
        }
    }

    return <dialog ref={dialog} aria-labelledby="evaluation-heading" onCancel={e => { e.preventDefault(); leave(); }}
        className="m-auto w-[min(94vw,40rem)] max-w-none rounded-2xl bg-white text-left text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <div className="flex max-h-[92dvh] flex-col [overflow-wrap:anywhere]">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4 sm:p-6">
                <div>
                    <p className="font-semibold text-indigo-700">{title}</p>
                    <h2 id="evaluation-heading" className="my-1 text-xl font-bold text-slate-950">Interview evaluations</h2>
                    <p>{applicant.student?.full_name ?? "Applicant"} · {applicant.student?.usn}</p>
                </div>
                <button type="button" className={secondary} disabled={busy} onClick={leave}>Close</button>
            </header>
            <div className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-6" key={view === "history" ? "history" : "form"}>
                <p className="rounded-lg bg-indigo-50 px-3 py-2.5 text-xs leading-5 text-indigo-950">
                    <strong>Private to the drive recruiter.</strong> Students won’t see these ratings or remarks. Saving a recommendation leaves the recruitment stage unchanged.
                </p>
                {saved && <p role="status" className="font-semibold text-emerald-800">{saved}</p>}
                {!history && !error && <p role="status">Loading evaluations…</p>}
                {history && view === "history" && <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-semibold text-slate-950">Saved rounds ({history.evaluations.length})</h3>
                        {history.read_only ? <span className="text-slate-600">Drive cancelled · Read only</span>
                            : <button type="button" className={primary} onClick={() => show("new")}>Add round</button>}
                    </div>
                    {!history.evaluations.length && <p>No evaluations were recorded.</p>}
                    {history.evaluations.map(row => <article key={row.round_name} className="space-y-3 rounded-xl border border-slate-200 p-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <h4 className="mr-auto text-base font-bold text-slate-950">{row.round_name}</h4>
                            <span className={"rounded-full px-3 py-1 text-xs font-semibold " + colors[row.recommendation]}>{recommendations[row.recommendation]}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            {[["Technical", row.technical], ["Communication", row.communication]].map(([skill, rating]) =>
                                <p key={skill} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                                    {skill}<strong className="ml-1 inline-block text-sm text-slate-950">{rating}/5</strong>
                                </p>)}
                        </div>
                        <p className="whitespace-pre-wrap leading-6">{row.feedback || "No remarks recorded."}</p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                            <span>{row.revision > 1 ? "Edited" : "Saved"} · {formatStageTime(row.updated_at)}</span>
                            {!history.read_only && <button type="button" className="font-semibold text-indigo-700" onClick={() => show(row)}>Edit round</button>}
                        </div>
                    </article>)}
                </>}
                {history && view !== "history" && <form id="evaluation-form" onSubmit={save} onChange={() => { setDirty(true); if (!conflict) setError(""); }}>
                    <fieldset disabled={busy || conflict} className="min-w-0 space-y-5">
                        <label className="block font-semibold">Interview round
                            <input className={input} name="round" defaultValue={editing?.round_name ?? rounds[0] ?? ""}
                                readOnly={!!editing} list="evaluation-rounds" placeholder="e.g. Technical round 1" maxLength={80} required />
                        </label>
                        <datalist id="evaluation-rounds">{rounds.map(round => <option key={round} value={round} />)}</datalist>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Rating label="Technical skills" name="technical" value={editing?.technical} />
                            <Rating label="Communication skills" name="communication" value={editing?.communication} />
                        </div>
                        <fieldset>
                            <legend className="font-semibold">Recommendation for this round</legend>
                            <div className="mt-2 grid gap-2 sm:grid-cols-3">
                                {Object.entries(recommendations).map(([key, label]) => <label key={key}>
                                    <input type="radio" className="peer sr-only" name="recommendation" required value={key} defaultChecked={editing?.recommendation === key} />
                                    <span className={choice}>{label}</span>
                                </label>)}
                            </div>
                        </fieldset>
                        <label className="block font-semibold">Private feedback <span className="font-normal text-slate-500">(optional)</span>
                            <textarea name="feedback" className={input} maxLength={2000} rows={4} defaultValue={editing?.feedback}
                                placeholder="Record specific examples, strengths and areas to follow up." />
                        </label>
                    </fieldset>
                </form>}
            </div>
            {(error || (history && view !== "history")) && <footer className="space-y-2 border-t border-slate-200 p-4">
                {error && <p role="alert" className="text-rose-800">{error}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    {!history || conflict ? <button type="button" className={secondary} onClick={() => { if (discard()) reload(); }}>
                        {conflict ? "Load latest" : "Retry"}
                    </button> : <>
                        {!!history.evaluations.length && <button type="button" className={secondary} disabled={busy} onClick={() => { if (discard()) show("history"); }}>Back to rounds</button>}
                        <button type="submit" form="evaluation-form" disabled={busy} className={primary}>
                            {busy ? "Saving…" : editing ? "Save changes" : "Save evaluation"}
                        </button>
                    </>}
                </div>
            </footer>}
        </div>
    </dialog>;
}
