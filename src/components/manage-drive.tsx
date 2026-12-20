import { useEffect, useRef, useState, type FormEvent } from "react";
import { JobDescriptionGenerator } from "./job-description-generator";
import { supabase } from "@/lib/supabase";
import { actionLabels, branches, deadlineError, type DriveAction, type ManagedDrive } from "@/lib/drive-management";
import { formatStageTime, fromCampusInput, toCampusInput } from "@/lib/application-history";
import { matchingEmbedding } from "@/lib/matching-embedding";
import { parseSkills } from "@/lib/skill-matching";

import { driveReceipt, type Assignee, type TpoDriveAction } from "@/lib/tpo-drives";

type Props = {
    job: ManagedDrive;
    onClose: () => void;
    onSaved: (notice: string) => void;
} & (
    | { action: DriveAction; tpo?: undefined }
    | { action: TpoDriveAction; tpo: { owners: Assignee[]; current?: string; branches: string[] } }
);

const labels = { ...actionLabels, create: "Create campus drive", assign: "Reassign recruiter" };

const field = "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal text-slate-900 focus:outline-indigo-600";
const submit = {
    create: "Publish drive", assign: "Confirm reassignment",
    edit: "Save changes", extend: "Extend deadline", reopen: "Reopen drive",
    close: "Close applications", cancel: "Confirm cancellation",
};

function DriveFields({ job, tpo }: Pick<Props, "job" | "tpo">) {
    const [title, setTitle] = useState(job.title);
    const [description, setDescription] = useState(job.description ?? "");
    const [skills, setSkills] = useState(job.required_skills?.join(", ") ?? "");
    const choices = Array.from(new Set([...branches, ...(tpo?.branches ?? []), ...(job.allowed_departments ?? [])]));
    return <>
        <label className="block">Job title<input className={field} name="title" required maxLength={180} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label className="block">Work location<input className={field} name="location" required maxLength={180} defaultValue={job.location ?? ""} /></label>
        {!tpo && <JobDescriptionGenerator title={title} description={description} skills={skills} onApply={(text, nextSkills) => {
            setDescription(text);
            setSkills(nextSkills);
        }} />}
        <label className="block">Job description and responsibilities<textarea name="description" required rows={8} maxLength={20000} className={field} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <label className="block">Required skills
            <input name="skills" className={field} required value={skills} onChange={e => setSkills(e.target.value)} />
            <span className="text-xs font-normal text-slate-600">Separate skills with commas.</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
            <label>Annual CTC (LPA)<input className={field} name="ctc" required type="number" min="0.01" max="999.99" step="0.01" defaultValue={job.ctc_lpa || ""} /></label>
            <label>Drive tier<select className={field} name="tier" defaultValue={job.tier}>
                {Array.from(new Set(["Mass", "Core", "Dream", "Super Dream", job.tier])).map(t => <option key={t}>{t}</option>)}
            </select></label>
            <label>Minimum CGPA<input className={field} name="cgpa" required type="number" min="0" max="10" step="0.01" defaultValue={job.min_cgpa} /></label>
            <label>Maximum active backlogs<input className={field} name="backlogs" required type="number" min="0" max="20" defaultValue={job.max_backlogs_allowed} /></label>
        </div>
        <fieldset className="space-y-1">
            <legend className="mb-1">Eligible branches</legend>
            {choices.map(name => <label key={name} className="flex gap-2 py-1 font-normal">
                <input name="branch" type="checkbox" className="size-4 accent-indigo-600" value={name} defaultChecked={job.allowed_departments?.includes(name)} />{name}
            </label>)}
        </fieldset>
        {job.revision > 0 && <p className="text-xs font-normal leading-5 text-slate-600">Eligibility changes apply to new applications. Existing applicants keep their stages. Changing the job description recalculates AI matches.</p>}
    </>;
}

