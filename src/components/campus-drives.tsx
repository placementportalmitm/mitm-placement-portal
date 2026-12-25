"use client";

import { SlidersHorizontal } from "lucide-react";
import dynamic from "next/dynamic";
import { PanelLoading } from "@/components/panel-loading";
import { useId, useState } from "react";
import { stageNames } from "@/lib/application-history";
import { applicationBlockReason, type StudentAcademics } from "@/lib/drive-eligibility";
import { acceptsApplications, filterDrives, initialDriveFilters, packageError, type DriveFilters } from "@/lib/drive-search";
import type { Acceptance } from "@/lib/placement-rules";
import { useDriveBookmarks } from "@/lib/use-drive-bookmarks";
import { DriveDetails, type StudentDrive } from "./drive-details";
import { ApplyWithRules } from "./placement-rules";

const SkillGap = dynamic(() => import("./skill-gap").then(m => m.SkillGap), { loading: PanelLoading });
const ResumeAnalysis = dynamic(() => import("./resume-analysis").then(m => m.ResumeAnalysis), { loading: PanelLoading });

type Props = {
    jobs: StudentDrive[];
    profile: StudentAcademics & { id: string; resume_url: string | null };
    onEditProfile: () => void;
    gaps: string[] | null;
    now: number;
    filters: DriveFilters;
    onChange: (filters: DriveFilters) => void;
    onApply: (job: StudentDrive, acceptance: Acceptance) => Promise<"review" | void>;
};

function BookmarkIcon({ filled }: { filled: boolean }) {
    return (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"}
            stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z" />
        </svg>
    );
}

function blockedLabel(profile: StudentAcademics, gaps: string[] | null) {
    if (profile.has_pending_offer) return "Offer pending";
    if (profile.is_placed) return "Already placed";
    if (profile.is_blacklisted) return "Ineligible";
    if (!gaps) return "Profile check unavailable";
    if (gaps.length) return "Profile incomplete";
    return profile.academic_verified_at ? "Ineligible" : "Verification pending";
}

function statusColor(status: string | null) {
    switch (status) {
        case "applied": return "bg-blue-50 text-blue-700 border-blue-200";
        case "shortlisted": return "bg-yellow-50 text-yellow-800 border-yellow-200";
        case "interviewing": return "bg-purple-50 text-purple-700 border-purple-200";
        case "offered": case "accepted": return "bg-green-50 text-green-800 border-green-200";
        case "rejected": return "bg-red-50 text-red-700 border-red-200";
        default: return "bg-gray-100 text-gray-700 border-gray-200";
    }
}

