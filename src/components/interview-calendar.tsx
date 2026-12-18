import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatInterviewTime, fromCampusInput, monthDays, toCampusInput, type Interview } from "@/lib/application-history";
import { InterviewDetails } from "./interview-details";
import { EvaluationButton, EvaluationDialog } from "./interview-evaluations";
import { InterviewEditor } from "./interview-editor";

type Booking = Interview & {
    id: string;
    updated_at: string;
    interview_at: string;
    interview_end_at: string;
    job: { title: string };
    student: { full_name: string; usn: string } | null;
};
const monthName = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
const control = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50";

function shiftMonth(month: string, by: number) {
    const date = new Date(month + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + by);
    return date.toISOString().slice(0, 7);
}

export function InterviewCalendar({ recruiterId, onBack }: { recruiterId: string; onBack: () => void }) {
    const today = toCampusInput(new Date().toISOString()).slice(0, 10);
    const [month, setMonth] = useState(today.slice(0, 7));
    const [day, setDay] = useState("");
    const [panel, setPanel] = useState("");
    const [revision, setRevision] = useState(0);
    const [evaluating, setEvaluating] = useState<Booking | null>(null);
    const [bookings, setBookings] = useState<Booking[] | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    function refresh(nextMonth = month, nextDay = day, message = "") {
        setBookings(null);
        setError("");
        setNotice(message);
        setMonth(nextMonth);
        setDay(nextDay);
        setPanel("");
        setRevision(r => r + 1);
    }

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            const rows: Booking[] = [];
            const start = fromCampusInput(month + "-01T00:00")!;
            const end = fromCampusInput(shiftMonth(month, 1) + "-01T00:00")!;
            for (;;) {
                const { data, error } = await supabase.from("applications")
                    .select(`id,updated_at,interview_at,interview_end_at,interview_round,interview_location,
                        interview_note,interviewer_name,interview_url,job:jobs!inner(title,recruiter_id),student:students(full_name,usn)`)
                    .eq("job.recruiter_id", recruiterId).eq("status", "interviewing")
                    .gte("interview_at", start).lt("interview_at", end)
                    .order("interview_at").order("id").range(rows.length, rows.length + 499).abortSignal(controller.signal);
                if (controller.signal.aborted) return;
                if (error) throw error;
                rows.push(...data as unknown as Booking[]);
                if (data.length < 500) break;
            }
            setBookings(rows);
        }
        void load().catch(() => { if (!controller.signal.aborted) setError("Could not load the calendar. Refresh to try again."); });
        return () => controller.abort();
    }, [recruiterId, month, revision]);

    async function edit(row: Booking, changes: Interview): Promise<"conflict" | void> {
        const { error } = await supabase.from("applications").update(changes)
            .eq("id", row.id).eq("updated_at", row.updated_at).eq("status", "interviewing").select("id").single();
        if (error?.code === "23P01") return "conflict";
        if (error) {
            refresh(month, day, "Could not save that change. Check the refreshed calendar before retrying.");
            return;
        }
        const next = changes.interview_at ? toCampusInput(changes.interview_at).slice(0, 10) : "";
        refresh(next.slice(0, 7) || month, next, next ? "Interview updated." : "Interview cancelled.");
    }

    const panels = Array.from(new Set(bookings?.map(item => item.interviewer_name).filter(Boolean))).sort();
    const scoped = (bookings ?? []).filter(row => !panel || row.interviewer_name === panel);
    const daily = new Map<string, number>();
    for (const row of scoped) {
        const date = toCampusInput(row.interview_at).slice(0, 10);
        daily.set(date, (daily.get(date) ?? 0) + 1);
    }
    const agenda = scoped.filter(row => !day || toCampusInput(row.interview_at).startsWith(day));
    return (
        <section aria-label="Interview calendar" className="space-y-5 text-sm text-slate-800">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <button type="button" onClick={onBack} className="mb-2 font-semibold text-indigo-700">← Back to drives</button>
                    <h2 className="text-2xl font-bold text-slate-950">Interview calendar</h2>
                    <p className="mt-1 text-slate-600">Scheduled interviews across your drives · All times in IST</p>
                </div>
                <div className="flex w-full min-w-0 gap-2 sm:w-auto">
                    <select className="min-w-0 flex-1 truncate rounded-lg border border-slate-200 bg-white px-3 py-2 sm:max-w-xs"
                        aria-label="Filter by interviewer" value={panel} onChange={e => setPanel(e.target.value)}>
                        <option value="">All interviewers</option>
                        {panels.map(name => name && <option key={name}>{name}</option>)}
                    </select>
                    <button type="button" className={control} onClick={() => refresh()}>Refresh</button>
                </div>
            </div>
            <div className="grid items-start gap-5 lg:grid-cols-[0.95fr_1.2fr]">
                <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-5">
                    <div className="mb-5 flex items-center justify-between gap-1">
                        <button className={control} aria-label="Previous month" onClick={() => refresh(shiftMonth(month, -1), "")}>←</button>
                        <h3 className="text-base font-bold">{monthName.format(new Date(month + "-01T00:00:00Z"))}</h3>
                        <button className={control} aria-label="Next month" onClick={() => refresh(shiftMonth(month, 1), "")}>→</button>
                    </div>
                    <div className="grid grid-cols-7 gap-1 text-center text-xs">
                        {["Mo","Tu","We","Th","Fr","Sa","Su"].map(d => <span key={d} className="pb-2 font-semibold text-slate-500">{d}</span>)}
                        {monthDays(month).map((date, i) => date ?
                            <button key={date} aria-label={date + ", " + (daily.get(date) ?? 0) + " scheduled"} aria-pressed={day === date}
                                onClick={() => setDay(day === date ? "" : date)}
                                className={"flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg font-semibold hover:ring-1 hover:ring-indigo-400 " +
                                    (day === date ? "bg-indigo-600 text-white" : daily.has(date) ? "bg-indigo-50 text-indigo-800" : "text-slate-600") +
                                    (today === date ? " ring-1 ring-indigo-400" : "")}>
                                {Number(date.slice(-2))}
                                {daily.has(date) && <span className="rounded-full bg-indigo-100 px-1.5 text-[10px] text-indigo-900">{daily.get(date)}</span>}
                            </button> : <span key={i} />)}
                    </div>
                    <div className="mt-4 flex justify-between">
                        <button className={control} onClick={() => refresh(today.slice(0, 7), today)}>Today</button>
                        <button className={control} onClick={() => setDay("")}>Full month</button>
                    </div>
                </div>
                <div className="min-w-0 space-y-3">
                    <h3 className="font-bold">{day ? new Date(day + "T00:00:00Z").toLocaleDateString("en-IN", { dateStyle: "long", timeZone: "UTC" }) : "Monthly agenda"}{bookings && " · " + agenda.length}</h3>
                    {notice && <p role="status" className="rounded-lg bg-indigo-50 p-3">{notice}</p>}
                    {error ? <p role="alert" className="text-red-800">{error}</p> : !bookings ? <p>Loading interviews…</p> :
                        !agenda.length ? <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center">No interviews scheduled for this view.</p> :
                        agenda.map(row => (
                            <article className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm [overflow-wrap:anywhere]" key={row.id}>
                                <p className="font-semibold text-indigo-700">{formatInterviewTime(row.interview_at, row.interview_end_at)}</p>
                                <h4 className="text-base font-bold text-slate-950">{row.student?.full_name ?? "Applicant"} · {row.student?.usn}</h4>
                                <p>{row.job.title} · {row.interview_round}</p>
                                <InterviewDetails interview={row} />
                                {row.interview_note && <p className="whitespace-pre-wrap text-slate-600">{row.interview_note}</p>}
                                <EvaluationButton onClick={() => setEvaluating(row)} />
                                <InterviewEditor key={row.updated_at} interview={row} name={row.student?.full_name}
                                    showTime={false} onSave={details => edit(row, details)} />
                            </article>
                        ))}
                </div>
            </div>
            {evaluating && <EvaluationDialog applicant={evaluating} title={evaluating.job.title} onClose={() => setEvaluating(null)} />}
        </section>
    );
}
