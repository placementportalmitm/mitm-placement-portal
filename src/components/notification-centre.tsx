"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { noticeTitles } from "@/lib/drive-management";
import { placementNotice } from "@/lib/placement-suspensions";
import { supabase } from "@/lib/supabase";
import { disableAlerts, enableAlerts, hasAlerts, supportsAlerts } from "@/lib/browser-alerts";
import { eventTitle, formatInterviewTime, formatStageTime } from "@/lib/application-history";
import type { StudentDrive } from "./drive-details";

type Notice = {
    id: string;
    job_id: string | null;
    placement_reason: string | null;
    placement_until: string | null;
    drive_label: string | null;
    drive_summary: string | null;
    drive_deadline: string | null;
    announcement_title: string | null;
    announcement_body: string | null;
    kind: "support" | "announcement" | "placement" | "drive_update" | "drive" | "deadline" | "shortlist" | "interview" | "offer" | "stage";
    created_at: string;
    is_read: boolean;
    event_kind: string | null;
    stage: string | null;
    deadline: string | null;
    interview_at: string | null;
    interview_end_at: string | null;
};

function titleFor(item: Notice) {
    switch (item.kind) {
        case "support": return "Placement support";
        case "announcement": return item.announcement_title;
        case "placement": return placementNotice(item.event_kind);
        case "drive_update": return noticeTitles[item.event_kind as keyof typeof noticeTitles] ?? "Campus drive updated";
        case "drive": return "New eligible drive";
        case "deadline": return "Eligible drive · Applications closing soon";
        case "shortlist": return "You’ve been shortlisted";
        case "offer": return "Placement offer received";
        default: return eventTitle({ kind: item.event_kind ?? "", status: item.stage ?? "" });
    }
}

type Props = {
    studentId: string;
    jobs: StudentDrive[];
    refresh: (studentId: string) => Promise<void>;
    onRevealDrive: () => void;
};

