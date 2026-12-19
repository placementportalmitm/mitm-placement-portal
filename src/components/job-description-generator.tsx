import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabase";
import { briefLimits, driveDescription, jobDraft } from "@/lib/job-description";
import { parseSkills } from "@/lib/skill-matching";

type Props = {
    title: string;
    description: string;
    skills: string;
    disabled?: boolean;
    onApply: (description: string, skills: string) => void;
};

type Review = { description: string; responsibilities: string; skills: string };

const field = "mt-1.5 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal leading-6 text-slate-900 focus:outline-indigo-600";
const primary = "rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-semibold hover:bg-slate-50 disabled:opacity-50";

export function JobDescriptionGenerator(props: Props) {
    const [open, setOpen] = useState(false);
    const ready = !!props.title.trim() && props.title.length <= briefLimits.title;
    return <div className="flex flex-wrap items-center gap-3 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm">
        <div className="min-w-0 flex-1 basis-52">
            <p className="font-bold text-indigo-950">Draft a job description</p>
            <p className="mt-1 text-xs font-normal leading-5 text-indigo-900">
                {ready ? "Review the overview, responsibilities and skills before using them." : "Enter a job title of up to 180 characters to get started."}
            </p>
        </div>
        <button type="button" disabled={!ready || props.disabled} onClick={() => setOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 font-semibold text-indigo-700 hover:border-indigo-400 disabled:opacity-50">
            <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4 fill-current">
                <path d="M8 2c.9 5 2 6 7 7-5 1-6.1 2-7 7-1-5-2-6-7-7 5-1 6-2 7-7zm8-2c.5 2.7 1 3.3 4 4-3 .6-3.5 1.3-4 4-.6-2.7-1.2-3.4-4-4 2.8-.7 3.4-1.3 4-4zm-.5 12c.4 2.2 1.1 2.8 3.5 3.5-2.4.6-3.1 1.3-3.5 3.5-.6-2.2-1.2-2.9-3.5-3.5 2.3-.7 2.9-1.3 3.5-3.5z" />
            </svg>
            Generate with Gemini
        </button>
        {open && createPortal(<DraftDialog {...props} close={() => setOpen(false)} />, document.body)}
    </div>;
}

// Keep this dialog outside the publishing form, including on the edit screen.
// No generator action submits the drive or writes to Supabase.
function DraftDialog({ title, description, skills, onApply, close }: Props & { close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const request = useRef<AbortController | null>(null);
    const [experience, setExperience] = useState("");
    const [requirements, setRequirements] = useState("");
    const [review, setReview] = useState<Review | null>(null);
    const [writingBrief, setWritingBrief] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const replacing = !!(description.trim() || skills.trim());

    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        return () => {
            request.current?.abort();
            node.close();
        };
    }, []);

    async function generate() {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError("");
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) return setError("Sign in again to generate a draft.");
            const response = await fetch("/api/job-description", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
                body: JSON.stringify({ title, experience, requirements }),
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(32000)]),
            });
            const body = await response.json();
            if (!response.ok) {
                return setError(typeof body.error === "string" ? body.error : "Could not generate a draft. Try again.");
            }
            const draft = jobDraft(body.draft);
            if (!draft) return setError("The draft is incomplete. Please try again.");
            setReview({
                description: draft.description,
                responsibilities: draft.responsibilities.join("\n"),
                skills: parseSkills(draft.requiredSkills.join(", ")).join(", "),
            });
            setWritingBrief(false);
        } catch {
            if (!controller.signal.aborted) setError("The request was interrupted. Your drive is unchanged. Retry or write the description manually.");
        } finally {
            request.current = null;
            setBusy(false);
        }
    }

    function apply() {
        if (!review || busy) return;
        const draft = jobDraft({
            description: review.description,
            responsibilities: review.responsibilities.split("\n").filter(line => line.trim()),
            requiredSkills: parseSkills(review.skills),
        });
        if (!draft) {
            return setError("Include a description, 1–12 responsibilities (up to 500 characters each) and 1–24 skills (up to 100 characters each).");
        }
        onApply(driveDescription(draft), draft.requiredSkills.join(", "));
        close();
    }

    function switchView(brief: boolean) {
        setError("");
        setWritingBrief(brief);
    }

    return <dialog ref={dialog} aria-labelledby="draft-heading" onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
        className="m-auto w-[min(94vw,42rem)] max-w-none rounded-2xl bg-white text-left text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <div className="flex max-h-[92dvh] flex-col">
            <header className="border-b border-slate-200 p-4 sm:px-6">
                <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700">Gemini · {writingBrief ? "Role brief" : "Draft review"}</p>
                <h2 id="draft-heading" className="mt-1 text-xl font-bold text-slate-950">{writingBrief ? "Describe the role" : "Review your draft"}</h2>
                <p className="mt-1 line-clamp-2 [overflow-wrap:anywhere]">{title}</p>
            </header>
            <div key={writingBrief ? "brief" : "review"} className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-6">
                {writingBrief ? <>
                    <label className="block font-semibold">Experience level (optional)
                        <input className={field} disabled={busy} value={experience} maxLength={briefLimits.experience}
                            onChange={e => setExperience(e.target.value)} placeholder="Entry level or recent graduates" />
                    </label>
                    <label className="block font-semibold">Role requirements (optional)
                        <textarea className={field} disabled={busy} value={requirements} maxLength={briefLimits.requirements} rows={5}
                            onChange={e => setRequirements(e.target.value)} placeholder="For example, build React interfaces and Node.js APIs, write SQL queries and test new features." />
                    </label>
                    <p className="rounded-lg bg-indigo-50 p-3 text-xs leading-5 text-indigo-950">
                        Only the job title and these two fields go to Gemini. Leave out personal and confidential information. You can generate an entry-level draft with just the title.
                    </p>
                </> : review && <>
                    <label className="block font-semibold">Job description
                        <textarea className={field + " field-sizing-content min-h-28"} rows={5} maxLength={5000} value={review.description}
                            onChange={e => setReview({ ...review, description: e.target.value })} />
                    </label>
                    <label className="block font-semibold">Responsibilities
                        <span className="ml-2 text-xs font-normal text-slate-600">One per line</span>
                        <textarea className={field + " field-sizing-content min-h-32"} rows={6} value={review.responsibilities} maxLength={6100}
                            onChange={e => setReview({ ...review, responsibilities: e.target.value })} />
                    </label>
                    <label className="block font-semibold">Required skills
                        <span className="ml-2 text-xs font-normal text-slate-600">Separate with commas</span>
                        <textarea className={field + " field-sizing-content min-h-16"} rows={2} value={review.skills} maxLength={2500}
                            onChange={e => setReview({ ...review, skills: e.target.value })} />
                    </label>
                    <p className="text-xs leading-5 text-slate-600">Check the draft for accuracy. Responsibilities will appear below the description. You can still edit the drive before saving.</p>
                </>}
            </div>
            <footer className="space-y-3 border-t border-slate-200 p-4 sm:px-6">
                {error && <p role="alert" className="text-rose-800">{error}</p>}
                {busy && <p role="status" className="text-indigo-700">Gemini is preparing your draft…</p>}
                {!writingBrief && replacing && <p className="text-xs text-amber-900">Using this draft replaces the current description and required skills in the form.</p>}
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <button type="button" className="mr-auto px-2 py-2 font-semibold text-slate-600" onClick={close}>{busy ? "Stop" : review ? "Discard draft" : "Cancel"}</button>
                    {writingBrief && review && <button type="button" className={secondary} disabled={busy} onClick={() => switchView(false)}>Back to draft</button>}
                    {writingBrief ? <button type="button" className={primary} disabled={busy} onClick={generate}>
                        {review ? "Regenerate" : "Generate draft"}
                    </button> : <>
                        <button type="button" className={secondary} onClick={() => switchView(true)}>Edit brief</button>
                        <button type="button" className={primary} onClick={apply}>{replacing ? "Replace in form" : "Use draft"}</button>
                    </>}
                </div>
            </footer>
        </div>
    </dialog>;
}
