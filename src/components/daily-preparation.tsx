"use client";

import { useAiLanguage } from "./ai-language";
import { useEffect, useRef, useState } from "react";
import { BookOpen, BrainCircuit, CalendarDays, ChevronRight, Clock3, PencilLine } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { dailyPlan, indiaDay, shiftDay, type Preparation } from "@/lib/daily-preparation";
import { skillKey } from "@/lib/skill-matching";
import { dailyMinutes, studyResources, type SkillState } from "@/lib/skill-plan";

type Props = {
    job: string; state: SkillState; missing: string[]; matched: string[]; refresh: number;
    study: (skill: string) => void; quiz: (skill: string) => void; onMinutes: (minutes: number) => void;
};
type Update = { p_action: "learn" | "exercise"; p_skill: string; p_done: boolean }
    | { p_action: "settings"; p_minutes: number; p_skill: string | null; p_deadline: string | null };

const input = "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 text-sm font-normal text-slate-950";
const link = "inline-flex items-center gap-1 py-1.5 font-semibold text-indigo-700 hover:underline disabled:opacity-60";


export function DailyPreparation({ job, state, matched, missing, refresh, study, quiz, onMinutes }: Props) {
    const { language, t } = useAiLanguage();
    const date = (s: string) => new Date(s).toLocaleDateString(language === "kn" ? "kn-IN" : "en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
    const [data, setData] = useState<Preparation | null>(null);
    const [saving, setSaving] = useState<Update | null>(null);
    const busy = !!saving;
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [editing, setEditing] = useState(false);
    const version = useRef(0);
    const revision = state.revision;

    useEffect(() => {
        const controller = new AbortController();
        const current = ++version.current;
        async function read() {
            const result = await supabase.rpc("student_preparation", { p_job: job, p_revision: revision })
                .abortSignal(controller.signal);
            if (controller.signal.aborted || version.current !== current) return;
            if (result.error || !result.data) {
                setError("Could not refresh your daily plan. Your saved quizzes and lessons are still available.");
                return;
            }
            setData(result.data);
            setError("");
            onMinutes(result.data.settings?.minutes ?? 0);
        }
        void read();
        const initial = indiaDay();
        const tick = window.setInterval(() => {
            if (indiaDay() !== initial) setReload(n => n + 1);
        }, 60000);
        return () => { controller.abort(); window.clearInterval(tick); };
    }, [job, revision, refresh, reload, onMinutes]);

    async function save(change: Update) {
        if (!data || busy) return;
        const current = ++version.current;
        setSaving(change);
        setError("");
        try {
            const result = await supabase.rpc("student_preparation", {
                p_job: job, p_revision: revision, p_day: data.today, ...change,
            });
            if (result.error || !result.data) {
                setError(result.error?.code === "PT409" ? "Your day or profile changed. Reopen Skill gap analysis." :
                    "Could not confirm that change. Refresh your plan before retrying.");
            } else if (version.current === current) {
                setData(result.data);
                setEditing(false);
                onMinutes(result.data.settings?.minutes ?? 0);
            } else setReload(n => n + 1);
        } catch {
            setError("Unable to save. Refresh your plan and try again.");
        } finally {
            setSaving(null);
        }
    }

    const plan = data && dailyPlan(data, { missing, matched, plan: state.plan, key: skillKey, language });
    const today = plan?.schedule[0];
    const warning = error && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-950">{t(error)}{" "}
        <button type="button" className="font-semibold underline" onClick={() => setReload(n => n + 1)}>{t("Refresh plan")}</button></p>;
    if (!data || !plan) return warning || <p role="status">{t("Planning today’s practice…")}</p>;
    if (!today) return <p>{t("No published skill is available for practice.")}</p>;
    const { row, reason } = today;
    const { skill, gap, check, signal } = row;
    const focus = signal ?? plan.general;
    const { learn, exercise } = plan.blocks;
    const lesson = studyResources(skillKey(skill)).direct[0];
    const timeLeft = plan.deadline && plan.deadline <= shiftDay(data.today, 2);
    return <section data-daily-preparation className="scroll-mt-40 overflow-hidden rounded-2xl border border-indigo-100 bg-white shadow-sm"
        aria-label={t("Daily preparation")} tabIndex={-1}>
        <div className="bg-gradient-to-br from-indigo-950 via-indigo-900 to-indigo-700 p-4 text-white sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-semibold"><CalendarDays size={17}/> {t("Today’s preparation ·")} {date(data.today)}</h3>
                <button type="button" className="rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25"
                    aria-expanded={editing} disabled={busy} onClick={() => setEditing(!editing)}>{editing ? t("Cancel") : t("Edit goal")}</button>
            </div>
            <h4 className="mt-3 text-2xl font-bold">{skill}</h4>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-indigo-100">
                <Clock3 size={14}/>{plan.minutes} {t("min ·")} {t(reason)}
            </p>
            {plan.deadline && <p className="mt-2 text-xs text-indigo-100">
                {timeLeft ? t("Short plan · ") : ""}{data.interview === plan.deadline ? t("Interview") : t("Goal")} {t("on")} {date(plan.deadline)} · IST
            </p>}
            <div className="mt-4 flex items-center gap-3" role="progressbar" aria-label={t("Today’s tasks")} aria-valuenow={row.done} aria-valuemin={0} aria-valuemax={3}>
                {[0,1,2].map(i => <span key={i} className={"h-1.5 flex-1 rounded-full " + (i < row.done ? "bg-emerald-300" : "bg-white/25")} />)}
                <span className="whitespace-nowrap text-xs font-semibold">{row.done} {t("of 3")}</span>
            </div>
        </div>
        {warning}
        {busy && <span role="status" className="sr-only">{t("Saving preparation…")}</span>}
        {editing && <form className="grid grid-cols-1 gap-3 border-b border-indigo-100 bg-indigo-50/60 p-4 sm:grid-cols-2"
            onSubmit={event => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                void save({ p_action: "settings", p_skill: String(fields.get("focus")) || null,
                    p_minutes: Number(fields.get(t("minutes"))), p_deadline: String(fields.get("deadline")) || null });
            }}>
            <label className="min-w-0 font-medium sm:col-span-2">{t("Practice focus")}
                <select name="focus" className={input} defaultValue={data.settings?.focus ?? ""}>
                    <option value="">{t("Automatic · prioritise revision")}</option>
                    {plan.rows.map(r => <option key={r.skill}>{r.skill}</option>)}
                </select>
            </label>
            <label className="min-w-0 font-medium">{t("Study time")}
                <select name="minutes" className={input} defaultValue={plan.minutes}>
                    {dailyMinutes.map(n => <option key={n} value={n}>{n} {t("minutes per day")}</option>)}
                </select>
            </label>
            <label className="min-w-0 font-medium">{t("Target date (optional)")}
                <input className={input} name="deadline" type="date" min={data.today} max={shiftDay(data.today,365)}
                    defaultValue={data.settings?.deadline && data.settings.deadline >= data.today ? data.settings.deadline : ""}/>
            </label>
            <p className="text-xs leading-5 sm:col-span-2">{t("An earlier scheduled interview shortens the plan. Clear the date for a rolling week.")}</p>
            <button disabled={busy} className="rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? t("Saving…") : t("Save goal")}</button>
        </form>}
        <div className="space-y-3 p-4 sm:px-5">
            <div className="space-y-1 text-sm leading-6 text-slate-700" aria-live="polite">
                {gap && <p><strong>{t("Revisit")} {gap.topic}.</strong> {t("You missed this topic in a previous quiz.")}</p>}
                {focus && <p><strong>{focus.track === "hr" ? "HR" : t("Technical")} {t("interview ·")} {t(focus.label)}.</strong> {t(focus.exercise)}</p>}
                {!gap && !focus && !row.latest && <p>{t("Start with a short lesson, try the exercise and take five questions to check your level.")}</p>}
                {row.latest && <p>{t("Latest quiz")} <strong>{row.latest.score}%</strong> · {check.due <= data.today ? t("Review due today") : t("Review on ") + date(check.due)}</p>}
                {row.done === 3 && <p className="font-semibold text-emerald-800">{t("Today’s practice is complete.")}</p>}
            </div>
            <div className="divide-y divide-slate-100 border-y border-slate-100">
                <div className="py-3">
                    <label className="flex items-center gap-2 font-semibold text-slate-950">
                        <input type="checkbox" className="size-5 accent-indigo-600" checked={saving?.p_action === "learn" ? saving.p_done : row.learned} disabled={busy}
                            onChange={e => void save({ p_action: "learn", p_skill: skill, p_done: e.target.checked })}/>
                        {t("Learn ·")} {learn} {t("min")}
                    </label>
                    {lesson && <a className="mt-2 block text-indigo-700 hover:underline" href={lesson.url} target="_blank" rel="noopener noreferrer">{lesson.name} ↗</a>}
                    <button className={link} onClick={() => study(skill)}><BookOpen size={15}/> {t("Videos, reading and AI notes")} <ChevronRight size={15}/></button>
                </div>
                <div className="py-3">
                    <label className="flex items-center gap-2 font-semibold text-slate-950">
                        <input type="checkbox" className="size-5 accent-indigo-600" checked={saving?.p_action === "exercise" ? saving.p_done : row.exercised} disabled={busy}
                            onChange={e => void save({ p_action: "exercise", p_skill: skill, p_done: e.target.checked })}/>
                        {t("Apply ·")} {exercise} {t("min")}
                    </label>
                    <p className="mt-2 leading-6">{row.exercise === focus?.exercise ? language === "kn" ? skill + " ವಿಷಯದ ಹೊಸ ಉದಾಹರಣೆಗೆ ಮೇಲಿನ ಪ್ರಶ್ನೆ ಬಳಸಿ. ಪಾಠದೊಂದಿಗೆ ಪರಿಶೀಲಿಸಿ." : "Use the interview prompt above with a fresh example of " + skill + ". Check it against the lesson." : t(row.exercise)}</p>
                </div>
                <div className="py-3">
                    <p className="flex items-center gap-2 font-semibold text-slate-950"><BrainCircuit size={19}/>{row.tested ? t("Quiz complete") : t("Check recall · 10 min")}</p>
                    <button className={link} onClick={() => quiz(skill)}>{row.active ? t("Resume quiz") : row.tested ? t("Review result") : gap ? t("Reassess missed topics") : t("Open quiz")} <ChevronRight size={15}/></button>
                </div>
            </div>
            <details>
                <summary className="cursor-pointer font-semibold text-indigo-800">{t("Study schedule ·")} {plan.schedule.length} {plan.schedule.length === 1 ? t("day") : t("days")}</summary>
                <ol className="mt-2 divide-y divide-slate-100">{plan.schedule.map(item => <li className="flex flex-wrap justify-between gap-2 py-2" key={item.day}>
                    <strong>{date(item.day)} · {item.row.skill}</strong><span>{t(item.reason)}</span>
                    <p className="w-full leading-5">{t(item.task)}</p>
                    <button className={link} onClick={() => study(item.row.skill)}>{t("Study")} {item.row.skill} <ChevronRight size={15}/></button>
                </li>)}</ol>
                <p className="text-xs leading-5">{t("Each day includes")} {learn} {t("minutes of study,")} {exercise} {t("minutes of practice and a 10-minute quiz. Topics adapt after each result.")}</p>
            </details>
            <details>
                <summary className="cursor-pointer font-semibold text-indigo-800">{t("Mastery ·")} {plan.retained} {t("of")} {plan.rows.length} {t("retained ·")} {plan.due} {t("due")}</summary>
                <p className="mt-2 text-xs leading-5">{plan.activeDays}{t(" active days in the last week. Scoring 80% twice at least a week apart unlocks a four-week recall check. Each day counts once.")}</p>
                <ul className="mt-2 divide-y divide-slate-100">{plan.rows.map(r => <li key={r.skill} className="py-2">
                    <div className="flex flex-wrap justify-between gap-2"><strong>{r.skill}</strong><span>{t(r.check.label)}</span></div>
                    {r.latest && <p className="mt-1 text-xs">{r.latest.score}%{r.check.change !== null && " · " + (r.check.change > 0 ? "+" : "") + r.check.change + t(" points since previous day tested")} · {r.check.due <= data.today ? t("Due now") : t("Due ") + date(r.check.due)}</p>}
                    <button className={link} onClick={() => quiz(r.skill)}><PencilLine size={14}/> {t("Practise")} {r.skill}</button>
                </li>)}</ul>
            </details>
            <p className="text-xs leading-5 text-slate-500">{t("Private to you. Uses this drive’s quiz topics and interview criteria. Only a submitted quiz updates your score.")}</p>
        </div>
    </section>;
}
