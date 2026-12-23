"use client";

import { useEffect, useRef, useState } from "react";
import { cards, comparison, formatMark, titles, type Card } from "@/lib/academic-ocr";
import type { Scan } from "@/lib/scan-marks-cards";
import type { StudentDocuments } from "@/lib/student-documents";
import { supabase } from "@/lib/supabase";
import { DocumentDownload } from "./student-document";

export interface AcademicRecord extends Omit<StudentDocuments, "resume_url"> {
    id: string;
    full_name: string;
    usn: string;
    branch: string | null;
    department: string;
    active_backlogs: number;
    tenth_percentage: number | null;
    twelfth_percentage: number | null;
    cgpa: number;
    academic_verified_at: string | null;
    marks_review_id: string | null;
}

type Previous = {
    verified: boolean;
    date: string;
    note: string | null;
    results: Record<Card, { value: number | null; status: string }>;
};
type ReviewProps = {
    student: AcademicRecord;
    close: () => void;
    refresh: (message: string) => void;
};

function Preview({ file, label }: { file: Blob; label: string }) {
    const image = useRef<HTMLImageElement>(null);
    useEffect(() => {
        const url = URL.createObjectURL(file);
        if (image.current) image.current.src = url;
        return () => URL.revokeObjectURL(url);
    }, [file]);
    // The temporary URL never leaves the browser or passes through an image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt={label} ref={image} className="w-full rounded-lg border border-slate-200" />;
}

