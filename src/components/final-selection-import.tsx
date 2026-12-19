import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime, fromCampusInput, stageNames } from "@/lib/application-history";
import { offerDeadlineDefault, pdfPayload } from "@/lib/placement-offers";
import { batchLimit, matchSelections, type SelectionRow, type ApplicantMatch } from "@/lib/selection-import";
import type { ManagedDrive } from "@/lib/drive-management";

type Props = {
    job: ManagedDrive;
    recruiter: { full_name: string; company_name: string; designation: string };
    onIssued: (count: number) => void;
    onClose: () => void;
};

type Letter = { applicant: ApplicantMatch; file: Blob };
type Review = { ctc: number; expires: string; letters: Letter[] };

const primary = "rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-semibold hover:bg-slate-50 disabled:opacity-50";

function LetterLink({ file, applicant }: Letter) {
    const link = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        const url = URL.createObjectURL(file);
        if (link.current) link.current.href = url;
        return () => URL.revokeObjectURL(url);
    }, [file]);
    return <a ref={link} target="_blank" rel="noopener noreferrer" aria-label={"View PDF for " + applicant.usn}
        className="font-semibold text-indigo-700 underline">View PDF</a>;
}

export function FinalSelectionImport({ job, recruiter, onIssued, onClose }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [revision] = useState(job.revision);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [filename, setFilename] = useState("");
    const [rows, setRows] = useState<SelectionRow[]>([]);
    const [preview, setPreview] = useState<ReturnType<typeof matchSelections>>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [ctc, setCtc] = useState(String(job.ctc_lpa));
    const [deadline, setDeadline] = useState(() => offerDeadlineDefault(Date.now()));
    const [review, setReview] = useState<Review | null>(null);
    const stale = job.revision !== revision || !!job.cancelled_at;

    useEffect(() => {
        const modal = dialog.current!;
        modal.showModal();
        return () => modal.close();
    }, []);

    const ready = preview.flatMap(row => row.match && !row.problem ? [row.match] : []);
    const chosen = ready.filter(row => selected.has(row.usn));

    async function checkFile(file?: File) {
        setError("");
        setBusy("Checking applicants…");
        setSelected(new Set());
        setReview(null);
        setPreview([]);
        if (file) {
            setFilename(file.name);
            setRows([]);
        }
        try {
            const input = file ? await (await import("@/lib/selection-file")).readSelectionFile(file) : rows;
            setRows(input);
            const usns = input.filter(r => !r.error).map(r => r.usn);
            let matches: ApplicantMatch[] = [];
            if (usns.length) {
                const { data, error } = await supabase.rpc("preview_final_selection", {
                    p_job_id: job.id, p_revision: revision, p_usns: usns,
                });
                if (error || !Array.isArray(data)) return setError(error?.message || "Could not check applicants. Recheck the list.");
                matches = data;
            }
            setPreview(matchSelections(input, matches));
        } catch (e) {
            setError(e instanceof Error ? e.message : "Could not check this file.");
        } finally {
            setBusy("");
        }
    }

    async function prepare() {
        if (busy || stale || !chosen.length || chosen.length > batchLimit) return;
        const expires = fromCampusInput(deadline);
        if (!expires || Date.parse(expires) <= Date.now()) return setError("Choose a future deadline in IST.");
        if (!/^\d+(\.\d{1,2})?$/.test(ctc) || Number(ctc) < 0.01 || Number(ctc) > 999.99) {
            return setError("Enter a CTC between 0.01 and 999.99 LPA with up to two decimal places.");
        }
        setError("");
        setBusy("Preparing letters…");
        try {
            const { generateOfferLetter } = await import("@/lib/offer-letter");
            const prepared = new Date().toISOString();
            const letters: Letter[] = [];
            for (const applicant of chosen) {
                setBusy("Preparing letter " + (letters.length + 1) + " of " + chosen.length + "…");
                const file = await generateOfferLetter({
                    company: recruiter.company_name, recruiter: recruiter.full_name, designation: recruiter.designation,
                    candidate: applicant.full_name, usn: applicant.usn, title: job.title, tier: job.tier,
                    ctc: Number(ctc), location: job.location ?? "", joining: "", notes: "", deadline: expires, prepared,
                });
                letters.push({ applicant, file: file.slice(0, file.size, "application/pdf") });
            }
            setReview({ ctc: Number(ctc), expires, letters });
            dialog.current?.scrollTo(0, 0);
        } catch {
            setError("Could not generate the letters. No offers were issued.");
        } finally {
            setBusy("");
        }
    }

    async function issue() {
        if (!review || busy || stale) return;
        if (Date.parse(review.expires) <= Date.now()) return setError("The deadline has passed. Go back to edit it.");
        setBusy("Issuing offers…");
        setError("");
        try {
            const payload = await Promise.all(review.letters.map(async ({ applicant, file }) => ({
                ...applicant, pdf: await pdfPayload(file),
            })));
            const { error, data } = await supabase.rpc("issue_final_selection", {
                p_job_id: job.id, p_revision: revision, p_ctc: review.ctc, p_expires_at: review.expires, p_rows: payload,
            });
            if (error?.code) {
                setError(error.message + " No offers issued. Recheck the list before trying again.");
            } else if (!error && data === payload.length) {
                onIssued(data);
                return;
            } else {
                setError("Could not confirm issuance. Check Offer history before trying again.");
            }
        } catch {
            setError("Could not confirm issuance. Check Offer history before trying again.");
        } finally {
            setBusy("");
        }
        setReview(null);
        setPreview([]);
        setSelected(new Set());
    }

    return (
        <dialog ref={dialog} aria-labelledby="selection-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
            className="m-auto max-h-[94dvh] w-[min(95vw,56rem)] max-w-none rounded-2xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
            <div className="space-y-5 p-5 sm:p-7">
                <header className="flex items-start justify-between gap-4">
                    <div>
                        <p className="font-semibold text-indigo-700">{recruiter.company_name} · {job.title}</p>
                        <h2 id="selection-title" className="mt-1 text-2xl font-bold text-slate-950">
                            {review ? "Review offer letters" : "Import final selection list"}
                        </h2>
                    </div>
                    <button type="button" disabled={!!busy} className={secondary} onClick={onClose}>Close</button>
                </header>
                {stale && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">This drive changed. Close the preview and refresh applicants.</p>}
                {review ? (
                    <>
                        <div className="rounded-xl bg-indigo-50 p-4">
                            <p className="font-bold text-indigo-950">{review.ctc.toFixed(2)} LPA · Respond by {formatStageTime(review.expires)}</p>
                            <p className="mt-1">{review.letters.length} of {rows.length} rows selected. Check each PDF before issuing offers.</p>
                        </div>
                        <ul className="max-h-[36dvh] divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200">
                            {review.letters.map(letter => (
                                <li key={letter.applicant.usn} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                                    <span><strong>{letter.applicant.full_name}</strong> · {letter.applicant.usn}</span>
                                    <LetterLink {...letter} />
                                </li>
                            ))}
                        </ul>
                        <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
                            Each offer immediately locks further applications and offers. Decline or expiry releases the lock.
                            Acceptance makes the placement final. If any selection fails, the whole batch is cancelled.
                        </p>
                    </>
                ) : (
                    <>
                        <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
                            <p>Choose a CSV or single-sheet Excel (.xlsx) file with one <strong>USN</strong> column.
                                {" "}Only USNs are checked against this drive. The file stays on this device.</p>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <label className="flex min-w-0 items-center gap-3">
                                    <input aria-label="Final selection file" type="file" accept=".csv,.xlsx" disabled={!!busy || stale}
                                        className="peer sr-only" onChange={event => {
                                            const file = event.target.files?.[0];
                                            event.target.value = "";
                                            if (file) void checkFile(file);
                                        }} />
                                    <span className="shrink-0 cursor-pointer rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-900 peer-focus-visible:ring-offset-2">
                                        Choose file
                                    </span>
                                    <span className="truncate" title={filename}>{filename || "No file chosen"}</span>
                                </label>
                                <a className="font-semibold text-indigo-700 underline" href="data:text/csv;charset=utf-8,USN%0D%0A" download="Recruvia-final-selection.csv">CSV template</a>
                            </div>
                            <p className="text-xs text-slate-600">Up to 2 MB and 1,000 rows. Select up to {batchLimit} students per batch. All copies of a duplicate USN are excluded.</p>
                        </div>
                        {preview.length > 0 && (
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap gap-2 font-semibold">
                                        <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-800">{ready.length} eligible</span>
                                        <span className="rounded-full bg-amber-50 px-3 py-1 text-amber-900">{preview.length - ready.length} excluded</span>
                                        <span className="rounded-full bg-indigo-50 px-3 py-1 text-indigo-800">{selected.size} selected</span>
                                    </div>
                                    {ready.length > 0 && <button type="button" disabled={!!busy || stale}
                                        onClick={() => setSelected(new Set(selected.size ? [] : ready.slice(0, batchLimit).map(r => r.usn)))}
                                        className="font-semibold text-indigo-700 hover:underline">
                                        {selected.size ? "Clear selection" : ready.length > batchLimit ? "Select first 100 eligible" : "Select all eligible"}
                                    </button>}
                                </div>
                                <div className="max-h-[34dvh] overflow-auto rounded-xl border border-slate-200">
                                    <table className="w-full text-left text-sm">
                                        <thead className="sticky top-0 bg-slate-100 text-xs uppercase tracking-wide text-slate-600">
                                            <tr>
                                                <th className="px-3 py-2.5">Row</th>
                                                <th className="px-3 py-2.5">USN<span className="sm:hidden"> / Applicant</span></th>
                                                {["Applicant", "Stage", "Check"].map(name =>
                                                    <th key={name} className="hidden px-3 py-2.5 sm:table-cell">{name}</th>)}
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {preview.map(({ number, usn, match, problem }) => (
                                                <tr key={number} className={selected.has(usn) ? "bg-indigo-50/50" : ""}>
                                                    <td className="whitespace-nowrap px-3 py-3 text-slate-500">
                                                        <input type="checkbox" className="mr-2 size-4 align-middle accent-indigo-600"
                                                            aria-label={"Select row " + number + " " + usn} checked={selected.has(usn)}
                                                            disabled={!!busy || stale || !!problem || (!selected.has(usn) && selected.size >= batchLimit)}
                                                            onChange={() => {
                                                                const next = new Set(selected);
                                                                if (next.has(usn)) next.delete(usn); else next.add(usn);
                                                                setSelected(next);
                                                            }} />
                                                        {number}
                                                    </td>
                                                    <td className="px-3 py-2 [overflow-wrap:anywhere]">
                                                        <span className="font-mono">{usn || "—"}</span>
                                                        <div className="sm:hidden">
                                                            {match && <p>{match.full_name} · {stageNames[match.status]}</p>}
                                                            <p className={problem ? "font-semibold text-amber-800" : "font-semibold text-emerald-700"}>{problem || "Eligible"}</p>
                                                        </div>
                                                    </td>
                                                    <td className="hidden px-3 py-2 font-medium sm:table-cell">{match?.full_name || "—"}</td>
                                                    <td className="hidden px-3 py-2 text-slate-600 sm:table-cell">{match ? stageNames[match.status] : "—"}</td>
                                                    <td className={"hidden px-3 py-2 font-semibold sm:table-cell " + (problem ? "text-amber-800" : "text-emerald-700")}>{problem || "Eligible"}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                {ready.length > 0 && <div className="grid gap-3 pt-1 sm:grid-cols-2">
                                    <label className="font-semibold">Offer CTC (LPA)
                                        <input type="number" min="0.01" max="999.99" step="0.01" value={ctc} disabled={!!busy}
                                            onChange={e => setCtc(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 font-normal" />
                                    </label>
                                    <label className="font-semibold">Response deadline (IST)
                                        <input type="datetime-local" value={deadline} disabled={!!busy}
                                            onChange={e => setDeadline(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 font-normal" />
                                    </label>
                                </div>}
                            </div>
                        )}
                    </>
                )}
                {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
                {busy && <p role="status" className="font-semibold text-indigo-800">{busy}</p>}
                {rows.length > 0 && <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                    {review ? <>
                        <button type="button" className={secondary} disabled={!!busy} onClick={() => { setError(""); setReview(null); }}>Back to selections</button>
                        <button type="button" className={primary} disabled={!!busy || stale} onClick={issue}>
                            Confirm and issue {review.letters.length} {review.letters.length === 1 ? "offer" : "offers"}
                        </button>
                    </> : <>
                        <button type="button" className={secondary} disabled={!!busy || stale} onClick={() => void checkFile()}>Recheck list</button>
                        <button type="button" className={primary} disabled={!!busy || stale || !chosen.length} onClick={prepare}>Review letters</button>
                    </>}
                </footer>}
            </div>
        </dialog>
    );
}