export function ManageDrive({ job, action, tpo, onClose, onSaved }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [stale, setStale] = useState(false);
    const cancelling = action === "cancel";
    const creating = action === "create";
    const choosing = creating || action === "assign";
    const noOwner = choosing && !tpo?.owners.length;
    useEffect(() => {
        const node = dialog.current!;
        node.showModal();
        return () => node.close();
    }, []);

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || stale || noOwner) return;
        const form = new FormData(event.currentTarget);
        const read = (name: string) => String(form.get(name) ?? "").trim();
        const changes: Record<string, unknown> = {};
        let unavailable = false;
        setBusy(true);
        setError("");
        try {
            if (choosing) {
                if (!tpo?.owners.some(owner => owner.id === read("recruiter"))) return setError("Choose an approved recruiter.");
                changes.recruiter_id = read("recruiter");
            }
            if (creating) {
                const deadline = fromCampusInput(read("deadline"));
                if (!deadline || Date.parse(deadline) <= Date.now()) return setError("Choose a future deadline in IST.");
                changes.deadline = deadline;
            }
            if (action === "edit" || creating) {
                const skills = parseSkills(read("skills"));
                const departments = form.getAll("branch").map(String);
                if (!skills.length || !departments.length) return setError("Choose at least one skill and one branch.");
                const description = read("description");
                if (!description || !read("title") || !read("location")) return setError("Enter a title, location and description.");
                Object.assign(changes, {
                    title: read("title"), description, location: read("location"), required_skills: skills,
                    ctc_lpa: Number(read("ctc")), tier: read("tier"), min_cgpa: Number(read("cgpa")),
                    max_backlogs_allowed: Number(read("backlogs")), allowed_departments: departments,
                });
                if (description !== job.description) {
                    const embedding = await matchingEmbedding(description);
                    unavailable = !embedding;
                    changes.requirement_embedding = embedding;
                }
            } else if (action === "extend" || action === "reopen") {
                const deadline = fromCampusInput(read("deadline"));
                const problem = deadlineError(deadline, job.deadline, action, Date.now());
                if (problem) return setError(problem);
                changes.deadline = deadline;
            } else if (cancelling) {
                if (!read("reason")) return setError("Enter a cancellation reason for students.");
                changes.reason = read("reason");
            }
            const { data, error } = await supabase.rpc(tpo ? "tpo_manage_drive" : "manage_campus_drive", {
                p_job_id: job.id, p_revision: job.revision, p_action: action, p_changes: changes,
            });
            if (error) {
                setStale(["PDC02", "42501", "PHR01", "PDC01", "23505"].includes(error.code));
                return setError(error.message);
            }
            const count = tpo ? data?.notified : data;
            if (!Number.isInteger(count)) throw Error("Invalid receipt");
            onSaved(driveReceipt(action, count, unavailable));
        } catch {
            setError("Could not confirm this change. Check the drive before trying again.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <dialog ref={dialog} aria-label={labels[action]} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
            className="m-auto max-h-[92dvh] w-[min(94vw,38rem)] rounded-2xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
            <form onSubmit={save}>
                <header className="space-y-1 border-b border-slate-100 px-6 py-5">
                    <p className="font-semibold text-indigo-700">{creating ? "Placement office" : [tpo?.current, job.title].filter(Boolean).join(" · ")}</p>
                    <h2 className="text-2xl font-bold text-slate-950">{labels[action]}</h2>
                    {!creating && <p className="text-slate-600">Current deadline · {formatStageTime(job.deadline)}</p>}
                </header>
                <fieldset disabled={busy || stale} className="min-w-0 space-y-4 px-6 py-5 font-medium">
                    {choosing && <label className="block">Company and approved recruiter
                        <select name="recruiter" required className={field} defaultValue="">
                            <option disabled value="">Choose a recruiter</option>
                            {tpo?.owners.map(owner => <option key={owner.id} value={owner.id}>
                                {owner.company_name} · {owner.full_name} {owner.designation ? "(" + owner.designation + ")" : ""}
                            </option>)}
                        </select>
                    </label>}
                    {noOwner && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
                        {creating ? "Approve an active recruiter before publishing." : "No other approved recruiter is available at this company."}
                    </p>}
                    {action === "assign" && !noOwner && <>
                        <p className="leading-6 text-slate-700">The new recruiter will manage this drive and its applicants. The previous recruiter loses access.
                            Existing applications and interview times stay in place. Private evaluations and issued letters remain tied to their original author.</p>
                        <label className="flex items-start gap-2"><input type="checkbox" required className="mt-1" />I have verified that this recruiter represents the same company.</label>
                    </>}
                    {(action === "edit" || creating) && <DriveFields job={job} tpo={tpo} />}
                    {creating && <label className="block">Application deadline (IST)
                        <input name="deadline" type="datetime-local" required className={field} />
                    </label>}
                    {(action === "extend" || action === "reopen") && <label className="block">New application deadline (IST)
                        <input name="deadline" type="datetime-local" required className={field}
                            defaultValue={action === "extend" ? toCampusInput(job.deadline) : ""} />
                    </label>}
                    {action === "close" && <p>This stops new applications immediately. Existing applicants, interviews and offers stay active. You can reopen applications with a future deadline.</p>}
                    {cancelling && <>
                        <p className="rounded-lg bg-rose-50 p-3 leading-6 text-rose-900">Cancellation is permanent. It ends active applications and clears scheduled interviews. A drive with a pending or accepted offer cannot be cancelled.</p>
                        <label className="block">Reason shown to students<textarea name="reason" className={field} rows={3} maxLength={500} required /></label>
                        <label className="flex gap-2"><input type="checkbox" name="confirm" required />I understand this drive cannot be reopened.</label>
                    </>}
                    <p className="rounded-lg bg-indigo-50 px-3 py-2 text-xs font-normal leading-5 text-indigo-900">{creating ? "The selected recruiter will own this drive. Eligible students will receive a notification when you publish." :
                        "Recruvia will notify applicants, students who saved the drive and students affected by the change."}</p>
                </fieldset>
                <footer className="sticky bottom-0 space-y-3 border-t border-slate-200 bg-white px-6 py-4">
                    {error && <p role="alert" className="text-rose-800">{error}</p>}
                    <div className="flex flex-wrap justify-end gap-4 font-semibold">
                        <button type="button" disabled={busy} onClick={() => stale ? onSaved("") : onClose()}>{stale ? "Refresh drives" : "Back"}</button>
                        {!stale && <button type="submit" disabled={busy || noOwner} className={"rounded-lg px-4 py-2.5 text-white disabled:opacity-60 " + (cancelling ? "bg-rose-700" : "bg-indigo-600")}>
                            {busy ? "Saving…" : submit[action]}
                        </button>}
                    </div>
                </footer>
            </form>
        </dialog>
    );
}
