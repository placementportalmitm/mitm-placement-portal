"use client";

import { useRef, useState } from "react";
import { emptyProfessionalProfile, linkFields, profileLinks, type ExperienceEntry, type ProfessionalProfile } from "@/lib/professional-profile";

const label = "block text-sm font-medium text-slate-800";
const input = "mt-1.5 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-950 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-200";

function EntryList({ kind, entries }: { kind: "projects" | "internships"; entries: ExperienceEntry[] }) {
    const project = kind === "projects";
    const noun = project ? "project" : "internship";
    const [rows, setRows] = useState(() => entries.map((item, index) => ({ ...item, id: index })));
    const nextId = useRef(entries.length);

    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold text-slate-900">{project ? "Projects" : "Internships"}</h4>
                <button type="button" className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
                    onClick={() => {
                        const id = nextId.current++;
                        setRows(previous => [...previous, { id, title: "", description: "" }]);
                    }}>+ Add {noun}</button>
            </div>
            {!rows.length && <p className="text-sm text-slate-500">{project
                ? "Describe what you built and the result."
                : "Include your role, company and key contributions."}</p>}
            {rows.map((row, index) => (
                <div key={row.id} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex items-center justify-between">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{noun} {index + 1}</p>
                        <button type="button" className="text-xs font-semibold text-red-700 hover:underline"
                            aria-label={"Remove " + noun + " " + (index + 1)}
                            onClick={() => setRows(previous => previous.filter(item => item.id !== row.id))}>Remove</button>
                    </div>
                    <label className={label}>{project ? "Project title" : "Role and company"}
                        <input name={kind + "_title"} maxLength={120} defaultValue={row.title} className={input}
                            placeholder={project ? "Campus placement portal" : "Software engineering intern, Cedar Labs"} />
                    </label>
                    <label className={label}>{project ? "Project description" : "Internship description"}
                        <textarea name={kind + "_description"} maxLength={600} rows={2} defaultValue={row.description}
                            className={input} placeholder={project ? "What you built, technologies used and impact" : "Dates, responsibilities and results"} />
                    </label>
                </div>
            ))}
        </div>
    );
}

export function ProfessionalFields({ value }: { value?: ProfessionalProfile | null }) {
    const profile = value ?? emptyProfessionalProfile;
    return (
        <section id="professional-details" className="scroll-mt-5 space-y-5 border-t border-slate-200 pt-6">
            <div>
                <h3 className="text-lg font-semibold text-slate-900">4. Professional profile</h3>
                <p className="mt-1 text-sm text-slate-600">These optional details fill your next résumé. Saving your profile keeps your current PDF unchanged.</p>
            </div>
            <EntryList kind="projects" entries={profile.projects} />
            <EntryList kind="internships" entries={profile.internships} />
            <div className="grid gap-4 sm:grid-cols-2">
                <label className={label}>Certifications
                    <textarea name="certifications" defaultValue={profile.certifications.join("\n")} rows={3} maxLength={2000}
                        className={input} placeholder="One certification per line" />
                </label>
                <label className={label}>Achievements
                    <textarea name="achievements" defaultValue={profile.achievements.join("\n")} rows={3} maxLength={2000}
                        className={input} placeholder="One award or achievement per line" />
                </label>
            </div>
            <label className={label}>Languages
                <input name="languages" defaultValue={profile.languages.join(", ")} maxLength={300} className={input}
                    placeholder="English, Kannada, Hindi" />
            </label>
            <div className="space-y-3">
                <h4 className="font-semibold text-slate-900">Professional links</h4>
                {linkFields.map(key => <label key={key} className={label}>{profileLinks[key].label}
                    <input type="url" name={key} maxLength={512} className={input} autoCapitalize="none" spellCheck={false}
                        placeholder={profileLinks[key].placeholder} defaultValue={profile[key] ?? ""} />
                </label>)}
            </div>
        </section>
    );
}

export function ProfessionalSummary({ value, onEdit }: { value?: ProfessionalProfile | null; onEdit: () => void }) {
    const profile = value ?? emptyProfessionalProfile;
    const links = linkFields.filter(key => profile[key]);
    const items = [
        { label: "Projects", lines: profile.projects.map(item => item.title) },
        { label: "Internships", lines: profile.internships.map(item => item.title) },
        { label: "Certifications", lines: profile.certifications },
        { label: "Achievements", lines: profile.achievements },
        { label: "Languages", lines: profile.languages },
    ].filter(item => item.lines.length);
    return (
        <section aria-label="Professional profile" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-slate-950">Professional profile</h2>
                <button type="button" onClick={onEdit} className="text-sm font-semibold text-indigo-700 hover:underline">
                    {items.length || links.length ? "Edit details" : "Add details"} →
                </button>
            </div>
            {!items.length && !links.length && <p className="text-sm text-slate-600">Add your projects, internships, certifications, achievements, languages and links to your résumé.</p>}
            {!!items.length && <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                {items.map(item => <div key={item.label} className="min-w-0">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{item.label}</dt>
                    <dd className="mt-1 text-slate-900 [overflow-wrap:anywhere]">{item.lines.join(" · ")}</dd>
                </div>)}
            </dl>}
            {!!links.length && <div className="flex flex-wrap gap-2">
                {links.map(key => <a key={key} href={profile[key] ?? undefined} target="_blank" rel="noopener noreferrer"
                    className="rounded-full bg-indigo-50 px-3 py-1.5 text-sm font-semibold text-indigo-800 hover:underline">
                    {profileLinks[key].label} <span aria-hidden="true">↗</span>
                </a>)}
            </div>}
        </section>
    );
}