export function CampusDrives({ jobs, profile, gaps, now, filters, onChange, onApply, onEditProfile }: Props) {
    const bookmarks = useDriveBookmarks(profile.id);
    const [studyJob, setStudyJob] = useState<string | null>(null);
    const studying = jobs.find(job => job.id === studyJob);
    const [resumeJob, setResumeJob] = useState<string | null>(null);
    const reviewing = jobs.find(job => job.id === resumeJob);
    const [expanded, setExpanded] = useState(false);
    const filtersId = useId();
    const locationsId = useId();
    const rangeId = useId();
    const change = (patch: Partial<DriveFilters>) => onChange({ ...filters, ...patch });
    const reset = () => onChange(initialDriveFilters);
    const savedCount = jobs.filter(job => bookmarks.saved.has(job.id)).length;
    const total = filters.savedOnly ? savedCount : jobs.length;
    const locations = new Map<string, string>();
    const listings = jobs.map(job => {
        const location = job.location?.trim();
        if (location) locations.set(location.toLowerCase(), location);
        return { job, closed: !acceptsApplications(job, now), blockReason: applicationBlockReason(profile, job, gaps) };
    });
    const error = packageError(filters);
    const results = filterDrives(listings, filters, bookmarks.saved);
    const input = "mt-1.5 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-900 placeholder:text-slate-500 focus:border-indigo-600 focus:outline-2 focus:outline-indigo-200";
    const label = "block min-w-0 text-xs font-semibold text-slate-700";
    const tab = "inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 aria-pressed:bg-indigo-600 aria-pressed:text-white";

    return (
        <section aria-labelledby="drives-title" id="campus-drives" className="scroll-mt-5 space-y-4">
            {studying && <SkillGap key={studying.id} job={studying} studentId={profile.id} close={() => setStudyJob(null)} />}
            {reviewing && <ResumeAnalysis key={JSON.stringify([reviewing.id, reviewing.description, reviewing.required_skills, profile.resume_url])}
                job={reviewing} studentId={profile.id} hasResume={!!profile.resume_url} editProfile={onEditProfile}
                close={() => setResumeJob(null)} />}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="drives-title" className="text-xl font-bold text-gray-900">Campus Drives</h2>
                <div role="group" aria-label="Drive list" className="flex rounded-xl border border-slate-200 bg-white p-1">
                    <button type="button" className={tab} aria-pressed={!filters.savedOnly}
                        onClick={() => change({ savedOnly: false })}>All drives ({jobs.length})</button>
                    <button type="button" className={tab} aria-pressed={filters.savedOnly} disabled={!bookmarks.ready}
                        onClick={() => change({ savedOnly: true })}>
                        <BookmarkIcon filled={filters.savedOnly} /> Saved{bookmarks.ready && " (" + savedCount + ")"}
                    </button>
                </div>
            </div>
            <div role="search" aria-label="Find campus drives" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
                    <label className={label}>Search drives
                        <span className="relative block">
                            <svg aria-hidden="true" className="pointer-events-none absolute top-3 left-3 text-slate-500" width="18" height="18"
                                viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" />
                            </svg>
                            <input type="search" placeholder="Company or job title" value={filters.query}
                                onChange={e => change({ query: e.target.value })} className={input + " pl-10"} />
                        </span>
                    </label>
                    <label className={label}>Sort by deadline
                        <select value={filters.sort} onChange={e => change({ sort: e.target.value as DriveFilters["sort"] })} className={input}>
                            <option value="open-first">Open first · Closing soon</option>
                            <option value="earliest">Earliest first</option>
                            <option value="latest">Latest first</option>
                        </select>
                    </label>
                </div>
                <button type="button" className="rv-filter-toggle" aria-expanded={expanded}
                    aria-controls={filtersId} onClick={() => setExpanded(value => !value)}>
                    <SlidersHorizontal size={16} aria-hidden />
                    {expanded ? "Hide filters" : "Eligibility, location & package"}
                    {(filters.status !== "all" || filters.location || filters.minimum || filters.maximum) && " · Active"}
                </button>
                <div id={filtersId} className={"grid grid-cols-2 gap-3 lg:grid-cols-[1.25fr_1.5fr_1fr_1fr]" + (expanded ? "" : " rv-collapse")}>
                    <label className={label + " col-span-2 sm:col-span-1"}>Eligibility &amp; status
                        <select value={filters.status} onChange={e => change({ status: e.target.value as DriveFilters["status"] })} className={input}>
                            <option value="all">All statuses</option>
                            <option value="eligible">Eligible now</option>
                            <option value="ineligible">Not eligible</option>
                            <option value="open">Open drives</option>
                            <option value="applied">Already applied</option>
                            <option value="closed">Applications closed</option>
                        </select>
                    </label>
                    <label className={label + " col-span-2 sm:col-span-1"}>Location
                        <input type="search" list={locationsId} placeholder="City or remote" className={input}
                            value={filters.location} onChange={e => change({ location: e.target.value })} />
                    </label>
                    <datalist id={locationsId}>
                        {[...locations.values()].sort((a, b) => a.localeCompare(b)).map(place => <option key={place} value={place} />)}
                    </datalist>
                    {(["minimum", "maximum"] as const).map(key => (
                        <label key={key} className={label}>{key === "minimum" ? "Min" : "Max"} package (LPA)
                            <input type="text" inputMode="decimal" placeholder="Any" className={input}
                                aria-invalid={!!error} aria-describedby={error ? rangeId : undefined}
                                value={filters[key]} onChange={e => change({ [key]: e.target.value })} />
                        </label>
                    ))}
                </div>
                {error && <p id={rangeId} role="alert" className="text-sm text-red-700">{error}</p>}
                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
                    <span role="status" className="text-slate-600">{error ? "Check package range" :
                        results.length + " of " + total + (filters.savedOnly ? " saved" : "") + (total === 1 ? " drive" : " drives")}</span>
                    <button type="button" onClick={reset} className="font-semibold text-indigo-700 hover:underline">Clear filters</button>
                </div>
            </div>
            {bookmarks.error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                {bookmarks.error}{" "}<button type="button" className="font-semibold underline" onClick={bookmarks.reload}>Refresh saved drives</button>
            </p>}
            {!error && !results.length && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-7 text-center text-sm text-slate-600">
                {filters.savedOnly && !savedCount ? "No saved drives yet. Select Save on a drive to find it here." :
                    "No drives match these filters. Try another company, location or package range."}
            </div>}
            <div className="grid gap-6 md:grid-cols-2">
                {results.map(({ job, closed, blockReason }) => {
                    const saved = bookmarks.saved.has(job.id);
                    const busy = bookmarks.pending.has(job.id);
                    const status = job.application_status;
                    const button = "w-full rounded-lg px-4 py-2.5 text-sm font-bold shadow-sm ";
                    return (
                        <article key={job.id} id={"drive-" + job.id} className="flex min-w-0 scroll-mt-5 flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                            <DriveDetails job={job} closed={closed} bookmark={
                                <button type="button" disabled={!bookmarks.ready || busy} aria-pressed={saved}
                                    aria-label={(saved ? "Remove bookmark for " : "Save ") + job.title + " at " + (job.company_name || "campus drive")}
                                    onClick={() => void bookmarks.toggle(job.id)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-700 hover:border-indigo-400 aria-pressed:border-indigo-200 aria-pressed:bg-indigo-50 aria-pressed:text-indigo-800 disabled:opacity-60">
                                    <BookmarkIcon filled={saved} /> {busy ? "Updating…" : saved ? "Saved" : "Save"}
                                </button>
                            } />
                            <div className="grid gap-2 sm:grid-cols-2">
                                <button type="button" onClick={() => setStudyJob(job.id)}
                                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-sm font-semibold text-indigo-800 hover:bg-indigo-100">
                                    Skill gap analysis
                                </button>
                                <button type="button" onClick={() => setResumeJob(job.id)}
                                    className="rounded-lg border border-indigo-200 bg-white px-3 py-2.5 text-sm font-semibold text-indigo-800 hover:bg-indigo-50">
                                    Résumé ATS check
                                </button>
                            </div>
                            {!status && !closed && blockReason && <p className="text-sm text-gray-600">{blockReason}</p>}
                            {status || closed || blockReason ? (
                                <button type="button" disabled className={button + "border " + statusColor(status)}>
                                    {status ? (stageNames[status] ?? status) : closed ? "Applications closed" : blockedLabel(profile, gaps)}
                                </button>
                            ) : (
                                <ApplyWithRules drive={job} className={button + "bg-indigo-600 text-white hover:bg-indigo-700"}
                                    onApply={acceptance => onApply(job, acceptance)} />
                            )}
                        </article>
                    );
                })}
            </div>
        </section>
    );
}
