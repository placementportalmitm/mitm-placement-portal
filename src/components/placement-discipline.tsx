import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatStageTime, fromCampusInput } from "@/lib/application-history";
import { suspensionRequest, type SuspensionCase } from "@/lib/placement-suspensions";
import { supabase } from "@/lib/supabase";

type Props = {
    student: { id: string; full_name: string; usn: string };
    onStatus: (id: string, suspended: boolean) => void;
    onClose: () => void;
};

function CaseDetails({ entry }: { entry: SuspensionCase }) {
    return <div className="space-y-1 break-words p-4">
        <p className="font-semibold text-slate-900">{entry.officer} · {formatStageTime(entry.started_at)}</p>
        <p className="whitespace-pre-wrap">{entry.reason}</p>
        <p className="text-xs text-slate-600">{entry.expires_at ? "Scheduled end · " + formatStageTime(entry.expires_at) : "No automatic expiry"}</p>
        {entry.ended_at && <div className="mt-3 border-t border-slate-200 pt-3">
            <p className="font-semibold text-emerald-800">
                {entry.resolution === "expired" ? "Expired automatically" : "Restored by " + entry.restored_by}
                {" · "}{formatStageTime(entry.ended_at)}
            </p>
            {entry.resolution_reason && <p className="whitespace-pre-wrap">{entry.resolution_reason}</p>}
        </div>}
    </div>;
}

export function PlacementDiscipline({ student, onStatus, onClose }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [history, setHistory] = useState<SuspensionCase[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [reload, setReload] = useState(0);
    const [timed, setTimed] = useState(true);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const current = history?.[0]?.ended_at === null ? history[0] : null;
    const past = history?.filter(entry => entry.ended_at) ?? [];

    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        return () => node.close();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const { data, error } = await supabase.rpc("suspension_history", { p_student_id: student.id })
                    .abortSignal(controller.signal);
                if (controller.signal.aborted) return;
                if (error || !Array.isArray(data)) throw Error();
                setHistory(data);
                onStatus(student.id, data[0]?.ended_at === null);
            } catch {
                if (!controller.signal.aborted) setError("Could not load disciplinary history. Check your access and retry.");
            }
        }
        void load();
        return () => controller.abort();
    }, [reload, student.id, onStatus]);

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!history || busy) return;
        const form = new FormData(event.currentTarget);
        const request = suspensionRequest(student.id, history, String(form.get("reason") ?? ""),
            timed, fromCampusInput(String(form.get("expiry") ?? "")), Date.now());
        setMessage("");
        if (!request.payload) return setError(request.error);
        setBusy(true);
        setError("");
        try {
            const { data, error } = await supabase.rpc("change_suspension", request.payload);
            if (error) {
                if (error.code === "PSU02" || error.code === "42501") setHistory(null);
                return setError(error.message);
            }
            if (!Array.isArray(data) || !data.length) throw Error();
            onStatus(student.id, data[0].ended_at === null);
            setHistory(data);
            setTimed(true);
            setMessage(current ? "Suspension lifted. The student was notified." : "Suspension recorded. The student was notified.");
            dialog.current?.scrollTo(0, 0);
        } catch {
            setHistory(null);
            setError("Could not confirm the change. Reload history before trying again.");
        } finally {
            setBusy(false);
        }
    }

    return <dialog aria-label="Placement discipline" ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
        className="m-auto max-h-[92dvh] w-[min(94vw,38rem)] rounded-2xl bg-white text-sm leading-5 text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
            <div>
                <p className="font-semibold text-indigo-700">{student.full_name} · {student.usn}</p>
                <h2 className="text-xl font-bold text-slate-950">Placement discipline</h2>
            </div>
            <button disabled={busy} onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 font-semibold">Close</button>
        </header>
        <div className="space-y-4 p-5">
            {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 font-medium text-emerald-900">{message}</p>}
            {!history && !error && <p>Checking history…</p>}
            {history && <>
                {current ? <div className="rounded-xl border border-amber-200 bg-amber-50">
                    <h3 className="px-4 pt-4 font-bold text-amber-900">Active suspension</h3>
                    <CaseDetails entry={current} />
                </div> : <p className="font-semibold text-emerald-800">No active suspension</p>}
                <form key={current?.id ?? "new"} onSubmit={save}>
                    <fieldset disabled={busy} className="min-w-0 space-y-4">
                        <p className="text-slate-600">{current
                            ? "Lifting this suspension keeps academic requirements, verification and offer limits in effect."
                            : "Suspension blocks new applications and offers. Existing applications, interviews and issued offers remain in place."}</p>
                        <label className="block font-semibold">{current ? "Restoration reason" : "Suspension reason"}
                            <textarea name="reason" required maxLength={500} rows={3}
                                className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal focus:outline-indigo-600" />
                            <span className="text-xs font-normal text-slate-600">The student will see this reason. Limit it to 500 characters.</span>
                        </label>
                        {!current && <div className="space-y-3">
                            <label className="flex items-center gap-2">
                                <input type="checkbox" checked={timed} onChange={e => setTimed(e.target.checked)} />
                                End automatically
                            </label>
                            {timed ? <label className="block font-semibold">Expiry date and time (IST)
                                <input name="expiry" type="datetime-local" required
                                    className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 p-2.5 font-normal" />
                            </label> : <p className="rounded-lg bg-amber-50 p-3 text-amber-900">An approved TPO must lift this suspension manually.</p>}
                        </div>}
                        <label className="flex items-start gap-2">
                            <input type="checkbox" required className="mt-1" name="confirm" />
                            I confirm this decision for {student.full_name} ({student.usn}).
                        </label>
                        <button className={"w-full rounded-lg px-4 py-3 font-semibold text-white disabled:opacity-50 " +
                            (current ? "bg-indigo-700" : "bg-rose-700")}>
                            {busy ? "Saving…" : current ? "Restore eligibility" : "Suspend student"}
                        </button>
                    </fieldset>
                </form>
            </>}
            {error && <p role="alert" className="text-rose-800">{error}</p>}
            {!history && error && <button className="font-semibold text-indigo-700"
                onClick={() => { setError(""); setReload(n => n + 1); }}>Reload history</button>}
            {history && <section className="space-y-2 border-t border-slate-200 pt-4">
                <h3 className="font-bold">Disciplinary history ({past.length} closed)</h3>
                {!past.length && <p className="text-slate-600">No previous suspensions.</p>}
                {past.map(entry => <details key={entry.id} className="rounded-lg border border-slate-200" open={entry === past[0]}>
                    <summary className="cursor-pointer bg-slate-50 p-3 font-semibold">
                        {entry.resolution === "expired" ? "Expired" : "Restored"} · {formatStageTime(entry.ended_at!)}
                    </summary>
                    <CaseDetails entry={entry} />
                </details>)}
            </section>}
        </div>
    </dialog>;
}