export function MarksReview({ student, close, refresh }: ReviewProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [scans, setScans] = useState<Partial<Record<Card, Scan>>>({});
    const [progress, setProgress] = useState("Preparing review…");
    const [attempt, setAttempt] = useState(0);
    const [confirmed, setConfirmed] = useState(false);
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [previous, setPrevious] = useState<Previous | null>(null);
    const [preview, setPreview] = useState<{ kind: Card; page: number } | null>(null);
    const branch = student.branch?.trim() || student.department?.trim() || null;
    const marks = { tenth: student.tenth_percentage, twelfth: student.twelfth_percentage, degree: student.cgpa };
    const canVerify = !!branch && !!student.usn.trim() && student.active_backlogs != null
        && cards.every(k => marks[k] != null && student[`${k}_marks_url`]);
    const exceptions = cards.filter(k => scans[k] && comparison(scans[k], marks[k]) !== "Matches");
    const ready = !saving && !progress && cards.every(k => !!scans[k]);
    const explained = note.trim().length >= 8;
    const pages = preview ? scans[preview.kind]?.previews : null;

    useEffect(() => {
        const element = dialog.current!;
        element.showModal();
        let active = true;
        if (student.marks_review_id) void supabase.rpc("current_marks_review", { p_student_id: student.id })
            .then(({ data, error }) => {
                if (active && !error) setPrevious(data);
                if (active && error) setError("Could not load the last review.");
            });
        return () => { active = false; element.close(); };
    }, [student]);

    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        const fallback = () => {
            if (signal.aborted) return;
            controller.abort();
            setScans(current => {
                const next = { ...current };
                for (const kind of cards) next[kind] ??= {
                    method: student[`${kind}_marks_url`] ? "manual" : "missing",
                    value: null, detail: "Scan unavailable. Check the PDF.", previews: [],
                };
                return next;
            });
            setProgress("");
        };
        const timer = window.setTimeout(fallback, 120000);
        void import("@/lib/scan-marks-cards").then(({ scanCards }) =>
            scanCards(student, signal, message => { if (!signal.aborted) setProgress(message); },
                (kind, scan) => { if (!signal.aborted) setScans(current => ({ ...current, [kind]: scan })); }))
            .then(() => { if (!signal.aborted) setProgress(""); })
            .catch(fallback).finally(() => window.clearTimeout(timer));
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [student, attempt]);

    async function decide(verify: boolean) {
        if (!ready || (verify && (!confirmed || !canVerify)) || ((!verify || exceptions.length) && !explained)) return;
        setSaving(true);
        setError("");
        try {
            const { error } = await supabase.rpc("review_marks_cards", {
                p_student_id: student.id, p_verify: verify, p_note: note.trim() || null,
                p_snapshot: {
                    ...marks, usn: student.usn, branch, backlogs: student.active_backlogs,
                    tenthFile: student.tenth_marks_url, twelfthFile: student.twelfth_marks_url,
                    degreeFile: student.degree_marks_url, reviewId: student.marks_review_id, verifiedAt: student.academic_verified_at,
                },
                p_readings: Object.fromEntries(cards.map(k => [k, { value: scans[k]!.value, method: scans[k]!.method }])),
            });
            if (error?.code === "PJV03") return refresh(error.message);
            if (error) setError(error.message);
            else refresh((verify ? "Academics verified for " : "Correction requested from ") + student.full_name + ".");
        } catch {
            setError("Could not confirm the decision. Refresh the directory before trying again.");
        } finally {
            setSaving(false);
        }
    }

    return (
        <dialog ref={dialog} aria-labelledby="marks-title" onCancel={e => { e.preventDefault(); if (!saving) close(); }}
            className="m-auto max-h-[92dvh] w-[min(94vw,52rem)] overflow-auto rounded-2xl bg-white text-sm text-slate-800 shadow-2xl backdrop:bg-slate-950/50">
            <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
                <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-indigo-700">Academic verification</p>
                    <h2 id="marks-title" className="mt-1 text-xl font-bold">{student.full_name} · {student.usn}</h2>
                    <p className="text-slate-600">{branch || "Branch missing"} · Active backlogs {student.active_backlogs}</p>
                </div>
                <button type="button" onClick={close} disabled={saving} className="rounded-lg bg-slate-100 px-3 py-2 font-semibold">Close</button>
            </header>
            <div className="space-y-4 p-5">
                {previous && <details className="rounded-lg bg-slate-100 px-3 py-2" open={!previous.verified}>
                    <summary className="cursor-pointer font-semibold">{previous.verified ? "Verified" : "Correction requested"} · {new Date(previous.date).toLocaleString("en-IN")}</summary>
                    {cards.map(k => <p key={k}>{titles[k]} · {formatMark(k, previous.results[k].value)} · {previous.results[k].status}</p>)}
                    {previous.note && <p className="break-words">{previous.note}</p>}
                </details>}
                <div className="flex items-center justify-between gap-3">
                    <p role="status" className="font-semibold text-indigo-800">{progress || (exceptions.length
                        ? (exceptions.length === 1 ? "1 card needs attention" : exceptions.length + " cards need attention") : "All three readings match")}</p>
                    <button type="button" disabled={!!progress || saving} className="font-semibold text-indigo-700 disabled:text-slate-400"
                        onClick={() => { setPreview(null); setScans({}); setConfirmed(false); setProgress("Preparing review…"); setAttempt(a => a + 1); }}>
                        Scan again
                    </button>
                </div>
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                    {cards.map(k => {
                        const scan = scans[k];
                        const status = scan && comparison(scan, marks[k]);
                        const color = status === "Matches" ? "bg-emerald-50 text-emerald-800" :
                            status === "Mismatch" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900";
                        const field = `${k}_marks_url` as const;
                        return <section key={k} className="p-3">
                            <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-4">
                                <h3 className="font-bold">{titles[k]} {k === "degree" ? "CGPA" : "marks"}</h3>
                                <span className={`w-fit rounded-full px-2 py-1 text-xs font-bold sm:order-last ${color}`}>{status ?? "Waiting"}</span>
                                <div><span className="block text-xs text-slate-500">Profile</span>{formatMark(k, marks[k])}</div>
                                <div><span className="block text-xs text-slate-500">Extracted</span>{formatMark(k, scan?.value ?? null)}</div>
                            </div>
                            <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                                {scan && <p className="text-xs text-slate-600">{scan.page && (scan.method === "ocr" ? "OCR" : "PDF text") + " · p. " + scan.page + " · "}{scan.detail}</p>}
                                {scan && scan.previews.length > 0 && <button type="button" className="font-semibold text-indigo-700"
                                    onClick={() => setPreview(preview?.kind === k ? null : { kind: k, page: (scan.page ?? 1) - 1 })}>
                                    {preview?.kind === k ? "Hide" : "View"} {titles[k]} card
                                </button>}
                                <DocumentDownload field={field} path={student[field]} />
                            </div>
                            {preview?.kind === k && pages && pages[preview.page] && <div className="mt-2">
                                {pages.length > 1 && <select aria-label="Card page" value={preview.page} className="mb-2 rounded border p-1"
                                    onChange={e => setPreview({ kind: k, page: Number(e.target.value) })}>
                                    {pages.map((_, i) => <option key={i} value={i}>Page {i + 1} of {pages.length}</option>)}
                                </select>}
                                <Preview file={pages[preview.page]} label={titles[k] + " marks card, page " + (preview.page + 1)} />
                            </div>}
                        </section>;
                    })}
                </div>
                <p className="text-xs text-slate-600">Scans run in this browser. OCR can misread marks. Check each original and request a correction if the profile is wrong. Verification never changes marks.</p>
                <label className="block font-semibold">Review note
                    <textarea rows={2} value={note} maxLength={500} onChange={e => setNote(e.target.value)} disabled={saving}
                        placeholder="Explain any manual check or tell the student what to correct."
                        className="mt-1 block w-full rounded-lg border border-slate-300 p-2 font-normal" />
                    <span className="text-xs font-normal text-slate-600">At least 8 characters for corrections or exceptions. Only correction notes are shared with the student.</span>
                </label>
                {canVerify ? <label className="flex items-start gap-2">
                    <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}
                        disabled={!ready} className="mt-0.5 size-4 shrink-0 accent-indigo-600" />
                    I checked the originals, identity, branch and backlogs. The profile marks are correct.
                </label> : <p className="text-amber-800">Complete academic details and all three marks cards are required to verify.</p>}
                {error && <p role="alert" className="text-red-700">{error}</p>}
                <div className="flex flex-wrap justify-end gap-3">
                    <button type="button" disabled={!ready || !explained} onClick={() => decide(false)}
                        className="rounded-lg border border-amber-700 px-3 py-2 font-bold text-amber-900 disabled:opacity-45">
                        {student.academic_verified_at ? "Revoke and request correction" : "Request correction"}
                    </button>
                    <button type="button" disabled={!ready || !canVerify || !confirmed || (!!exceptions.length && !explained)} onClick={() => decide(true)}
                        className="rounded-lg bg-indigo-600 px-4 py-2 font-bold text-white disabled:opacity-45">Verify academics</button>
                </div>
            </div>
        </dialog>
    );
}
