"use client";

import dynamic from "next/dynamic";
import { PanelLoading } from "@/components/panel-loading";
import { useEffect, useState } from "react";
import { Empty } from "./portal-frame";
import { ListChecks } from "lucide-react";
import { InterviewDetails } from "./interview-details";
import { supabase } from "@/lib/supabase";
import { useDriveClock } from "@/lib/use-drive-clock";
import { activeInterviews, eventTitle, finalStages, formatInterviewTime, formatStageTime, stageNames, type StudentApplication } from "@/lib/application-history";
import type { StudentDrive } from "./drive-details";
import { feedbackResults, type DriveFeedback } from "@/lib/drive-feedback";
import { FeedbackEditor, StudentFeedback } from "./drive-feedback";
import { EvidenceButton } from "./application-evidence";
import { ProjectReviewButton } from "./project-review";

const MockInterview = dynamic(() => import("./mock-interview").then(m => m.MockInterview), { loading: PanelLoading });

type Props = {
    studentId: string;
    applications: StudentApplication[] | null;
    jobs: StudentDrive[];
    feedback: DriveFeedback[] | null;
    refresh: (studentId: string) => Promise<void>;
};

export function MyApplications({ studentId, applications, jobs, feedback, refresh }: Props) {
    const [live, setLive] = useState(false);
    const [practice, setPractice] = useState<{ application: string; title: string; job?: StudentDrive } | null>(null);
    // Keep a draft mounted if a background history refresh fails during editing.
    const [editing, setEditing] = useState<{ jobId: string; title: string; review?: DriveFeedback } | null>(null);
    const [receipt, setReceipt] = useState<{ jobId: string; message: string } | null>(null);

    useEffect(() => {
        let active = true;
        let connected = false;
        const reload = () => { if (active) void refresh(studentId); };
        // A previous dashboard session can still be unsubscribing during a quick remount.
        const channel = supabase.channel("application-history-" + studentId + "-" + crypto.randomUUID())
            .on("postgres_changes", {
                event: "INSERT", schema: "public", table: "application_events", filter: "student_id=eq." + studentId,
            }, reload)
            .on("system", {}, message => {
                // The channel can join before Postgres starts delivering changes.
                if (!active || message.extension !== "postgres_changes") return;
                connected = message.status === "ok";
                setLive(connected);
                if (connected) reload();
            })
            .subscribe(status => {
                if (!active || status === "SUBSCRIBED") return;
                connected = false;
                setLive(false);
            });
        const onVisible = () => { if (!document.hidden) reload(); };
        const fallback = window.setInterval(() => { if (!connected) onVisible(); }, 30000);
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("online", reload);
        return () => {
            active = false;
            window.clearInterval(fallback);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", reload);
            void supabase.removeChannel(channel);
        };
    }, [studentId, refresh]);

    const drives = new Map(jobs.map(job => [job.id, job]));
    const reviews = new Map(feedback?.map(item => [item.job_id, item]));
    const [now] = useDriveClock((applications ?? []).flatMap(app =>
        app.interview_end_at ? [{ deadline: app.interview_end_at }] : []));
    const interviews = activeInterviews(applications ?? [], now);
    return (
        <section id="my-applications" aria-labelledby="history-title" className="scroll-mt-6 space-y-4">
            {practice && <MockInterview {...practice} studentId={studentId} close={() => setPractice(null)} />}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="history-title" className="text-xl font-bold text-gray-900">My Applications</h2>
                <ProjectReviewButton title="Private practice" />
                <div className="flex items-center gap-3 text-xs">
                    <span role="status" className={live && applications ? "text-emerald-800" : "text-slate-600"}>
                        {applications && (live ? "● Live updates" : "Checking every 30 seconds")}
                    </span>
                    <button type="button" className="font-semibold text-indigo-700 hover:underline"
                        onClick={() => void refresh(studentId)}>Refresh</button>
                </div>
            </div>
            {interviews.length > 0 && (
                <section aria-label="Interview schedule" className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4">
                    <h3 className="font-bold text-indigo-950">Interview schedule</h3>
                    <ol className="mt-2 divide-y divide-indigo-100 text-sm text-indigo-950">
                        {interviews.map(app => {
                            const drive = drives.get(app.job_id);
                            return <li key={app.id} className="py-3 [overflow-wrap:anywhere]">
                                <p className="font-bold">{formatInterviewTime(app.interview_at, app.interview_end_at)}</p>
                                <a href={"#application-" + app.job_id} className="font-semibold text-indigo-700 hover:underline">
                                    {[drive?.company_name, drive?.title, app.interview_round].filter(Boolean).join(" · ")}
                                </a>
                                <InterviewDetails interview={app} />
                            </li>;
                        })}
                    </ol>
                </section>
            )}
            {!applications ? <p role="alert" className="text-red-800">Application history could not load. Please refresh.</p>
                : !applications.length ? <Empty title="No applications yet" icon={ListChecks}>
                    Your progress, interview dates and results will appear here.
                    <a href="#campus-drives">Explore drives →</a>
                </Empty> : (
                    <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white shadow-sm" aria-live="polite">
                        {applications.map(app => {
                            const job = drives.get(app.job_id);
                            const events = [...app.application_events].sort((a, b) => b.id - a.id);
                            const latest = events[0];
                            const color = app.status === "accepted" ? "bg-emerald-100 text-emerald-900"
                                : finalStages.has(app.status) ? "bg-slate-100 text-slate-800"
                                : app.status === "offered" ? "bg-amber-100 text-amber-900" : "bg-indigo-50 text-indigo-800";
                            return (
                                <div key={app.id} id={"application-" + app.job_id} className="space-y-3 p-5 text-sm text-slate-700 [overflow-wrap:anywhere]">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <p className="font-semibold text-indigo-700">{job?.company_name ?? "Campus placement"}</p>
                                            <h3 className="mt-1 text-lg font-bold text-slate-900">{job?.title ?? "Campus drive"}</h3>
                                            <p className="mt-1 text-xs text-slate-600">Applied {formatStageTime(app.applied_at)}</p>
                                        </div>
                                        <span className={"rounded-lg px-3 py-1.5 text-xs font-bold " + color}>
                                            {finalStages.has(app.status) && "Final result · "}{stageNames[app.status] ?? app.status}
                                        </span>
                                    </div>
                                    <button type="button" className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 font-semibold text-indigo-800 hover:bg-indigo-100"
                                        onClick={() => setPractice({ application: app.id, job,
                                            title: [job?.company_name, job?.title].filter(Boolean).join(" · ") || "Campus drive" })}>
                                        Mock interview
                                    </button>
                                    <span className="ml-2 inline-block">
                                        <ProjectReviewButton application={app.id}
                                            title={[job?.company_name, job?.title].filter(Boolean).join(" · ") || "Campus application"} />
                                    </span>
                                    {!job?.cancelled_at && <EvidenceButton studentId={studentId} application={app.id} title={job?.title || "Campus drive"} />}
                                    {job?.cancelled_at && <p className="rounded-lg bg-rose-50 p-3 text-rose-900">
                                        Drive cancelled · {job.cancellation_reason}
                                    </p>}
                                    {app.status === "offered" && <a href="#official-offers" className="inline-block font-semibold text-indigo-700 underline">Review your offer</a>}
                                    {app.status === "interviewing" && (
                                        <div className="space-y-1 rounded-xl bg-indigo-50 p-4 text-indigo-950">
                                            {app.interview_at ? <>
                                                <p className="font-bold">{app.interview_round} · {formatInterviewTime(app.interview_at, app.interview_end_at)}</p>
                                                <InterviewDetails interview={app} />
                                                {app.interview_note && <p className="whitespace-pre-wrap">{app.interview_note}</p>}
                                            </> : <p>{latest?.kind === "cancelled" ? "Interview cancelled. Awaiting an update from HR." : "Interview details pending."}</p>}
                                        </div>
                                    )}
                                    {feedbackResults.has(app.status) && (feedback ?
                                        <StudentFeedback review={reviews.get(app.job_id)} message={receipt?.jobId === app.job_id ? receipt.message : undefined}
                                            onEdit={() => {
                                                setReceipt(null);
                                                setEditing({
                                                    jobId: app.job_id, review: reviews.get(app.job_id),
                                                    title: [job?.company_name, job?.title].filter(Boolean).join(" · ") || "Campus drive",
                                                });
                                            }} />
                                        : <p role="alert" className="text-red-800">Feedback unavailable. Refresh My Applications to try again.</p>
                                    )}
                                    {app.rules_accepted_at && app.accepted_rules && (
                                        <details className="text-xs text-slate-600">
                                            <summary className="cursor-pointer font-medium text-indigo-700">
                                                Placement rules accepted · <time dateTime={app.rules_accepted_at}>{formatStageTime(app.rules_accepted_at)}</time>
                                            </summary>
                                            <p className="mt-3 font-semibold">Rules accepted for this application · Version {app.rules_version}</p>
                                            <ul className="mt-2 list-disc space-y-1 pl-5">
                                                {app.accepted_rules.map((rule, i) => <li key={i}>{rule}</li>)}
                                            </ul>
                                        </details>
                                    )}
                                    <details>
                                        <summary className="cursor-pointer font-semibold text-indigo-700">
                                            View timeline{latest && <span className="ml-2 inline-block text-xs font-normal text-slate-500">Updated {formatStageTime(latest.recorded_at)}</span>}
                                        </summary>
                                        <ol className="ml-1 mt-4 space-y-4 border-l border-indigo-200 pl-5">
                                            {events.map(event => (
                                                <li key={event.id} className="relative">
                                                    <span aria-hidden="true" className="absolute -left-[25px] top-1.5 size-2 rounded-full bg-indigo-600" />
                                                    <p className="font-semibold text-slate-900">{eventTitle(event)}</p>
                                                    <time className="text-xs text-slate-500" dateTime={event.recorded_at}>{formatStageTime(event.recorded_at)}</time>
                                                    {event.interview_at && <p className="mt-1">{event.interview_round} · {formatInterviewTime(event.interview_at, event.interview_end_at)} · {event.interview_location}</p>}
                                                    {event.interviewer_name && <p>Interviewer · {event.interviewer_name}</p>}
                                                    {event.interview_note && <p className="whitespace-pre-wrap">{event.interview_note}</p>}
                                                </li>
                                            ))}
                                        </ol>
                                    </details>
                                </div>
                            );
                        })}
                    </div>
                )}
            {editing && <FeedbackEditor {...editing} onClose={() => setEditing(null)}
                onSaved={() => {
                    setEditing(null);
                    setReceipt({ jobId: editing.jobId, message: editing.review ? "Changes saved." : "Feedback submitted. Thank you!" });
                    void refresh(studentId);
                }} />}
        </section>
    );
}
