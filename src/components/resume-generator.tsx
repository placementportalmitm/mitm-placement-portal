"use client";

import { useEffect, useRef, useState } from "react";
import { parseSkills } from "@/lib/skill-matching";
import { discardUnusedUploads, uploadStudentDocument } from "@/lib/student-documents";
import type { ResumeProfile } from "@/lib/student-resume";
import { supabase } from "@/lib/supabase";

type Props = {
    profile: ResumeProfile & { id: string; resume_url: string | null };
    onSaved: (path: string) => void;
};

async function saveResume(profile: Props["profile"], file: File) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || user.id !== profile.id) throw new Error("Sign in again before saving your résumé.");
    const path = await uploadStudentDocument(user.id, "resume_url", file);
    // A newer upload from another tab takes precedence over this preview.
    const update = supabase.from("students").update({ resume_url: path }).eq("id", user.id);
    const { data, error } = await (profile.resume_url
        ? update.eq("resume_url", profile.resume_url)
        : update.is("resume_url", null)
    ).select("id").maybeSingle();
    if (error || !data) {
        await discardUnusedUploads([path]);
        throw new Error(error ? "Could not confirm the save. Refresh your profile to check your résumé."
            : "Your saved résumé changed. Refresh your profile before replacing it.");
    }
    if (profile.resume_url) await discardUnusedUploads([profile.resume_url]);
    return path;
}

export function ResumeGenerator({ profile, onSaved }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, setOpen] = useState(false);
    const [projects, setProjects] = useState("");
    const [experience, setExperience] = useState("");
    const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        let url: string | undefined;
        const timer = setTimeout(async () => {
            try {
                const { generateResume } = await import("@/lib/student-resume");
                if (cancelled) return;
                const skills = parseSkills(profile.extracted_skills_text ?? "");
                const file = await generateResume(profile, skills, projects, experience);
                if (cancelled) return;
                url = URL.createObjectURL(file);
                setPreview({ file, url });
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : "Unable to create the PDF. Try again.");
            }
        }, 300);
        return () => {
            cancelled = true;
            clearTimeout(timer);
            if (url) URL.revokeObjectURL(url);
        };
    }, [open, profile, projects, experience]);

    function resetPreview() {
        setError("");
        setPreview(null);
    }

    async function save() {
        if (!preview || saving) return;
        if (profile.resume_url && !window.confirm("Replace your current private résumé with this PDF? Recruiters will see this version for existing and future applications.")) return;
        setSaving(true);
        setError("");
        try {
            const path = await saveResume(profile, preview.file);
            onSaved(path);
            setSaved(true);
            dialog.current?.close();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not save the résumé. Try again.");
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="mt-4">
            <button type="button" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                onClick={() => {
                    setSaved(false);
                    setOpen(true);
                    dialog.current?.showModal();
                }}>
                Generate résumé
            </button>
            {saved && <p role="status" className="mt-2 text-sm text-emerald-800">Résumé saved to your private documents.</p>}
            <dialog ref={dialog} aria-labelledby="resume-title"
                onCancel={event => { if (saving) event.preventDefault(); }}
                onClose={() => { setOpen(false); resetPreview(); }}
                className="m-auto max-h-[94dvh] w-[94vw] max-w-5xl overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/60">
                <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                    <h2 id="resume-title" className="text-xl font-bold">Résumé preview</h2>
                    <button type="button" disabled={saving} onClick={() => dialog.current?.close()}
                        className="rounded-md px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Close</button>
                </header>
                <div className="grid md:grid-cols-[1fr_22rem]">
                    <div className="flex h-[50dvh] min-w-0 items-center justify-center bg-slate-100 p-3 md:h-[72dvh]">
                        {preview ? (
                            <iframe title="Generated résumé PDF" src={preview.url + "#toolbar=0&view=FitH"}
                                className="h-full w-full rounded-lg border-0" />
                        ) : (
                            <p role="status" className="text-sm text-slate-600">{error ? "Preview unavailable" : "Preparing PDF…"}</p>
                        )}
                    </div>
                    <div className="space-y-4 p-5">
                        <div className="space-y-2 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950">
                            <p className="font-semibold">From your saved profile</p>
                            <p>Education, technical skills and professional details are included automatically. Use Edit Profile to update them.</p>
                        </div>
                        <p className="text-sm text-slate-600">Optional notes below apply only to this PDF. Enter one item per line.</p>
                        <label className="block text-sm font-semibold">Additional project notes
                            <textarea value={projects} rows={3} maxLength={1500} disabled={saving}
                                onChange={event => { resetPreview(); setProjects(event.target.value); }}
                                placeholder="Project title, what you built and the result"
                                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
                        </label>
                        <label className="block text-sm font-semibold">Additional experience
                            <textarea value={experience} rows={3} maxLength={1500} disabled={saving}
                                onChange={event => { resetPreview(); setExperience(event.target.value); }}
                                placeholder="Internships, certifications or awards"
                                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
                        </label>
                        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                        <div className="flex min-h-5 flex-wrap justify-between gap-2 text-sm font-semibold text-indigo-700">
                            {preview && <>
                                <a href={preview.url} download={preview.file.name} className="underline">Download PDF</a>
                                <a href={preview.url} target="_blank" rel="noopener noreferrer" className="underline">Open in new tab</a>
                            </>}
                        </div>
                        <div className="border-t border-slate-200 pt-4">
                            <p className="mb-3 text-sm text-slate-600">Saving shares this version with approved recruiters for drives you apply to.</p>
                            <button type="button" disabled={!preview || saving} onClick={save}
                                className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                                {saving ? "Saving…" : profile.resume_url ? "Replace saved résumé" : "Use for applications"}
                            </button>
                        </div>
                    </div>
                </div>
            </dialog>
        </div>
    );
}
