"use client";

import { PanelsTopLeft, SlidersHorizontal } from "lucide-react";
import { useRef, useState, useId } from "react";
import { supabase } from "@/lib/supabase";
import { branchOf, canDecide, filterApplicants, filterError, initialApplicantFilters, selectedApplicants,
    type ApplicantFilters, type Application, type BulkDecision } from "@/lib/applicant-search";
import { formatStageTime, stageNames, type Interview } from "@/lib/application-history";
import { compareSkills, parseSkills } from "@/lib/skill-matching";
import { DocumentDownload } from "./student-document";
import { ProjectReviewButton } from "./project-review";
import { ShowcaseDialog, useSharedPortfolios } from "./portfolio-showcase";
import { InterviewEditor } from "./interview-editor";
import { BulkInterviews } from "./bulk-interviews";
import { EvaluationButton, EvaluationDialog } from "./interview-evaluations";
import { RecruitmentBoard } from "./recruitment-board";
import { ApplicantExport } from "./applicant-export";
import { CandidateDiscovery, DiscoveryEvidence, type DiscoveryState } from "./candidate-discovery";
import { discoveryRoster, rankApplicants } from "@/lib/candidate-discovery";

type Props = {
    job: { id: string; title: string; required_skills: string[] };
    applicants: Application[];
    approved: boolean;
    reload: () => Promise<void>;
    changeStage: (app: Application, stage: string) => Promise<void>;
    schedule: (app: Application, details: Interview) => Promise<"conflict" | void>;
};

const field = "mt-1.5 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal text-slate-900 focus:outline-indigo-600";
const button = "rounded-lg px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-45";
const primary = button + " bg-indigo-600 text-white enabled:hover:bg-indigo-700";
const danger = button + " bg-red-700 text-white enabled:hover:bg-red-800";
const checkbox = "size-4 shrink-0 cursor-pointer accent-indigo-600 disabled:cursor-not-allowed";
const pageSize = 25;

