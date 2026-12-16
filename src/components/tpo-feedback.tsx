"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime } from "@/lib/application-history";
import { feedbackFields, type DriveFeedback } from "@/lib/drive-feedback";

type Drive = { id: string; title: string; recruiters?: { company_name: string } | null };
const driveName = (job: Drive) => [job.recruiters?.company_name, job.title].filter(Boolean).join(" · ");
const pageSize = 10;

export function TpoFeedback({ jobs }: { jobs: Drive[] }) {
    const [drive, setDrive] = useState("");
    const [page, setPage] = useState(0);
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState<{ rows: DriveFeedback[]; total: number } | "error" | null>(null);

    useEffect(() => {
        let active = true;
        async function load() {
            const query = supabase.from("post_drive_feedback").select(feedbackFields, { count: "exact" })
                .order("created_at", { ascending: false }).order("id");
            if (drive) query.eq("job_id", drive);
            const { data, count, error } = await query.range(page * pageSize, (page + 1) * pageSize - 1);
            if (active) setResult(error ? "error" : { rows: data as DriveFeedback[], total: count ?? 0 });
        }
        void load().catch(() => { if (active) setResult("error"); });
        return () => { active = false; };
    }, [drive, page, revision]);

    function showPage(index: number, jobId = drive) {
        setResult(null);
        setPage(index);
        setDrive(jobId);
        setRevision(last => last + 1);
    }

    const names = new Map(jobs.map(job => [job.id, driveName(job)]));
    return (
        <section aria-label="Post-drive feedback" className="space-y-4 text-sm text-slate-700">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h2 className="text-xl font-bold text-slate-950">Post-drive feedback</h2>
                    <p className="mt-1">Private student reviews for the placement office. Keep responses within the team.</p>
                </div>
                <div className="flex w-full items-center gap-3 sm:w-auto">
                    <select aria-label="Filter by campus drive" value={drive} onChange={e => showPage(0, e.target.value)}
                        className="min-w-0 flex-1 truncate rounded-lg border border-slate-300 bg-white px-3 py-2 sm:max-w-xs">
                        <option value="">All campus drives</option>
                        {jobs.map(job => <option key={job.id} value={job.id}>{driveName(job)}</option>)}
                    </select>
                    <button type="button" className="py-2 font-semibold text-indigo-700 hover:underline" onClick={() => showPage(0)}>Refresh</button>
                </div>
            </div>
            {!result ? <p role="status">Loading feedback…</p> : result === "error" ?
                <p role="alert" className="text-red-800">Could not load feedback. Select Refresh to try again.</p>
                : result.rows.length === 0 ?
                    <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
                        {drive ? "No feedback yet for this drive." : "No feedback yet. Students can respond after their final result."}
                    </p>
                : <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p>{result.total} {result.total === 1 ? "review" : "reviews"} · Newest first</p>
                        {result.total > pageSize && <div className="flex items-center gap-3 font-semibold">
                            <button disabled={!page} className="text-indigo-700 disabled:text-slate-400" onClick={() => showPage(page - 1)}>Previous</button>
                            Page {page + 1} of {Math.ceil(result.total / pageSize)}
                            <button disabled={(page + 1) * pageSize >= result.total} className="text-indigo-700 disabled:text-slate-400" onClick={() => showPage(page + 1)}>Next</button>
                        </div>}
                    </div>
                    {result.rows.map(row => (
                        <article key={row.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm [overflow-wrap:anywhere]">
                            <header className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                    <h3 className="text-lg font-bold text-slate-950">{names.get(row.job_id) || "Campus drive"}</h3>
                                    <time className="text-xs text-slate-500" dateTime={row.created_at}>{formatStageTime(row.created_at)}</time>
                                </div>
                                <div className="flex flex-wrap gap-2 text-xs font-bold">
                                    <span className="rounded-lg bg-indigo-50 px-3 py-2 text-indigo-800">Experience {row.experience_rating}/5</span>
                                    <span className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Difficulty {row.difficulty_level}/5</span>
                                </div>
                            </header>
                            <p className="whitespace-pre-wrap leading-6">{row.feedback_text}</p>
                            {row.rounds.length > 0 && <ol className="divide-y divide-slate-200 rounded-xl bg-slate-50 px-4">
                                {row.rounds.map((round, i) => (
                                    <li key={i} className="py-3">
                                        <div className="flex flex-wrap items-center justify-between gap-1">
                                            <h4 className="font-semibold text-slate-900">{i + 1}. {round.name}</h4>
                                            <span className="text-xs text-slate-600">Difficulty {round.difficulty}/5</span>
                                        </div>
                                        {round.questions && <p className="mt-1 whitespace-pre-wrap">{round.questions}</p>}
                                    </li>
                                ))}
                            </ol>}
                            {row.preparation_tips && <div>
                                <h4 className="font-semibold text-indigo-700">Preparation tips</h4>
                                <p className="mt-1 whitespace-pre-wrap">{row.preparation_tips}</p>
                            </div>}
                        </article>
                    ))}
                </>}
        </section>
    );
}