export function NotificationCentre({ studentId, jobs, refresh, onRevealDrive }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [limit, setLimit] = useState(15);
    const [items, setItems] = useState<Notice[]>([]);
    const [unread, setUnread] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [error, setError] = useState("");
    const [push, setPush] = useState<"off" | "on" | "busy" | "unavailable">("busy");
    const [hint, setHint] = useState("");
    const request = useRef(0);

    const load = useCallback(async () => {
        const sequence = ++request.current;
        let query = supabase.from("student_notifications")
            .select("id,job_id,kind,event_kind,stage,created_at,is_read,deadline,interview_at,interview_end_at,drive_label,drive_summary,drive_deadline,placement_reason,placement_until,announcement_title,announcement_body")
            .eq("student_id", studentId).order("created_at", { ascending: false }).order("id", { ascending: false })
            .limit(limit + 1);
        if (unreadOnly) query = query.eq("is_read", false);
        const [list, count] = await Promise.all([query, supabase.from("student_notifications")
            .select("id", { count: "exact", head: true }).eq("student_id", studentId).eq("is_read", false)]);
        if (sequence !== request.current) return;
        if (list.error || count.error) return setError("Couldn't refresh notifications.");
        setError("");
        setItems(list.data.slice(0, limit));
        setHasMore(list.data.length > limit);
        setUnread(count.count ?? 0);
    }, [studentId, limit, unreadOnly]);

    const open = useCallback(() => {
        if (!dialog.current?.open) dialog.current?.showModal();
        void load();
    }, [load]);

    useEffect(() => {
        let active = true;
        let connected = false;
        const catchUp = () => {
            if (active && !document.hidden) {
                void load();
                void refresh(studentId);
            }
        };
        const message = (e: MessageEvent) => {
            if (e.data === "open-notifications") open();
        };
        queueMicrotask(() => {
            if (!active) return;
            if (location.hash === "#notifications") {
                history.replaceState(null, "", location.pathname + location.search);
                open();
            } else void load();
        });

        // A previous dashboard session can still be unsubscribing during a quick remount.
        const channel = supabase.channel("student-inbox-" + studentId + "-" + crypto.randomUUID())
            .on("postgres_changes", {
                schema: "public", table: "student_notifications", event: "*", filter: "student_id=eq." + studentId,
            }, payload => {
                if (!active) return;
                void load();
                if (payload.eventType === "INSERT" && (payload.new.deadline || payload.new.kind === "drive_update" || payload.new.kind === "placement")) void refresh(studentId);
            })
            .on("system", {}, event => {
                if (event.extension !== "postgres_changes" || !active) return;
                connected = event.status === "ok";
                if (connected) catchUp();
            })
            .subscribe(status => { if (status !== "SUBSCRIBED") connected = false; });
        const timer = window.setInterval(() => { if (!connected) catchUp(); }, 30000);
        document.addEventListener("visibilitychange", catchUp);
        window.addEventListener("online", catchUp);
        navigator.serviceWorker?.addEventListener("message", message);
        return () => {
            active = false;
            // The next load supersedes any requests still in flight.
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", catchUp);
            window.removeEventListener("online", catchUp);
            navigator.serviceWorker?.removeEventListener("message", message);
            void supabase.removeChannel(channel);
        };
    }, [load, open, refresh, studentId]);

    useEffect(() => {
        let active = true;
        hasAlerts().then(enabled => {
            if (active) setPush(!supportsAlerts() ? "unavailable" : enabled ? "on" : "off");
        }).catch(() => { if (active) setPush("off"); });
        return () => { active = false; };
    }, []);

    async function togglePush() {
        setPush("busy");
        setHint("");
        try {
            if (push === "on") {
                await disableAlerts();
                setPush("off");
            } else {
                const timeout = AbortSignal.timeout(20000);
                const enabled = await Promise.race([
                    enableAlerts(timeout),
                    new Promise<never>((_, reject) => timeout.addEventListener("abort", () => reject(timeout.reason))),
                ]);
                setPush(enabled ? "on" : "off");
                if (!enabled) setHint("Allow notifications in your browser settings to enable alerts.");
            }
        } catch {
            setPush(push);
            setHint("Couldn't connect to browser alerts. Please try again. Your inbox still works.");
        }
    }

    async function markRead(item?: Notice) {
        if (item?.is_read || !items.length) return;
        let query = supabase.from("student_notifications").update({ is_read: true })
            .eq("student_id", studentId).eq("is_read", false);
        query = item ? query.eq("id", item.id) : query.lte("created_at", items[0].created_at);
        const result = await query;
        if (result.error) return setError("Couldn't mark notifications as read.");
        await load();
    }

    const drives = new Map(jobs.map(job => [job.id, job]));
    return <>
        <button type="button" onClick={open} aria-haspopup="dialog"
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2.5 text-sm font-semibold text-indigo-800 hover:bg-indigo-50">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 6 2.5 8h-17C3.5 15 6 15 6 9ZM10 20a2.5 2.5 0 0 0 4 0" />
            </svg>
            Notifications
            <span aria-live="polite" className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs text-white">{unread}<span className="sr-only"> unread</span></span>
        </button>
        <dialog ref={dialog} aria-labelledby="inbox-heading" className="m-auto max-h-[88dvh] w-[min(94vw,34rem)] rounded-2xl bg-white text-sm text-slate-900 shadow-2xl backdrop:bg-slate-950/40">
            <div className="sticky top-0 z-10 space-y-4 border-b border-slate-200 bg-white px-5 pt-5 pb-3">
                <div className="flex items-center justify-between gap-2">
                    <h2 id="inbox-heading" className="text-xl font-bold">Notification Centre</h2>
                    <button type="button" className="rounded-md bg-slate-100 px-3 py-2 font-semibold" onClick={() => dialog.current?.close()}>Close</button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {["All", "Unread (" + unread + ")"].map((label, index) =>
                        <button key={index} type="button" aria-pressed={unreadOnly === Boolean(index)}
                            className="rounded-full px-3 py-1.5 font-semibold text-slate-600 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-800"
                            onClick={() => { setLimit(15); setUnreadOnly(Boolean(index)); }}>{label}</button>)}
                    <button type="button" disabled={!unread} className="ml-auto font-semibold text-indigo-700 disabled:text-slate-400" onClick={() => void markRead()}>Mark all as read</button>
                </div>
            </div>
            {error && <div role="alert" className="p-4 text-red-700">{error} <button onClick={() => void load()} className="underline">Retry</button></div>}
            {!error && !items.length && <p className="p-8 text-center text-slate-600">{unreadOnly ? "You’re all caught up." : "No updates yet. Eligible drives and application updates will appear here."}</p>}
            <ul className="divide-y divide-slate-100">
                {items.map(item => {
                    const job = item.job_id ? drives.get(item.job_id) : undefined;
                    const showDrive = !!item.deadline || (item.kind === "drive_update" && !job?.application_status);
                    const target = item.kind === "offer" ? "official-offers" :
                        showDrive ? "drive-" + item.job_id : "application-" + item.job_id;
                    return <li key={item.id} className={"flex items-start gap-3 px-5 py-4 " + (item.is_read ? "" : "bg-indigo-50/60")}>
                        <span aria-hidden="true" className={"mt-1.5 size-2 shrink-0 rounded-full " + (item.is_read ? "bg-slate-200" : "bg-indigo-600")} />
                        <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
                            {item.kind === "announcement" && <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Placement office</p>}
                            <p className="font-semibold">{titleFor(item)}</p>
                            {item.kind === "support" ? null : item.kind === "announcement" ? <p className="whitespace-pre-wrap leading-6">{item.announcement_body}</p>
                            : item.kind === "placement" ? <>
                                <p className="whitespace-pre-wrap">{item.placement_reason}</p>
                                {item.event_kind === "suspended" && <p className="text-xs text-slate-700">
                                    {item.placement_until ? "Scheduled end · " + formatStageTime(item.placement_until) : "Until the placement office restores eligibility"}
                                </p>}
                            </> : <p>{item.drive_label ?? (job ? [job.company_name, job.title].filter(Boolean).join(" · ") : "Campus drive")}</p>}
                            {item.drive_summary && <p className="text-sm text-slate-700">{item.drive_summary}</p>}
                            {item.drive_deadline && <p className="text-xs">Deadline at this update · {formatStageTime(item.drive_deadline)}</p>}
                            {item.deadline && <p className="text-xs">{job?.application_status ? "Already applied" :
                                "Application deadline · " + formatStageTime(item.deadline)}</p>}
                            {item.interview_at && item.event_kind !== "reminder_retired" && (
                                <p className="text-xs">Interview · {item.event_kind?.startsWith("reminder_")
                                    ? formatStageTime(item.interview_at)
                                    : formatInterviewTime(item.interview_at, item.interview_end_at)}</p>
                            )}
                            <time dateTime={item.created_at} className="block text-xs text-slate-500">{formatStageTime(item.created_at)}</time>
                            <div className="flex flex-wrap justify-between gap-2 pt-1 text-xs font-semibold text-indigo-700">
                                {item.kind === "support" && <a href="#placement-support" onClick={() => {
                                    dialog.current?.close(); void markRead(item);
                                }}>View support →</a>}
                                {job && <a href={"#" + target} onClick={() => {
                                    dialog.current?.close();
                                    if (showDrive && !document.getElementById(target)) {
                                        onRevealDrive();
                                        requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView());
                                    }
                                    void markRead(item);
                                }}>
                                    {item.kind === "offer" ? "View offer" : showDrive ? "View drive" : "View application"} →</a>}
                                {!item.is_read && <button type="button" onClick={() => void markRead(item)}>Mark as read</button>}
                            </div>
                        </div>
                    </li>;
                })}
            </ul>
            {hasMore && <button className="w-full p-3 font-semibold text-indigo-700" onClick={() => setLimit(limit + 15)}>Load older updates</button>}
            <div className="space-y-2 border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs text-slate-600">
                {push === "unavailable" ? <p>Browser alerts aren’t supported here. Updates are saved in your inbox.</p> : <>
                    <button type="button" className="font-bold text-indigo-700" onClick={togglePush} disabled={push === "busy"}>
                        {push === "on" ? "Turn off browser alerts" : push === "off" ? "Enable browser alerts" : "Checking browser alerts…"}
                    </button>
                    <p>Get a private alert on this device when the portal is closed. Signing out turns off alerts on this device.</p>
                    {hint && <p role="status">{hint}</p>}
                </>}
            </div>
        </dialog>
    </>;
}
