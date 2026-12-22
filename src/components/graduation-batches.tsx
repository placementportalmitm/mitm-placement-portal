import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { batchLabel, graduationYear } from "@/lib/placement-report";

type Profile = {
    id: string; usn: string; full_name: string; branch: string | null;
    department: string; graduation_year: number | null;
    expected_graduation_year: number | null;
};
type Props = { students: Profile[]; saved: (ids: Set<string>, year: number | null) => void };
const button = "rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-800 disabled:opacity-50";
const field = "min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal";

export function GraduationBatches({ students, saved }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [search, setSearch] = useState("");
    const [onlyMissing, setOnlyMissing] = useState(false);
    const [chosen, setChosen] = useState<Set<string>>(new Set());
    const [input, setInput] = useState("");
    const [clear, setClear] = useState(false);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const [review, setReview] = useState(false);
    const year = clear ? null : graduationYear(input);
    const selected = students.filter(s => chosen.has(s.id));
    const query = search.trim().toLowerCase();
    const visible = review ? selected : students.filter(s => (!onlyMissing || s.graduation_year == null) &&
        [s.usn, s.full_name, s.branch || s.department, batchLabel(s.graduation_year ?? 0)]
            .some(value => value?.toLowerCase().includes(query)));
    const all = visible.length > 0 && visible.every(s => chosen.has(s.id));
    const missing = students.filter(s => s.graduation_year == null).length;

    useEffect(() => {
        const node = dialog.current;
        return () => node?.close();
    }, []);

    function toggle(ids: string[], checked: boolean) {
        const next = new Set(chosen);
        ids.forEach(id => { if (checked) next.add(id); else next.delete(id); });
        setChosen(next);
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || !selected.length || selected.length > 500) return;
        setError("");
        if (!clear && year === null) return setError("Enter a batch number such as 27 for graduation in 2027.");
        if (!review) return setReview(true);
        setBusy(true);
        try {
            const { data, error } = await supabase.rpc("set_graduation_year", {
                p_students: selected.map(s => ({ id: s.id, usn: s.usn, year: s.graduation_year })), p_year: year,
            });
            if (error || data !== selected.length) {
                return setError(error?.message ?? "Reload the directory to confirm the saved years.");
            }
            saved(chosen, year);
            setNotice((year ? batchLabel(year) + " assigned" : "Batch cleared") + " for " + data + (data === 1 ? " student." : " students."));
            dialog.current?.close();
        } catch {
            setError("Could not confirm the update. Reload the directory to check.");
        } finally {
            setBusy(false);
        }
    }

    return <>
        <button className={button} onClick={() => {
            setReview(false); setNotice(""); setError(""); setChosen(new Set());
            setClear(false); setInput(""); setOnlyMissing(missing > 0); setSearch("");
            dialog.current?.showModal();
        }}>Assign batches{missing > 0 && <span className="ml-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{missing} unassigned</span>}</button>
        {notice && <span role="status" className="font-semibold text-teal-800">{notice}</span>}
        <dialog ref={dialog} aria-label="Assign graduation batches" onCancel={e => { if (busy) e.preventDefault(); }}
            className="m-auto max-h-[92dvh] w-[min(94vw,42rem)] rounded-2xl bg-white p-5 text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
            <form onSubmit={submit} className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                    <h2 className="text-xl font-bold">{review ? "Review batch changes" : "Assign graduation batches"}</h2>
                    <button className={button} type="button" disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
                </div>
                {!review && <div className="space-y-3">
                    <p>Enter the last two digits of the graduation year. Students graduating in 2027 belong to Batch 27.</p>
                    <input className={field + " w-full"} type="search" aria-label="Find students for batch assignment"
                        placeholder="Name, USN, branch or batch" value={search} onChange={e => setSearch(e.target.value)} />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label><input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} /> Unassigned only</label>
                        <button type="button" className={button} disabled={!visible.length || visible.length > 500}
                            onClick={() => toggle(visible.map(s => s.id), !all)}>{all ? "Deselect matches" : "Select matches"}</button>
                    </div>
                </div>}
                <div className="max-h-[35dvh] divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
                    {visible.map(s => <label key={s.id} className="flex items-center gap-3 p-3">
                        {!review && <input type="checkbox" checked={chosen.has(s.id)} onChange={e => toggle([s.id], e.target.checked)} />}
                        <span className="min-w-0 flex-1"><strong>{s.full_name}</strong>
                            <span className="block text-xs text-slate-600">{s.usn} · {s.branch || s.department}</span>
                            {!s.graduation_year && s.expected_graduation_year && <span className="block text-xs text-indigo-800">
                                Student expects {batchLabel(s.expected_graduation_year)} ({s.expected_graduation_year})
                            </span>}
                        </span>
                        <span className="text-xs font-semibold">{s.graduation_year ? batchLabel(s.graduation_year) : "Unassigned"}</span>
                    </label>)}
                    {!visible.length && <p className="p-4">No matching students.</p>}
                </div>
                {!review && <div className="flex flex-wrap items-center gap-4">
                    <label className="font-semibold">Batch <input className={field + " w-24"} value={input} disabled={clear} required
                        inputMode="numeric" placeholder="27" maxLength={4} onChange={e => setInput(e.target.value)} /></label>
                    <label><input type="checkbox" checked={clear} onChange={e => setClear(e.target.checked)} /> Clear assignment</label>
                </div>}
                <p className="font-semibold">{selected.length} selected {selected.length > 500 ? "· Limit each update to 500 students" :
                    clear ? "· Remove the graduation batch" : year ? "· " + batchLabel(year) + " · Graduating in " + year : ""}</p>
                {error && <p role="alert" className="text-rose-800">{error}</p>}
                <div className="flex justify-end gap-3">
                    {review && <button disabled={busy} type="button" className={button} onClick={() => setReview(false)}>Back</button>}
                    <button disabled={busy || !selected.length || selected.length > 500}
                        className="rounded-lg bg-indigo-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
                        {busy ? "Saving…" : review ? "Confirm changes" : "Review changes"}
                    </button>
                </div>
            </form>
        </dialog>
    </>;
}
