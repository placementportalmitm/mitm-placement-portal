"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, FileUp, LoaderCircle, X } from "lucide-react";
import { isDocumentPath, studentFiles } from "@/lib/student-documents";
import { parseProfileLink } from "@/lib/professional-profile";
import { skillKey } from "@/lib/skill-matching";
import {
    alreadyListed, currentValue, draftFromForm, labels, mergeResume, type Draft, type Suggestion,
} from "@/lib/resume-import";
import { DocumentDownload } from "./student-document";

const rules = { skillKey, parseProfileLink };
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50";
const fieldClass = "w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-950";
type Row = Suggestion & { selected: boolean; id: number };
type Review = { draft: Draft; rows: Row[]; scanned: boolean };

export function ResumeImport({ owner, path, saving, apply }: {
    owner?: string; path?: string | null; saving: boolean; apply: (draft: Draft) => void;
}) {
    const file = useRef<HTMLInputElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const request = useRef<AbortController | null>(null);
    const [review, setReview] = useState<Review | null>(null);
    const [progress, setProgress] = useState("");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [filename, setFilename] = useState("");
    const [attach, setAttach] = useState(false);
    const saved = owner && path && isDocumentPath(path) && path.startsWith(owner + "/resume/") ? path : null;
    const selected = review?.rows.filter(row => row.selected) ?? [];

    useEffect(() => () => request.current?.abort(), []);

    function close() {
        request.current?.abort();
        request.current = null;
        dialog.current?.close();
        setReview(null);
        setProgress("");
        setError("");
    }

    async function read(source?: File) {
        if (saving || request.current || (!source && !saved)) return;
        const controller = new AbortController();
        const { signal } = controller;
        request.current = controller;
        setNotice("");
        setError("");
        setProgress(source ? "Opening PDF" : "Opening your private résumé");
        dialog.current?.showModal();
        const timer = window.setTimeout(() => {
            controller.abort();
            setProgress("");
            setError("Reading took too long. Try a smaller, text-based PDF or enter your details manually.");
        }, 75000);
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
        try {
            const data = source ?? (await studentFiles.download(saved!)).data;
            signal.throwIfAborted();
            if (!data || !data.size || data.size > 5242880 || await data.slice(0, 5).text() !== "%PDF-") {
                throw new RangeError("Choose a valid PDF up to 5 MB, or check the saved file in your profile.");
            }
            signal.throwIfAborted();
            if (source) setFilename(source.name);
            const { readResume } = await import("@/lib/read-resume");
            const result = await readResume(data, signal, message => { if (!signal.aborted) setProgress(message); });
            signal.throwIfAborted();
            const draft = draftFromForm(new FormData(document.querySelector<HTMLFormElement>("#student-edit")!));
            const rows: Row[] = [];
            for (const item of result.items) {
                if (alreadyListed(draft, item, rules)) continue;
                if (item.field === "skills" && rows.some(row => row.field === "skills" && skillKey(row.value) === skillKey(item.value))) continue;
                if (item.field === "github_url" || item.field === "linkedin_url" || item.field === "portfolio_url") {
                    try { parseProfileLink(item.field, item.value); } catch { continue; }
                }
                rows.push({ ...item, id: rows.length, selected: false });
            }
            setReview({ draft, rows, scanned: result.scanned });
        } catch (cause) {
            if (!signal.aborted) setError(cause instanceof RangeError ? cause.message :
                "Couldn’t read this résumé. Try an unlocked, text-based PDF or enter the details manually.");
        } finally {
            clearTimeout(timer);
            if (!signal.aborted) setProgress("");
        }
    }

    function edit(id: number, change: Partial<Pick<Row, "value" | "description" | "selected">>) {
        setError("");
        setReview(previous => previous && ({ ...previous, rows: previous.rows.map(row =>
            row.id === id ? { ...row, ...change } : row) }));
    }

    function confirm() {
        if (!review || !selected.length || saving) return;
        try {
            const updated = mergeResume(review.draft, selected, rules);
            apply(updated);
            close();
            setNotice("Selected details added to your draft. Review them below, then choose Save profile.");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Check the selected details.");
        }
    }

    return <section aria-labelledby="resume-import-heading" className="mb-8 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-sky-50 p-4 sm:p-5">
        <div className="flex gap-3">
            <FileText className="mt-0.5 shrink-0 text-indigo-600" size={22} aria-hidden/>
            <div>
                <h3 id="resume-import-heading" className="font-semibold text-slate-950">Import from résumé</h3>
                <p className="mt-1 text-sm leading-5 text-slate-600">Choose a PDF to preview details on this device. Only the fields you confirm are added to your draft.</p>
            </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
            <input hidden type="file" accept=".pdf,application/pdf" aria-label="Résumé" ref={file} form="student-edit"
                name={attach && filename ? "resume_url" : undefined} disabled={saving}
                onChange={event => {
                    setAttach(false);
                    setFilename("");
                    const source = event.target.files?.[0];
                    if (source) void read(source);
                }}/>
            <button type="button" className={primary} disabled={saving} onClick={() => file.current?.click()}>
                <FileUp size={16} aria-hidden/>Choose PDF
            </button>
            {saved && <button type="button" disabled={saving} className={secondary} onClick={() => void read()}>Use saved résumé</button>}
            <span className="text-xs text-slate-600">Up to 5 MB · 10 pages for import</span>
        </div>
        {saved && <DocumentDownload field="resume_url" path={saved}/>}
        {filename && <div className="mt-3 rounded-xl border border-indigo-100 bg-white p-3 text-sm">
            <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate font-medium">{filename}</span>
                <button type="button" className="font-medium text-indigo-700" disabled={saving} onClick={() => void read(file.current?.files?.[0])}>Review again</button>
                <button type="button" className="p-1" disabled={saving} aria-label="Clear PDF selection" onClick={() => {
                    if (file.current) file.current.value = "";
                    setFilename(""); setAttach(false);
                }}><X size={17}/></button>
            </div>
            <label className="mt-2 flex cursor-pointer items-start gap-2">
                <input type="checkbox" checked={attach} disabled={saving} className="mt-0.5 size-4 shrink-0 accent-indigo-600"
                    onChange={e => setAttach(e.target.checked)}/>
                {saved ? "Replace my saved résumé with this PDF when I save my profile" : "Upload this PDF as my résumé when I save my profile"}
            </label>
        </div>}
        <p className="mt-3 text-xs leading-5 text-slate-600">{attach ?
            "Approved recruiters can open your saved résumé for drives you apply to." :
            "Choosing a file does not upload it. To attach a new résumé, tick the upload or replacement box after choosing a PDF."}</p>
        {notice && <p role="status" className="mt-3 text-sm font-medium text-emerald-800">{notice}</p>}

        <dialog ref={dialog} aria-labelledby="review-resume-title" onCancel={e => { e.preventDefault(); close(); }}
            className="m-auto w-[min(94vw,40rem)] max-w-none rounded-3xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50">
            <div className="flex max-h-[88dvh] flex-col">
                <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
                    <h2 id="review-resume-title" className="text-xl font-semibold">Review résumé details</h2>
                    <button type="button" aria-label="Close review" onClick={close} className="rounded-full bg-slate-100 p-2"><X size={18}/></button>
                </header>
                <div className="min-h-0 overflow-y-auto overscroll-contain p-5">
                    {progress && <p role="status" className="flex items-center gap-3 text-sm text-indigo-800">
                        <LoaderCircle className="motion-safe:animate-spin" size={20}/>{progress}…
                    </p>}
                    {review && (review.rows.length ? <>
                        <p className="text-sm leading-6 text-slate-600">Tick each detail you want to use. You can edit it here. Lists are combined with your draft. Academic records stay unchanged.</p>
                        {review.scanned && <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Text recognition was used. Check spelling and numbers carefully.</p>}
                        {Object.entries(labels).map(([field, label]) => {
                            const entries = review.rows.filter(row => row.field === field);
                            if (!entries.length) return null;
                            const replaces = field === "fullName" || field === "phone" || field.endsWith("_url");
                            const previous = replaces && currentValue(review.draft, entries[0].field);
                            return <fieldset key={field} className="mt-5 min-w-0 space-y-2">
                                <legend className="mb-1 font-semibold">{label}</legend>
                                {previous && <p className="text-xs text-amber-800 [overflow-wrap:anywhere]">Replaces your current value · {previous}</p>}
                                {entries.map(row => <div key={row.id} className={"rounded-xl border p-3 " + (row.selected ? "border-indigo-300 bg-indigo-50" : "border-slate-200")}>
                                    <label className="flex cursor-pointer items-start gap-3 text-sm">
                                        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-indigo-600" checked={row.selected}
                                            onChange={e => edit(row.id, {selected:e.target.checked})}/>
                                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{row.value || label}</span>
                                        <span className="shrink-0 text-xs text-slate-500">p. {row.page}</span>
                                    </label>
                                    {row.selected ? <div className="mt-2 space-y-2">
                                        <input className={fieldClass} aria-label={"Edit " + label} value={row.value}
                                            onChange={e => edit(row.id, {value:e.target.value})}/>
                                        {row.description !== undefined && <textarea className={fieldClass} aria-label={label + " description"}
                                            maxLength={600} rows={2} value={row.description} onChange={e => edit(row.id, {description:e.target.value})}/>}
                                    </div> : row.description && <p className="ml-7 mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">{row.description}</p>}
                                </div>)}
                            </fieldset>;
                        })}
                    </> : <p className="text-sm text-slate-700">No new details found. Your draft may already match. Try a PDF with clear section headings or enter details manually.</p>)}
                </div>
                {error && <p role="alert" className="px-5 pb-3 text-sm text-red-700">{error}</p>}
                <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 p-4">
                    <button type="button" className={secondary} onClick={close}>Cancel</button>
                    {!!review?.rows.length && <button type="button" className={primary} disabled={!selected.length || saving} onClick={confirm}>
                        Add to draft ({selected.length})
                    </button>}
                </footer>
            </div>
        </dialog>
    </section>;
}
