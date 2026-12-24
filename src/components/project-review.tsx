"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ProjectReport, SignedReview } from "@/lib/github-project";
import { supabase } from "@/lib/supabase";

type Props = { application?: string; title: string; recruiter?: boolean };
type Snapshot = {
    report: ProjectReport | null; version: string | null; sharedAt: string | null;
    company: string | null; recipient: string | null;
};
type Preview = { report: ProjectReport; signed: SignedReview | null };
const button = "rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const primary = button + " bg-indigo-700 text-white enabled:hover:bg-indigo-800";
const secondary = button + " border border-indigo-200 bg-indigo-50 text-indigo-800 enabled:hover:bg-indigo-100";
const time = (date: string) => new Date(date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

async function request<T>(body: object, signal: AbortSignal): Promise<T> {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error("Sign in again to view projects.");
    const response = await fetch("/api/project-review", {
        method: "POST", signal, cache: "no-store", body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load the review.");
    return result;
}

function ProjectEvidence({ report }: { report: ProjectReport }) {
    const base = "https://github.com/" + report.repo;
    const link = (path: string) => base + "/blob/" + report.revision + "/" + path.split("/").map(encodeURIComponent).join("/");
    return <article className="space-y-4 [overflow-wrap:anywhere]">
        <div className="rounded-xl bg-slate-900 px-4 py-3 text-white">
            <div className="text-base font-bold">{report.repo}</div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-200">
                <a target="_blank" rel="noreferrer" className="font-mono text-indigo-200 underline" href={base + "/tree/" + report.revision}>
                    Revision {report.revision.slice(0, 10)} ↗
                </a>
                <time dateTime={report.generated}>{time(report.generated)}</time>
            </div>
        </div>
        <div>
            <h3 className="font-bold text-slate-950">Repository evidence</h3>
            <p className="mb-2 mt-1 text-xs text-slate-600">Open each example at the reviewed revision. File counts exclude common build and dependency folders.</p>
            <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                {report.evidence.map(({ label, path, detail }, i) =>
                    <li key={label} className="grid grid-cols-[auto_1fr] gap-2 px-3 py-2 sm:grid-cols-[auto_1fr_35%] sm:items-center">
                        <span className="rounded bg-indigo-50 px-2 py-1 text-xs font-bold text-indigo-800">{i + 1}</span>
                        <div><strong>{label}</strong><div className="text-xs text-slate-600">{detail}</div></div>
                        <a href={link(path)} target="_blank" rel="noreferrer" className="col-start-2 text-xs font-semibold text-indigo-700 underline sm:col-start-3">{path} ↗</a>
                    </li>)}
            </ol>
        </div>
        {report.discussion ? <section className="space-y-3 rounded-xl bg-indigo-50 p-4 text-indigo-950">
            <h3 className="font-bold">Gemini discussion guide</h3>
            <p className="text-xs text-indigo-900">AI interpretation of the evidence above. Confirm these points in a walkthrough.</p>
            <p>{report.discussion.summary}</p>
            <div><h4 className="font-semibold">What to clarify</h4><p>{report.discussion.gap}</p></div>
            <div><h4 className="font-semibold">Interview questions</h4>
                <ol className="mt-1 list-decimal space-y-2 pl-5">
                    {report.discussion.questions.map(({ question, source }) => <li key={question}>
                        {question} <a href={link(report.evidence[source - 1].path)} target="_blank" rel="noreferrer"
                            className="font-semibold text-indigo-800 underline">Source {source} ↗</a>
                    </li>)}
                </ol>
            </div>
        </section> : <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Gemini feedback unavailable. You can still inspect the linked files.</p>}
        <p className="text-xs leading-5 text-slate-600">For team projects, discuss each person’s contribution separately. The review cannot establish authorship, test results or skill level. It does not affect eligibility or ranking.</p>
    </article>;
}

function ReviewDialog({ application, title, recruiter, close }: Props & { close: () => void }) {
    const heading = useId();
    const dialog = useRef<HTMLDialogElement>(null);
    const controller = useRef<AbortController | null>(null);
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [repo, setRepo] = useState("");
    const [consent, setConsent] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(application ? "Checking access…" : "");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    useEffect(() => {
        const element = dialog.current!;
        element.showModal();
        const task = new AbortController();
        controller.current = task;
        if (application) void request<Snapshot>({ application, action: "read" }, task.signal)
            .then(value => { if (!task.signal.aborted) setSnapshot(value); })
            .catch(e => { if (!task.signal.aborted) setError(e.message); })
            .finally(() => { if (!task.signal.aborted) setBusy(""); });
        return () => { task.abort(); element.close(); };
    }, [application]);

    async function run(action: "preview" | "share" | "remove") {
        const signal = controller.current?.signal;
        if (!signal || busy) return;
        setError("");
        setNotice("");
        setBusy(action === "preview" ? "Reading public evidence and preparing questions…" : "Updating access…");
        try {
            if (action === "preview") {
                setPreview(null);
                const next = await request<Preview>({ action, repo, consent }, signal);
                if (!signal.aborted) setPreview(next);
            } else {
                const next = await request<Snapshot>({ action, application, version: snapshot?.version,
                    ...(action === "share" ? { signed: preview?.signed, recipient: snapshot?.recipient, confirm } : {}) }, signal);
                if (signal.aborted) return;
                setSnapshot(next);
                setPreview(null);
                setConsent(false);
                setRepo("");
                setNotice(action === "remove" ? "Sharing removed for this application." : "Project shared with the assigned recruiter.");
            }
            setConfirm(false);
        } catch (e) {
            if (!signal.aborted) setError(e instanceof Error ? e.message : "Could not finish. Reopen the review.");
        } finally {
            if (!signal.aborted) setBusy("");
        }
    }

    const report = preview?.report ?? snapshot?.report;
    return <dialog ref={dialog} aria-labelledby={heading} onCancel={e => { e.preventDefault(); close(); }}
        className="m-auto max-h-[92dvh] w-[min(94vw,44rem)] overflow-auto rounded-2xl bg-white text-left text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white p-4">
            <div className="min-w-0"><h2 id={heading} className="text-lg font-bold text-slate-950">GitHub project review</h2>
                <p className="break-words text-xs text-slate-600">{title}</p></div>
            <button type="button" onClick={close} className={secondary}>Close</button>
        </header>
        <div className="space-y-4 p-4 sm:p-5 [overflow-wrap:anywhere]">
            {snapshot?.version && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100 p-3">
                <div className="min-w-0 break-words"><p className="font-semibold">{snapshot.recipient ? "Shared project" : "Sharing paused"} · {snapshot.company}</p>
                    <p className="text-xs">{snapshot.report?.repo ?? "This snapshot could not be verified."} {snapshot.sharedAt && " · " + time(snapshot.sharedAt)}</p></div>
                {!recruiter && <button type="button" className="font-semibold text-rose-800 underline" disabled={!!busy}
                    onClick={() => void run("remove")}>Remove sharing</button>}
            </div>}
            {recruiter && snapshot && !snapshot.version && <p>This applicant has not shared a project on this drive. Sharing is optional.</p>}
            {!recruiter && <form className="space-y-3" onSubmit={e => { e.preventDefault(); void run("preview"); }}>
                <label className="block font-semibold">Public repository
                    <input required maxLength={200} autoComplete="off" spellCheck={false} placeholder="https://github.com/owner/project"
                        disabled={!!busy} value={repo} onChange={e => { setRepo(e.target.value); setPreview(null); setConfirm(false); setConsent(false); setNotice(""); }}
                        className="mt-1 block w-full rounded-lg border border-slate-300 p-2.5 font-normal" />
                </label>
                <label className="flex items-start gap-2 leading-5"><input required type="checkbox" checked={consent} disabled={!!busy}
                    onChange={e => { setConsent(e.target.checked); setConfirm(false); if (!e.target.checked) setPreview(null); }}
                    className="mt-0.5 size-4 shrink-0 accent-indigo-700" />
                    I have permission to review this public project. Recruvia reads the file list and a small README. Gemini receives only technical categories, topic labels and counts.</label>
                <div className="flex flex-wrap items-center gap-3">
                    <button className={primary} disabled={!!busy || !consent || !repo.trim()}>Preview project</button>
                    {preview && <button type="button" className="font-semibold text-indigo-700" disabled={!!busy}
                        onClick={() => { setPreview(null); setConfirm(false); }}>Discard preview</button>}
                </div>
                <p className="text-xs text-slate-600">Previews are private and disappear on close. {application
                    ? "Only the snapshot you choose to share is saved." : "To share a project, open GitHub project under a specific application."}</p>
            </form>}
            <div role="status" className="font-semibold text-indigo-800">{busy || notice}</div>
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">{error}</p>}
            {preview && <p className="font-semibold text-emerald-800">Private preview</p>}
            {report && <ProjectEvidence report={report} />}
            {preview && application && !recruiter && (snapshot?.recipient && preview.signed ?
                <div className="space-y-3 border-t border-slate-200 pt-4">
                    <label className="flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={!!busy}
                        onChange={e => setConfirm(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-indigo-700" />
                        <span>Share this snapshot, repository link and discussion guide with the assigned recruiter at <strong>{snapshot.company}</strong> for this application only.
                        {snapshot.version && " This replaces the existing share."} You can remove access later.</span></label>
                    <button type="button" className={primary} disabled={!!busy || !confirm} onClick={() => void run("share")}>
                        {snapshot.version ? "Replace shared project" : "Share with recruiter"}
                    </button>
                </div> : <p className="text-amber-900">Sharing is unavailable. Your preview stays private.</p>)}
        </div>
    </dialog>;
}

export function ProjectReviewButton(props: Props) {
    const [open, setOpen] = useState(false);
    return <>
        <button type="button" onClick={() => setOpen(true)} className={props.recruiter
            ? "block text-sm font-semibold text-indigo-700 hover:underline" : secondary}>
            {props.recruiter ? "Shared GitHub project" : props.application ? "GitHub project" : "Review a GitHub project"}
        </button>
        {open && <ReviewDialog {...props} close={() => setOpen(false)} />}
    </>;
}
