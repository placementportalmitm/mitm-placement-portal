"use client";

import { proseLanguage, type AiLanguage } from "@/lib/ai-language";
import { AiLanguageSwitch, useAiLanguage } from "./ai-language";
import { useEffect, useRef, useState } from "react";
import { StudyMaterials } from "./study-materials";
import { DailyPreparation } from "./daily-preparation";
import { SkillAssessment } from "./skill-assessment";
import { supabase } from "@/lib/supabase";
import { skillCoverage, skillKey } from "@/lib/skill-matching";
import { dailyMinutes, dayRange, durations, learningResource, type Budget, type SkillState, type StudyPlan } from "@/lib/skill-plan";
import type { StudentDrive } from "./drive-details";

type Props = { initialSkill?: string; job: StudentDrive; studentId: string; close: () => void };
const secondary = "rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const input = "mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm font-normal text-slate-900";

function Resource({ skill }: { skill: string }) {
    const { t } = useAiLanguage();
    const link = learningResource(skillKey(skill));
    return <a className="font-medium text-indigo-700 hover:underline" href={link.url} target="_blank" rel="noopener noreferrer">
        {link.name} <span aria-hidden="true">↗</span><span className="sr-only"> {t("(opens in a new tab)")}</span>
    </a>;
}

function Comparison({ coverage, study }: { coverage: ReturnType<typeof skillCoverage>; study: (skill: string) => void }) {
    const { t } = useAiLanguage();
    const { matched, missing, profile, total } = coverage;
    if (!total) return <p>{t("This drive has no published skill requirements. Check the job description for details.")}</p>;
    if (!profile.length) return <p>{t("Go to")} <strong>{t("Edit Profile → Technical Skills")}</strong> {t("and save your skills to compare them with this role.")}</p>;
    return <section aria-label={t("Skill comparison")} className="space-y-4">
        <div className="rounded-xl bg-indigo-50 p-4">
            <div className="flex items-baseline justify-between gap-2 text-indigo-950">
                <h3 className="font-semibold">{t("Required skills in your profile")}</h3>
                <span className="shrink-0 text-xl font-bold">{matched.length} {t("of")} {total}</span>
            </div>
            <div className="my-2 h-2 overflow-hidden rounded-full bg-indigo-100">
                <div className="h-full bg-indigo-600" style={{ width: matched.length * 100 / total + "%" }} />
            </div>
            <p className="text-xs leading-5 text-indigo-900">{t("Based on the skills you listed. This does not affect eligibility or recruiter rankings.")}</p>
        </div>
        {!!matched.length && <div>
            <h3 className="font-semibold text-slate-900">{t("Matched skills")}</h3>
            <ul className="mt-2 flex flex-wrap gap-2">{matched.map(skill => <li key={skill} className="rounded-md bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800">
                <span aria-hidden="true">✓ </span>{skill}
            </li>)}</ul>
        </div>}
        {missing.length ? <div>
            <h3 className="font-semibold text-slate-900">{t("Missing from your profile")}</h3>
            <p className="mt-1 text-xs text-slate-600">{t("Already know one of these? Add it in Edit Profile and run the comparison again.")}</p>
            <ul className="mt-2 divide-y divide-slate-100">
                {missing.map(skill => <li key={skill} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="rounded-md bg-amber-50 px-2.5 py-1 font-medium text-amber-950">{skill}</span>
                    <button className="font-semibold text-indigo-700 hover:underline" onClick={() => study(skill)}>{t("Study")} {skill} <span aria-hidden="true">↓</span></button>
                </li>)}
            </ul>
        </div> : <p className="text-emerald-800">{t("All required skills are listed. Build a plan to practise applying them to this role.")}</p>}
    </section>;
}

