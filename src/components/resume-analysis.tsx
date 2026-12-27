"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { ResumeReport, Terms } from "@/lib/resume-analysis";
import type { StudentDrive } from "./drive-details";

type Props = { job: StudentDrive; studentId: string; hasResume: boolean; editProfile: () => void; close: () => void };
const secondary = "shrink-0 rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50";
const primary = "w-full rounded-lg bg-indigo-600 px-4 py-3 font-bold text-white hover:bg-indigo-700 disabled:opacity-60";

function Keywords({ title, terms }: { title: string; terms: Terms }) {
    if (!(terms.matched.length + terms.missing.length)) return null;
    return <section className="space-y-3">
        <h3 className="font-bold text-slate-950">{title}</h3>
        {(["matched", "missing"] as const).map(group => {
            const found = group === "matched";
            return <div key={group} className="sm:grid sm:grid-cols-[8rem_1fr] sm:items-start">
                <p className="mb-1 py-1 text-xs font-semibold text-slate-600">{found ? "Found in PDF" : "Missing from PDF"}</p>
                <ul className="flex flex-wrap gap-1.5">
                    {terms[group].map(term => <li key={term} className={"max-w-full rounded-md px-2.5 py-1 text-xs font-semibold " +
                        (found ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900")}>{term}</li>)}
                    {!terms[group].length && <li className="py-1 text-xs text-slate-600">None</li>}
                </ul>
            </div>;
        })}
    </section>;
}

function Report({ report }: { report: ResumeReport }) {
    return <>
        {report.score === null ? <p className="rounded-xl bg-slate-50 p-4 text-slate-800">No score available. This drive has too few identifiable skill requirements. You can still review your résumé basics.</p> :
        <section className="space-y-4 rounded-xl bg-indigo-50 p-4 text-indigo-950">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-bold">Estimated ATS match</h3>
                <p className="whitespace-nowrap"><strong className="text-3xl">{report.score}</strong> / 100</p>
            </div>
            {report.breakdown.map(row => <div key={row.label}>
                <div className="mb-1 flex justify-between gap-3 text-xs font-semibold">
                    <span>{row.label}</span><span className="shrink-0">{row.points} / {row.max}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-indigo-100" aria-hidden="true">
                    <div className="h-full bg-indigo-600" style={{ width: row.points * 100 / row.max + "%" }} />
                </div>
            </div>)}
            <details className="text-xs leading-5">
                <summary className="cursor-pointer font-semibold">How the score works</summary>
                <p className="mt-2">Each keyword counts once in its group. Required skills are worth 60 points and additional skills identified from the posting using a fixed list are worth 20. If only one group is available it gets all 80 points. Each résumé basic earns 5 points. Gemini suggestions do not change your score.</p>
                <p className="mt-1">Wording and text extraction can affect the result. Employers use different screening methods. This estimate has no effect on your application.</p>
            </details>
        </section>}
        {report.required.missing.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 leading-6 text-amber-950">
            <h3 className="font-bold">Where to start</h3>
            <p>We found {report.required.matched.length} of {report.required.matched.length + report.required.missing.length} required skills in the PDF.
                If you’ve used <strong>{report.required.missing[0]}</strong>, describe a project, what you did and how you checked the result. Otherwise, practise it in Skill gap analysis.</p>
        </div>}
        <Keywords title="Required skills" terms={report.required} />
        <Keywords title="Job description keywords" terms={report.keywords} />
        <section className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="font-bold text-slate-950">Résumé basics</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
                {report.checks.map(check => <li key={check.label} className="rounded-lg bg-slate-50 p-3 text-xs">
                    <span className={"block font-semibold " + (check.found ? "text-emerald-800" : "text-amber-900")}>
                        {check.found ? "✓ Found" : "Check"} · {check.label}
                    </span>
                    {!check.found && <p className="mt-1">{check.tip}</p>}
                </li>)}
            </ul>
        </section>
        {report.extra && <Keywords title="Other phrases in the posting · Unscored" terms={report.extra} />}
        {report.suggestions.length > 0 && <section className="space-y-3">
            <h3 className="font-bold text-slate-950">Gemini suggestions</h3>
            <p className="text-xs leading-5 text-slate-600">Use the examples as templates. Only add skills you can demonstrate and results you can verify.</p>
            {report.suggestions.map((item, index) => <article key={index} className="space-y-2 rounded-xl border border-slate-200 p-4 leading-6">
                <h4 className="font-bold text-slate-950">{index + 1}. {item.title}</h4>
                <p>{item.action}</p>
                <p className="rounded-lg bg-slate-50 p-3"><strong className="block">Example bullet</strong>{item.example}</p>
            </article>)}
        </section>}
    </>;
}

export function ResumeAnalysis({ job, studentId, hasResume, editProfile, close }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const active = useRef<AbortController | null>(null);
    const [report, setReport] = useState<ResumeReport | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        const modal = dialog.current!;
        modal.showModal();
        return () => { active.current?.abort(); modal.close(); };
    }, []);

    async function analyze() {
        if (active.current) return;
        const controller = new AbortController();
        active.current = controller;
        setBusy(true);
        setError("");
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session || session.user.id !== studentId) {
                setError("Sign in again to review your résumé.");
                return;
            }
            const response = await fetch("/api/resume-analysis", {
                method: "POST", headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
                body: JSON.stringify({ job: job.id }), cache: "no-store",
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55000)]),
            });
            const data = await response.json();
            if (!response.ok || !data.report) setError(data.error || "Review unavailable. Please retry.");
            else setReport(data.report);
        } catch {
            setError("Could not complete the review. Please retry.");
        } finally {
            active.current = null;
            setBusy(false);
            dialog.current?.scrollTo(0, 0);
        }
    }

    return <dialog ref={dialog} aria-labelledby="resume-title" onCancel={e => { e.preventDefault(); close(); }}
        className="m-auto max-h-[92dvh] w-[94vw] max-w-2xl rounded-2xl bg-white text-left text-sm text-slate-700 shadow-xl backdrop:bg-slate-950/50 [overflow-wrap:anywhere]">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white p-5 sm:px-7">
            <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">Private review</p>
                <h2 id="resume-title" className="mt-1 text-xl font-bold text-slate-950">Résumé ATS check</h2>
                <p className="mt-1 text-slate-600">{[job.company_name, job.title].filter(Boolean).join(" · ")}</p>
            </div>
            <button className={secondary} onClick={close}>Close</button>
        </header>
        <div className="space-y-5 p-5 sm:p-7">
            {!hasResume ? <>
                <h3 className="text-base font-bold text-slate-950">Add your résumé to get started</h3>
                <p>Upload and save a PDF under Edit Profile, or generate and save one from your student dashboard. Then return to this drive.</p>
                <button className={primary} onClick={editProfile}>Edit profile</button>
            </> : report ? <>
                {!report.suggestions.length && <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-amber-950">
                    <p role="status">Gemini suggestions are unavailable. Your keyword and section checks are ready.</p>
                    <button className={secondary} disabled={busy} onClick={analyze}>{busy ? "Checking again…" : "Retry suggestions"}</button>
                    {error && <p role="alert">{error}</p>}
                </div>}
                <Report report={report} />
                <p className="text-xs text-slate-600">Only you see this review. Closing it clears the results.</p>
                <button className={secondary} onClick={editProfile}>Update résumé in profile</button>
            </> : <>
                <div className="space-y-2 rounded-xl bg-indigo-50 p-4 leading-6 text-indigo-950">
                    <h3 className="font-bold">Compare your saved PDF with this job</h3>
                    <p>Check your skill coverage and résumé sections. Gemini can suggest three improvements. Your estimate is independent of its suggestions.</p>
                </div>
                <p className="leading-6">Use an unlocked PDF with selectable text on every page, up to 10 pages and 5 MB.</p>
                <p className="text-xs leading-5 text-slate-600">Recruvia reads your PDF privately. Gemini receives job details, matching terms and section checks. Your PDF and the extracted document text stay out of the request. The review is temporary and does not affect applications.</p>
                {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
                <button className={primary} disabled={busy} onClick={analyze}>
                    {busy ? "Reviewing résumé…" : error ? "Retry analysis" : "Analyze résumé"}
                </button>
                {busy && <p role="status" className="text-center text-xs text-slate-600">Checking the saved PDF and comparing it with the role…</p>}
                {error && <button className={secondary} onClick={editProfile}>Edit profile</button>}
            </>}
        </div>
    </dialog>;
}