function Skills({ required, listed }: { required: string[]; listed: string }) {
    if (!listed.trim()) return <p className="text-slate-500">No skills listed</p>;
    const { matched, missing } = compareSkills(required, listed);
    return (
        <div className="min-w-0 space-y-1.5">
            {required.length > 0 && <p className="font-semibold text-slate-900">{matched.length} of {required.length} required skills</p>}
            {matched.length > 0 && <div className="flex flex-wrap gap-1">
                {matched.map(item => <span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-900" key={item}>{item}</span>)}
            </div>}
            {missing.length > 0 && <p className="text-xs text-slate-600">Not listed · {missing.join(", ")}</p>}
            <details className="text-xs">
                <summary className="cursor-pointer font-semibold text-indigo-700">All listed skills</summary>
                <p className="mt-1 leading-5">{listed}</p>
            </details>
        </div>
    );
}

function ApplicantStage({ app, approved, changeStage, schedule }: Pick<Props, "approved" | "changeStage" | "schedule"> & { app: Application }) {
    const student = app.student;
    const locked = ["offered", "accepted", "declined", "offer_expired", "drive_cancelled"].includes(app.status);
    const closed = ["rejected", "absent"].includes(app.status);
    const color = closed || app.status === "declined" || app.status === "offer_expired" || app.status === "drive_cancelled" ? "bg-red-50 text-red-800" : locked ? "bg-emerald-50 text-emerald-900" :
        app.status === "applied" ? "bg-slate-100 text-slate-800" : "bg-indigo-50 text-indigo-900";
    return (
        <div className="min-w-0">
            <select value={app.status} aria-label="Recruitment stage" onChange={e => void changeStage(app, e.target.value)}
                disabled={!approved || locked} className={"w-full cursor-pointer rounded-lg px-2 py-2 font-semibold disabled:cursor-default " + color}>
                {Object.entries(stageNames).map(([status, label]) => {
                    if (status === "offered") return (
                        <option key={status} value={status} disabled={!student || student.is_placed || student.has_pending_offer ||
                            student.is_blacklisted || !student.academic_verified_at || closed}>
                            {app.status === "offered" ? "Offer pending" : "Issue offer"}
                        </option>
                    );
                    if (["accepted", "declined", "offer_expired", "drive_cancelled"].includes(status) && app.status !== status) return null;
                    return <option key={status} value={status}>{status === "rejected" ? "Rejected" : label}</option>;
                })}
            </select>
            {approved && !locked && !closed && <InterviewEditor key={app.updated_at} interview={app} name={student?.full_name}
                onSave={details => schedule(app, details)} />}
            {student && !locked && (student.is_placed || student.has_pending_offer) && (
                <p className="mt-1 text-xs text-slate-600">{student.is_placed ? "Already placed" : "Another offer is pending"}</p>
            )}
        </div>
    );
}

export function HRApplicants({ job, applicants, approved, reload, changeStage, schedule }: Props) {
    const shared = useSharedPortfolios(job.id, approved, applicants);
    const [showcase,setShowcase] = useState<string|null>(null);
    const [evaluating, setEvaluating] = useState<Application | null>(null);
    const [board, setBoard] = useState(false);
    const filtersId = useId();
    const [expanded, setExpanded] = useState(false);
    const [showFilters, setShowFilters] = useState(false);
    const [filters, setFilters] = useState(initialApplicantFilters);
    const [discovery, setDiscovery] = useState<DiscoveryState>(null);
    const [resetKey, setResetKey] = useState(0);
    const [selection, setSelection] = useState(new Map<string, string>());
    const [page, setPage] = useState(1);
    const [batch, setBatch] = useState<{ decision: BulkDecision; rows: Application[] } | null>(null);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const dialog = useRef<HTMLDialogElement>(null);

    const branches = Array.from(new Set(applicants.map(branchOf).filter(Boolean))).sort();
    const requested = parseSkills(filters.skills);
    const roster = discoveryRoster(applicants);
    const active = approved ? discovery : null;
    const hits = active && active.roster === roster ? active.result.hits : [];
    const evidence = new Map(hits.map((hit, i) => [hit.id, { hit, position: i + 1 }]));
    const filtered = filterApplicants(applicants, filters, listed =>
        requested.length > 0 && !compareSkills(requested, listed).missing.length);
    const visible = active ? rankApplicants(filtered, hits) : filtered;
    // Paginate the rendered list only. Filters and the review dialog cover all matching pages.
    const pages = Math.ceil(visible.length / pageSize);
    const currentPage = Math.max(1, Math.min(page, pages));
    const pageRows = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    const selectable = approved ? visible.filter(app => canDecide(app, "rejected")) : [];
    const chosen = selectedApplicants(selectable, selection);
    const allSelected = chosen.length > 0 && chosen.length === selectable.length;
    const canShortlist = chosen.length > 0 && chosen.every(app => canDecide(app, "shortlisted"));
    const problem = filterError(filters);
    const scheduled = batch?.rows.filter(app => app.interview_at).length ?? 0;

    function filter(change: Partial<ApplicantFilters>) {
        setFilters(prev => ({ ...prev, ...change }));
        setPage(1);
        setSelection(new Map());
        setNotice("");
        setError("");
    }

    function toggle(app: Application) {
        const next = new Map(selection);
        if (next.get(app.id) === app.updated_at) next.delete(app.id);
        else next.set(app.id, app.updated_at);
        setSelection(next);
    }

    function review(decision: BulkDecision) {
        if (!chosen.length || !chosen.every(app => canDecide(app, decision))) return;
        setBatch({ decision, rows: chosen });
        dialog.current?.showModal();
    }

    async function confirmDecision() {
        if (!batch || saving || !approved) return;
        setSaving(true);
        setNotice("");
        setError("");
        const { decision, rows } = batch;
        try {
            const { data, error: failure } = await supabase.rpc("bulk_decide_applications", {
                p_job_id: job.id, p_decision: decision,
                p_applications: rows.map(({ id, updated_at }) => ({ id, updated_at })),
            });
            if (failure?.code === "PBK01") setError("An application changed or became unavailable. No changes were made. Review the refreshed list.");
            else if (failure?.code === "42501") setError("Only the approved recruiter for this drive can update applicants.");
            else if (failure || data !== rows.length) setError("Could not confirm the update. Check the refreshed stages before selecting again.");
            else setNotice(data + (data === 1 ? " applicant " : " applicants ") + decision + ".");
        } catch {
            setError("Connection interrupted. Check the refreshed stages before trying again.");
        } finally {
            setSelection(new Map());
            await reload();
            setSaving(false);
            dialog.current?.close();
            setBatch(null);
        }
    }

    return (
        <section aria-label="Applicant review" className="text-sm text-slate-700">
            <div className="space-y-4 border-b border-slate-200 px-4 py-5 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <div role="group" aria-label="Applicant view" className="flex gap-1 rounded-xl bg-slate-100 p-1">
                            {["List", "Board"].map((label, i) => <button type="button" key={label}
                                className="inline-flex items-center gap-2 rounded-lg px-3 py-2 font-semibold aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm"
                                aria-pressed={board === Boolean(i)} onClick={() => setBoard(Boolean(i))}>
                                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                                    {i ? <path d="M1 2h4v12H1zm5 0h4v7H6zm5 0h4v10h-4z"/> : <path d="M1 2h14v2H1zm0 5h14v2H1zm0 5h14v2H1z"/>}
                                </svg>{label}
                            </button>)}
                        </div>
                        {board && <button type="button" className="font-semibold hidden md:block" aria-expanded={showFilters}
                            onClick={() => setShowFilters(value => !value)}>
                            {showFilters ? "Hide filters" : "Filters"}{Object.values(filters).some(Boolean) && " · Active"}
                        </button>}
                        <button type="button" onClick={() => {
                            setDiscovery(null); setResetKey(n => n + 1); filter(initialApplicantFilters);
                        }} className="font-semibold text-indigo-700 hover:underline">Clear filters</button>
                    </div>
                    {approved && <ApplicantExport job={job} rows={visible} total={applicants.length} filters={filters}
                        disabled={saving || !!batch || !!problem} />}
                </div>
                <button type="button" className="rv-filter-toggle" aria-expanded={expanded}
                    aria-controls={filtersId} onClick={() => setExpanded(value => !value)}>
                    <SlidersHorizontal size={16} aria-hidden />
                    {expanded ? "Hide search & filters" : approved && applicants.length ? "Filters & AI discovery" : "Search & filters"}
                    {(active || Object.values(filters).some(Boolean)) && " · Active"}
                </button>
                <div id={filtersId} className={"space-y-4" + (expanded ? "" : " rv-collapse")}>
                    {approved && applicants.length > 0 && <CandidateDiscovery key={resetKey} job={job} roster={roster} search={active}
                        onChange={next => { setDiscovery(next); filter({}); }} />}
                    <div className={(board && !showFilters ? "grid md:hidden" : "grid") + " grid-cols-2 gap-4 font-medium sm:grid-cols-6"}>
                        <label className="col-span-2">Search
                            <input type="search" className={field} placeholder="Name, USN or skill" value={filters.query} onChange={e => filter({ query: e.target.value })} />
                        </label>
                        <label className="col-span-2">Branch
                            <select className={field} value={filters.branch} onChange={e => filter({ branch: e.target.value })}>
                                <option value="">All branches</option>
                                {branches.map(branch => <option value={branch} key={branch}>{branch}</option>)}
                            </select>
                        </label>
                        <label className="col-span-2">Filter by stage
                            <select className={field} value={filters.stage} onChange={e => filter({ stage: e.target.value })}>
                                <option value="">All stages</option>
                                {Object.entries(stageNames).map(([stage, name]) => <option value={stage} key={stage}>{stage === "rejected" ? "Rejected" : name}</option>)}
                            </select>
                        </label>
                        <label className="col-span-2">Skills
                            <input className={field} placeholder="React, SQL" value={filters.skills} onChange={e => filter({ skills: e.target.value })} />
                            <span className="mt-1.5 block text-xs font-normal text-slate-500">All listed skills must match. Separate with commas.</span>
                        </label>
                        <label className="sm:col-span-2">Min CGPA
                            <input className={field} inputMode="decimal" placeholder="0 – 10" value={filters.cgpa} onChange={e => filter({ cgpa: e.target.value })} />
                        </label>
                        <div className="sm:col-span-2">
                            <label>Min AI match (%)
                                <input className={field + " disabled:bg-slate-100"} inputMode="decimal" placeholder="0 – 100" value={filters.match}
                                    disabled={filters.unscored} onChange={e => filter({ match: e.target.value })} />
                            </label>
                            <label className="mt-2 flex items-center gap-2 text-xs font-normal">
                                <input type="checkbox" className={checkbox} checked={filters.unscored} onChange={e => filter({ unscored: e.target.checked, match: "" })} />
                                Unscored only
                            </label>
                        </div>
                    </div>
                </div>
                {problem && <p role="alert" className="text-red-800">{problem}</p>}
            </div>
            <div className="space-y-2 border-b border-slate-200 bg-slate-50 px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p role="status" className="font-semibold text-slate-900">{visible.length} of {applicants.length} applicants · {chosen.length} selected</p>
                        <label className="mt-2 flex items-center gap-2 text-xs">
                            <input type="checkbox" checked={allSelected} disabled={!selectable.length} className={checkbox}
                                ref={node => { if (node) node.indeterminate = chosen.length > 0 && !allSelected; }}
                                onChange={e => setSelection(e.target.checked ? new Map(selectable.map(app => [app.id, app.updated_at])) : new Map())} />
                            Select all active results ({selectable.length}){!board && pages > 1 && " across all pages"}
                        </label>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={primary} disabled={!canShortlist} onClick={() => review("shortlisted")}>Shortlist selected</button>
                        {approved && <BulkInterviews jobId={job.id} title={job.title} chosen={chosen}
                            onSaved={async count => {
                                setSelection(new Map());
                                setError("");
                                await reload();
                                setNotice(count + (count === 1 ? " interview scheduled." : " interviews scheduled."));
                            }} />}
                        <button type="button" className={button + " border border-red-200 bg-white text-red-700 enabled:hover:bg-red-50"}
                            disabled={!chosen.length} onClick={() => review("rejected")}>Reject selected</button>
                    </div>
                </div>
                {chosen.length > 0 && <p className="text-xs text-slate-600">
                    {chosen.some(app => app.interview_at) && "Deselect scheduled applicants to book new slots. "}
                    {!canShortlist && "Only applications at the Applied stage can be shortlisted. "}Changing filters clears your selection.
                </p>}
                {notice && <p role="status" className="font-medium text-emerald-800">{notice}</p>}
                {error && <p role="alert" className="font-medium text-red-800">{error}</p>}
            </div>
            {!visible.length && !problem && <p className="p-8 text-center text-slate-600">
                {active && !hits.length ? "No candidates to show. Try another skill or clear discovery." :
                    "No applicants match these filters. Try clearing a filter."}
            </p>}
            {board ? <RecruitmentBoard rows={visible} required={job.required_skills ?? []} enabled={approved && !saving}
                evaluate={setEvaluating} selection={selection} toggle={toggle} changeStage={changeStage} schedule={schedule} /> : <>
                {pages > 1 && <nav aria-label="Applicant pages" className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 sm:px-6">
                    <span>Page {currentPage} of {pages}</span>
                    <div className="flex gap-2">
                        <button type="button" className={button + " text-indigo-700"} disabled={currentPage === 1}
                            onClick={() => setPage(currentPage - 1)}>Previous</button>
                        <button type="button" className={button + " text-indigo-700"} disabled={currentPage === pages}
                            onClick={() => setPage(currentPage + 1)}>Next</button>
                    </div>
                </nav>}
                <ul className="divide-y divide-slate-200">
                    {pageRows.map(app => {
                        const s = app.student;
                        const explanation = evidence.get(app.id);
                        const checked = approved && canDecide(app, "rejected") && selection.get(app.id) === app.updated_at;
                        return (
                            <li key={app.id} className={"grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-4 px-4 py-5 [overflow-wrap:anywhere] sm:px-6 lg:grid-cols-[auto_1.4fr_0.85fr_1.2fr_1fr] lg:gap-x-5 " + (checked ? "bg-indigo-50/70" : "")}>
                                <input type="checkbox" aria-label={"Select " + (s?.full_name ?? "unavailable applicant") + " " + (s?.usn ?? "")}
                                    className={checkbox + " mt-1"} checked={checked} onChange={() => toggle(app)}
                                    disabled={!approved || !canDecide(app, "rejected")} />
                                <div className="space-y-1">
                                    <h4 className="text-base font-bold text-slate-950">{s?.full_name || "Profile unavailable"}</h4>
                                    <p>{s?.usn} · {branchOf(app) || "Branch unavailable"}</p>
                                    {approved && <DocumentDownload field="resume_url" path={s?.resume_url ?? null} />}
                                    {approved && shared.has(app.id) && <button type="button"
                                        onClick={()=>setShowcase(app.id)}
                                        className="flex items-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100">
                                        <PanelsTopLeft size={16}/>View portfolio
                                    </button>}
                                    {approved && showcase===app.id && <ShowcaseDialog name={s?.full_name||"Applicant"}
                                        application={app.id} close={()=>setShowcase(null)}/>}
                                    {approved && <ProjectReviewButton recruiter application={app.id}
                                        title={[s?.full_name, job.title].filter(Boolean).join(" · ")} />}
                                    {app.rules_accepted_at && <p className="text-xs text-slate-500">
                                        Rules v{app.rules_version} accepted · <time dateTime={app.rules_accepted_at}>{formatStageTime(app.rules_accepted_at)}</time>
                                    </p>}
                                </div>
                                <div className="col-start-2 flex flex-wrap gap-2 lg:col-auto lg:flex-col lg:items-start">
                                    <span className="rounded-md bg-indigo-100 px-2 py-1 text-xs font-bold text-indigo-900">
                                        {Number.isFinite(app.match_score) ? app.match_score + (active ? "% job match" : "% AI match") : "Match unavailable"}
                                    </span>
                                    <span className="font-semibold text-slate-900">CGPA {s?.cgpa ?? "N/A"}</span>
                                    <span className="text-xs">Backlogs {s?.active_backlogs ?? "N/A"}</span>
                                </div>
                                <div className="col-start-2 min-w-0 lg:col-auto"><Skills required={job.required_skills ?? []} listed={s?.extracted_skills_text ?? ""} /></div>
                                <div className="col-start-2 min-w-0 space-y-3 lg:col-auto">
                                    <ApplicantStage app={app} approved={approved} changeStage={changeStage} schedule={schedule} />
                                    <EvaluationButton onClick={() => setEvaluating(app)} />
                                </div>
                                {explanation && <DiscoveryEvidence {...explanation} />}
                            </li>
                        );
                    })}
                </ul>
            </>}
            {evaluating && <EvaluationDialog applicant={evaluating} title={job.title} onClose={() => setEvaluating(null)} />}
            <dialog ref={dialog} aria-labelledby="decision-title" onCancel={event => { if (saving) event.preventDefault(); }}
                onClose={() => setBatch(null)} className="m-auto w-[min(94vw,32rem)] rounded-2xl bg-white text-slate-700 shadow-xl backdrop:bg-slate-950/50">
                {batch && <div className="space-y-4 p-5 sm:p-6">
                    <div>
                        <p className="font-semibold text-indigo-700">{job.title}</p>
                        <h3 id="decision-title" className="mt-1 text-xl font-bold text-slate-950">
                            {batch.decision === "shortlisted" ? "Shortlist" : "Reject"} {batch.rows.length} {batch.rows.length === 1 ? "applicant" : "applicants"}?
                        </h3>
                    </div>
                    <p>Each student will see the new stage in My Applications and receive a notification.</p>
                    {scheduled > 0 && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
                        This will also remove {scheduled} scheduled {scheduled === 1 ? "interview" : "interviews"} from the calendar.
                    </p>}
                    <ul className="max-h-[36dvh] divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200">
                        {batch.rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                            <div><p className="font-semibold text-slate-900">{row.student?.full_name}</p><p className="text-xs">{row.student?.usn}</p></div>
                            <span className="text-xs">{stageNames[row.status]}</span>
                        </li>)}
                    </ul>
                    <div className="flex flex-wrap justify-end gap-2">
                        <button type="button" disabled={saving} className={button} onClick={() => dialog.current?.close()}>Cancel</button>
                        <button type="button" disabled={saving} className={batch.decision === "shortlisted" ? primary : danger} onClick={() => void confirmDecision()}>
                            {saving ? "Saving…" : batch.decision === "shortlisted" ? "Confirm shortlist" : "Confirm rejection"}
                        </button>
                    </div>
                </div>}
            </dialog>
        </section>
    );
}
