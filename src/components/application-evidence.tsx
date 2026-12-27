"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isDocumentPath, studentFiles } from "@/lib/student-documents";
import { matchingEmbedding } from "@/lib/matching-embedding";
import { resumeChoices, shareable } from "@/lib/application-evidence";

type Snapshot = {
    company: string; recipient: string; allowed: boolean; path: string | null;
    projects: string[]; selectedResume: string[]; selectedProjects: string[];
    version: string | null; confirmedAt: string | null; indexed: boolean;
};
type Props = { studentId: string; application: string; title: string };
const secondary = "rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-50 disabled:opacity-50";

export function EvidenceButton({ studentId, application, title }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const request = useRef<AbortController | null>(null);
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [choices, setChoices] = useState<string[]>([]);
    const [resume, setResume] = useState<string[]>([]);
    const [projects, setProjects] = useState<string[]>([]);
    const [confirmed, setConfirmed] = useState(false);
    const [writing, setWriting] = useState(false);
    const [progress, setProgress] = useState("");
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const selected = [...resume, ...projects];
    const busy = !!progress;

    useEffect(() => () => request.current?.abort(), []);
    function close() {
        request.current?.abort();
        request.current = null;
        setSnapshot(null);
        setChoices([]);
        setResume([]);
        setProjects([]);
        setConfirmed(false);
        setNotice("");
        setError("");
        setProgress("");
    }
    async function run(action: "read" | "scan" | "save" | "remove") {
        if (request.current || (action === "save" && (!confirmed || !selected.length))) return;
        const controller = new AbortController();
        const { signal } = controller;
        request.current = controller;
        setError("");
        setNotice("");
        setWriting(action === "save" || action === "remove");
        setProgress({read:"Checking sharing settings…",scan:"Opening your saved résumé…",save:"Updating search…",remove:"Removing shared details…"}[action]);
        const timer = window.setTimeout(() => {
            controller.abort();
            setProgress("");
            setError("This took too long. Reopen to check your settings.");
        }, 75000);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            signal.throwIfAborted();
            if (session?.user.id !== studentId) throw Error("Session changed");
            if (action === "scan") {
                const path = snapshot?.path;
                if (!path || !isDocumentPath(path) || !path.startsWith(studentId + "/resume/")) throw Error();
                const { data } = await studentFiles.download(path);
                signal.throwIfAborted();
                if (!data || !data.size || data.size > 5242880 || await data.slice(0,5).text() !== "%PDF-") throw Error();
                const { readResume } = await import("@/lib/read-resume");
                const result = await readResume(data, signal, message => { if (!signal.aborted) setProgress(message); });
                signal.throwIfAborted();
                const items = resumeChoices(result.items);
                setChoices([...new Set([...resume, ...items])]);
                setNotice(items.length ? "Check each suggestion before sharing it." : "No suitable entries found. Use headings such as Skills and Projects in your PDF or add projects to your profile.");
                return;
            }
            const params = action === "save" ? {
                p_recipient: snapshot?.recipient, p_company: snapshot?.company, p_path: snapshot?.path,
                p_resume: resume, p_projects: projects, p_confirm: confirmed,
                p_embedding: await matchingEmbedding(selected.join("\n")),
            } : {};
            signal.throwIfAborted();
            if (action === "save" && (await supabase.auth.getSession()).data.session?.user.id !== studentId) throw Error("Session changed");
            const { data, error: failure } = await supabase.rpc("application_sharing", {
                p_application: application, p_action: action, p_version: snapshot?.version ?? null, ...params,
            }).abortSignal(signal);
            signal.throwIfAborted();
            if (failure || !data) throw Error();
            const current = data as Snapshot;
            setSnapshot(current);
            setChoices(current.selectedResume);
            setResume(current.selectedResume);
            setProjects(current.selectedProjects);
            setConfirmed(false);
            if (action === "remove") setNotice("Withdrawn. New searches will use only your profile skills.");
            if (action === "save") setNotice(current.indexed ? "Shared for keyword and semantic search." : "Shared for keyword search. Confirm again later to retry semantic search.");
        } catch {
            if (!signal.aborted) setError(action === "scan" ? "Could not read this PDF. Check your saved résumé or use a profile project."
                : "Could not update or load your settings. Close and reopen to check this application.");
        } finally {
            window.clearTimeout(timer);
            if (request.current === controller) {
                request.current = null;
                setProgress("");
            }
        }
    }
    function list(labels: string[], values: string[], update: (values: string[]) => void) {
        return labels.filter(shareable).map(label => {
            const checked = values.includes(label);
            const repeated = selected.some(item => item.toLowerCase() === label.toLowerCase());
            return <label key={label} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3 has-checked:border-indigo-400 has-checked:bg-indigo-50">
                <input type="checkbox" checked={checked} disabled={!checked && (selected.length >= 8 || repeated)}
                    className="mt-1 size-4 shrink-0 accent-indigo-600" onChange={() => {
                        setConfirmed(false);
                        setNotice("");
                        update(checked ? values.filter(item => item !== label) : [...values, label]);
                    }} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
            </label>;
        });
    }

    return <>
        <button type="button" className={secondary + " ml-2 mt-2"} onClick={() => {
            dialog.current?.showModal();
            void run("read");
        }}>Manage search evidence</button>
        <dialog ref={dialog} onClose={close} onCancel={event => { if (writing && busy) event.preventDefault(); }}
            aria-label="Manage search evidence" className="m-auto max-h-[90dvh] w-[min(94vw,36rem)] rounded-2xl bg-white p-0 text-sm leading-6 text-slate-700 shadow-xl backdrop:bg-slate-950/45">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-100 bg-white p-4">
                <h3 className="text-lg font-bold text-slate-950">Search evidence</h3>
                <button type="button" className={secondary} disabled={writing && busy} onClick={() => dialog.current?.close()}>Close</button>
            </div>
            <div className="space-y-4 p-5">
                {snapshot && <>
                    <section className="rounded-xl bg-indigo-50 p-3 text-indigo-950">
                        <h4 className="font-bold">{snapshot.company} · {title}</h4>
                        <p>Optional for this application. Share up to eight details with the assigned recruiter to help them find you. Your job match score stays the same.</p>
                        <p className="mt-2 font-semibold">{snapshot.confirmedAt ? "Shared " + new Date(snapshot.confirmedAt).toLocaleDateString("en-IN") : "No extra details shared"}</p>
                    </section>
                    {snapshot.allowed ? <fieldset className="min-w-0 space-y-3" disabled={busy}>
                        <h4 className="font-bold text-slate-950">Saved résumé</h4>
                        <p>Read the PDF on this device to find skills, projects, internships and certificates. Leave out contact and sensitive details.</p>
                        {snapshot.path ? <button type="button" className={secondary} onClick={() => run("scan")}>Read saved résumé</button> : <p>Save a résumé in your profile first.</p>}
                        {list(choices, resume, setResume)}
                        <h4 className="font-bold text-slate-950">Profile projects</h4>
                        {!snapshot.projects.some(shareable) && <p>Add a project without links or contact details in Edit Profile.</p>}
                        {list(snapshot.projects, projects, setProjects)}
                        <p className="text-xs leading-5">Changing a shared résumé or project list clears this selection. Withdrawing stops future searches from using it. Existing access to your résumé is unchanged.</p>
                        <label className="flex gap-3 font-medium">
                            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-indigo-600" disabled={!selected.length} checked={confirmed}
                                onChange={event => setConfirmed(event.target.checked)} />
                            I confirm these details are accurate and agree to share the selected text with this recruiter and Gemini for search.
                        </label>
                        <button type="button" disabled={!confirmed || !selected.length} onClick={() => run("save")}
                            className="w-full rounded-xl bg-indigo-700 p-3 font-bold text-white disabled:opacity-50">Confirm and share ({selected.length}/8)</button>
                    </fieldset> : <p>Sharing is unavailable for this drive.</p>}
                    {snapshot.version && <button type="button" className="font-bold text-rose-700 underline" disabled={busy} onClick={() => run("remove")}>Withdraw shared details</button>}
                </>}
                <p role="status" className="font-medium text-indigo-800">{progress || notice}</p>
                {error && <p role="alert" className="text-rose-800">{error}</p>}
            </div>
        </dialog>
    </>;
}