function Checklist({ plan, completed, busy, toggle, study }: {
    study: (skill: string) => void;
    plan: StudyPlan; completed: number[]; busy: boolean; toggle: (index: number, done: boolean) => void;
}) {
    const { t } = useAiLanguage();
    return <section className="space-y-4" aria-label={t("Saved preparation plan")}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg font-bold text-slate-950">{t("Your")} {plan.days}{t("-day plan")}</h3>
            <span className="text-xs font-semibold text-slate-600">{plan.minutes} {t("min/day ·")} {completed.length} {t("of")} {plan.steps.length} {t("complete")}</span>
        </div>
        <p className="leading-6" lang={proseLanguage(plan.summary)}>{plan.summary}</p>
        <ol className="space-y-3">
            {plan.steps.map((step, i) => <li key={i} className={"space-y-2 rounded-xl border p-4 " +
                (completed.includes(i) ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200")}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-indigo-700">
                    <span>{t(dayRange(plan.days, plan.steps.length, i))} · {step.skill}</span>
                    <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                        <input className="size-4 accent-emerald-600" type="checkbox" checked={completed.includes(i)} disabled={busy}
                            aria-label={t("Complete step ") + (i + 1)} onChange={e => toggle(i, e.target.checked)} />
                        {t("Done")}
                    </label>
                </div>
                <h4 className="font-bold text-slate-950">{step.topic}</h4>
                <p className="leading-6" lang={proseLanguage(step.task)}>{step.task}</p>
                <p className="rounded-lg bg-slate-50 p-3 text-slate-800"><strong className="block">{t("Check your work")}</strong><span lang={proseLanguage(step.checkpoint)}>{step.checkpoint}</span></p>
                <div className="flex flex-wrap justify-between gap-2"><Resource skill={step.skill} />
                    <button className="font-semibold text-indigo-700 hover:underline" onClick={() => study(step.skill)}>{t("Videos and notes")}</button>
                </div>
            </li>)}
        </ol>
        {completed.length === plan.steps.length && <p role="status" className="font-semibold text-emerald-800">
            {t("Plan complete. Add any skills you can now demonstrate to your profile.")}
        </p>}
    </section>;
}

async function generate(studentId: string, job: string, state: SkillState, budget: Budget, language: AiLanguage, signal: AbortSignal) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || session.user.id !== studentId) throw new Error("Sign in again to prepare a plan.");
    const response = await fetch("/api/skill-plan", {
        method: "POST", headers: { "x-recruvia-language": language, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ job, revision: state.revision, id: state.id, ...budget }),
        cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (!response?.ok || !result?.state) throw new Error(result?.error || "Could not reach Gemini. Try again.");
    return result.state as SkillState;
}

export function SkillGap({ job, studentId, close, initialSkill = "" }: Props) {
    const { language, t } = useAiLanguage();
    const dialog = useRef<HTMLDialogElement>(null);
    const pending = useRef<AbortController | null>(null);
    const [state, setState] = useState<SkillState | null>(null);
    const [budget, setBudget] = useState<Budget>({ days: 14, minutes: 30 });
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [editing, setEditing] = useState(false);
    const [quizSkill, setQuizSkill] = useState("");
    const [dailyMinutesOverride, setDailyMinutes] = useState(0);
    const [refresh, setRefresh] = useState(0);
    const practiceBudget = dailyMinutesOverride ? { ...budget, minutes: dailyMinutesOverride } : budget;
    function quiz(skill: string) {
        setQuizSkill(skill);
        const quizzes = dialog.current?.querySelector<HTMLDetailsElement>("details[data-practice-quizzes]");
        if (!quizzes) return;
        quizzes.open = true;
        quizzes.scrollIntoView({ block: "start" });
        quizzes.querySelector("select")?.focus({ preventScroll: true });
    }
    function back() {
        const panel = dialog.current?.querySelector<HTMLElement>('section[data-daily-preparation]');
        panel?.scrollIntoView({ block: "start" });
        panel?.focus({ preventScroll: true });
    }
    const materials = useRef<HTMLDetailsElement>(null);
    const [selected, setSelected] = useState(initialSkill);
    const opened = useRef(false);
    useEffect(() => {
        if (opened.current || !initialSkill || !materials.current || !state) return;
        opened.current = true;
        if (state.required.some(skill => skillKey(skill) === skillKey(initialSkill))) {
            materials.current.open = true;
            materials.current.scrollIntoView({ block: "start" });
            materials.current.querySelector("select")?.focus({ preventScroll: true });
        }
    }, [initialSkill, state]);
    function study(skill: string) {
        setSelected(skill);
        if (materials.current) {
            materials.current.open = true;
            materials.current.scrollIntoView({ block: "start" });
            materials.current.querySelector("select")?.focus({ preventScroll: true });
        }
    }
    const coverage = state && skillCoverage(state.required, state.listed);

    useEffect(() => {
        const modal = dialog.current!;
        modal.showModal();
        return () => {
            pending.current?.abort();
            modal.close();
        };
    }, []);

    useEffect(() => {
        let active = true;
        async function read() {
            const { data, error } = await supabase.rpc("student_skill_plan", { p_action: "read", p_job: job.id });
            if (!active) return;
            if (error || !data) {
                setError("Could not load this comparison. Check that the drive is still available.");
                return;
            }
            setState(data);
            if (data.plan) setBudget({ days: data.plan.days, minutes: data.plan.minutes });
        }
        void read();
        return () => { active = false; };
    }, [job.id, reload]);

    async function run(action: "generate" | "check" | "delete", step?: number, done?: boolean) {
        if (!state || busy || pending.current) return;
        if (action === "delete" && !window.confirm(t("Delete the extended plan and its checklist? Your daily practice and quiz history will stay."))) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(action === "generate" ? "Building your plan with Gemini…" : "Saving…");
        setError("");
        try {
            if (action === "generate") {
                setState(await generate(studentId, job.id, state, budget, language, controller.signal));
            } else {
                if (action === "check" && step !== undefined) {
                    const completed = done ? [...state.completed, step] : state.completed.filter(i => i !== step);
                    setState({ ...state, completed });
                }
                const { data, error } = await supabase.rpc("student_skill_plan", {
                    p_job: job.id, p_action: action, p_revision: state.revision, p_id: state.id, p_step: step, p_complete: done,
                });
                if (error || !data) throw new Error(error?.code === "PT409" ? "Your plan or skills changed. Reload the comparison." : "Could not save your changes.");
                setState(data);
            }
            if (action !== "check") {
                setEditing(false);
                dialog.current?.scrollTo(0, 0);
            }
        } catch (e) {
            if (action === "check") setState(state);
            setError(e instanceof Error ? e.message : "Could not update your plan. Try again.");
            dialog.current?.scrollTo(0, 0);
        } finally {
            pending.current = null;
            setBusy("");
        }
    }

    return <dialog lang={language} ref={dialog} aria-labelledby="gap-title" onCancel={e => { e.preventDefault(); close(); }}
        className="m-auto max-h-[92dvh] w-[94vw] max-w-2xl rounded-2xl bg-white text-left text-sm text-slate-700 shadow-xl backdrop:bg-slate-950/50 [overflow-wrap:anywhere]">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white p-5 sm:px-7">
            <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">{t("Private preparation")}</p>
                <h2 id="gap-title" className="mt-1 text-xl font-bold text-slate-950">{t("Skill gap analysis")}</h2>
                <p className="mt-1 text-slate-600">{[job.company_name, state?.title ?? job.title].filter(Boolean).join(" · ")}</p>
            </div>
            <button className={secondary} onClick={close}>{t("Close")}</button>
        </header>
        <div className="px-5"><AiLanguageSwitch disabled={!!busy} saved/></div>
        <div className="space-y-5 p-5 sm:p-7">
            {error && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900">{t(error)}{" "}
                <button className="font-bold underline" onClick={() => {
                    setError(""); setState(null); setEditing(false); setReload(reload + 1);
                }}>{t("Reload comparison")}</button>
            </div>}
            {!state && !error && <p role="status">{t("Comparing your saved skills…")}</p>}
            {busy === "Saving…" && <p role="status" className="sr-only">{t("Saving…")}</p>}
            {state && coverage && <>
                {!!coverage.total && !!coverage.profile.length && <DailyPreparation key={state.revision}
                    job={job.id} state={state} matched={coverage.matched} missing={coverage.missing} refresh={refresh}
                    study={study} quiz={quiz} onMinutes={setDailyMinutes}/>}
                {state.plan || (coverage.total && coverage.profile.length) ? <details className="rounded-xl bg-indigo-50 p-4">
                    <summary className="cursor-pointer font-semibold text-indigo-900">
                        {t("Skill comparison")} · {coverage.matched.length} {t("of")} {coverage.total} {t("listed")}
                    </summary>
                    <Comparison coverage={coverage} study={study} />
                </details> : <Comparison coverage={coverage} study={study} />}
                {!!coverage.total && !!coverage.profile.length && <SkillAssessment key={state.revision}
                    state={state} job={job.id} studentId={studentId} budget={practiceBudget}
                    selected={quizSkill} select={setQuizSkill} refresh={() => setRefresh(n => n + 1)} back={back}
                    missing={coverage.missing} matched={coverage.matched} study={study} />}
                {!!coverage.total && !!coverage.profile.length && <details ref={materials}
                    className="scroll-mt-36 rounded-xl border border-indigo-100 bg-indigo-50 p-4">
                    <summary className="cursor-pointer font-bold text-indigo-950">{t("Videos, study material and AI notes")}</summary>
                    <button type="button" className="mt-3 font-semibold text-indigo-700" onClick={back}>{t("↑ Today’s preparation")}</button>
                    <StudyMaterials state={state} job={job.id} studentId={studentId} budget={practiceBudget} busy={!!busy}
                        selected={[...coverage.missing, ...coverage.matched].find(s => skillKey(s) === skillKey(selected)) ?? coverage.missing[0] ?? coverage.matched[0]}
                        select={setSelected} />
                </details>}
                {state.plan && !editing && <>
                    <Checklist study={study} plan={state.plan} completed={state.completed} busy={!!busy} toggle={(i, done) => void run("check", i, done)} />
                    <div className="flex flex-wrap justify-between gap-3">
                        <button className={secondary} disabled={!!busy} onClick={() => { setEditing(true); dialog.current?.scrollTo(0, 0); }}>{t("Change plan")}</button>
                        <button className="font-semibold text-rose-700" disabled={!!busy} onClick={() => void run("delete")}>{t("Delete plan")}</button>
                    </div>
                </>}
                {(!state.plan || editing) && !!coverage.total && !!coverage.profile.length && <section className="space-y-3 border-t border-slate-200 pt-4">
                    <h3 className="text-base font-bold text-slate-950">{t("Extended Gemini study plan")}</h3>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="font-medium">{t("Study period")}
                            <select className={input} disabled={!!busy} value={budget.days} onChange={e => setBudget({ ...budget, days: Number(e.target.value) })}>
                                {durations.map(n => <option key={n} value={n}>{n} {t("days")}</option>)}
                            </select>
                        </label>
                        <label className="font-medium">{t("Time per day")}
                            <select className={input} disabled={!!busy} value={budget.minutes} onChange={e => setBudget({ ...budget, minutes: Number(e.target.value) })}>
                                {dailyMinutes.map(n => <option key={n} value={n}>{n} {t("minutes")}</option>)}
                            </select>
                        </label>
                    </div>
                    <p className="text-xs leading-5 text-slate-600">{t("Gemini uses your programme, listed skills, job requirements, practice focus and study time to suggest exercises. Check its advice against the learning resources. Your saved plan is private to you.")}</p>
                    {coverage.missing.length > 6 && <p>{t("Gemini will prioritize six skills for this plan.")}</p>}
                    {editing && <p className="font-medium text-amber-900">{t("A new plan replaces your current plan and resets its checklist.")}</p>}
                    <button disabled={!!busy} className="w-full rounded-lg bg-indigo-600 p-3 font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                        onClick={() => void run("generate")}>
                        {t(busy) || (editing ? t("Replace plan") : t("Generate plan with Gemini"))}
                    </button>
                    {editing && <button disabled={!!busy} className={secondary} onClick={() => setEditing(false)}>{t("Keep current plan")}</button>}
                </section>}
            </>}
        </div>
    </dialog>;
}
