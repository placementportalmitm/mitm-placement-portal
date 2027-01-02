"use client";

import { proseLanguage } from "@/lib/ai-language";
import { useAiLanguage } from "./ai-language";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { mastery, missed, type Assessment, type Result } from "@/lib/skill-assessment";
import { parseSkills } from "@/lib/skill-matching";
import type { SkillState, Budget } from "@/lib/skill-plan";

type Props = {
    selected: string; select: (skill: string) => void;
    refresh: () => void; back: () => void;
    state: SkillState; job: string; studentId: string; budget: Budget;
    missing: string[]; matched: string[]; study: (skill: string) => void;
};
const button = "rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const link = "font-semibold text-indigo-700 hover:underline disabled:opacity-50";
const letters = ["A", "B", "C", "D"];

function Feedback({ result, study }: { result: Result; study: () => void }) {
    const { t } = useAiLanguage();
    const gaps = missed(result);
    return <div className="space-y-3">
        <h4 className="font-bold text-slate-950">{t("Latest result ·")} {result.score / 20} {t("of 5 correct")}</h4>
        <div className="space-y-2 rounded-xl bg-indigo-50 p-4">
            <h5 className="font-bold text-indigo-950">{gaps.length ? t("Your revision plan") : t("Ready for a new challenge")}</h5>
            {gaps.length ? <ol className="list-decimal space-y-2 pl-5 leading-6">
                {gaps.map(q => <li key={q.question}><strong>{q.topic}</strong> · {q.revision}</li>)}
            </ol> : <p>{t("Try solving a similar problem without help. Explain the trade-offs, then take another quiz.")}</p>}
            <button type="button" className={link} onClick={study}>{t("Open lessons and revision notes ↓")}</button>
        </div>
        <details>
            <summary className={"cursor-pointer " + link}>{t("Review all five answers")}</summary>
            <ol className="mt-3 space-y-3">{result.questions.map((item, i) => {
                const right = result.answers[i] === item.correct;
                return <li key={i} className="space-y-2 rounded-lg border border-slate-200 p-3 leading-6">
                    <p className="font-semibold">{i + 1}. {item.question}</p>
                    <p className={right ? "text-emerald-800" : "text-rose-800"}>{right ? t("Correct") : t("Your choice")} · {item.choices[result.answers[i]]}</p>
                    {!right && <p className="text-emerald-800">{t("Correct answer ·")} {item.choices[item.correct]}</p>}
                    <p>{item.explanation}</p>
                </li>;
            })}</ol>
        </details>
    </div>;
}

function Practice({ state, job, studentId, budget, skill, study, refresh, back }: Props & { skill: string }) {
    const { language, t } = useAiLanguage();
    const levelLabel = (value: string) => value === "Applied" && language === "kn" ? "ಪ್ರಾಯೋಗಿಕ" : t(value);
    const [data, setData] = useState<Assessment | null>(null);
    const [answers, setAnswers] = useState<number[]>([-1, -1, -1, -1, -1]);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [index, setIndex] = useState(0);
    const request = useRef<AbortController | null>(null);
    const panel = useRef<HTMLDivElement>(null);
    const questionPanel = useRef<HTMLFieldSetElement>(null);
    const revision = state.revision;
    const canStart = skill.length <= 100;

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            const { data, error } = await supabase.rpc("skill_assessment", {
                p_job: job, p_skill: skill, p_revision: revision,
            }).abortSignal(controller.signal);
            if (controller.signal.aborted) return;
            if (error || !data) {
                setError(error?.code === "PT409" ? "Your profile or drive changed. Reopen Skill gap analysis." : "Could not load your quizzes.");
            } else setData(data);
        }
        void load();
        return () => { controller.abort(); request.current?.abort(); };
    }, [job, skill, revision, reload]);

    function changeQuestion(next: number) {
        setIndex(next);
        requestAnimationFrame(() => {
            panel.current?.scrollIntoView({ block: "start" });
            questionPanel.current?.focus({ preventScroll: true });
        });
    }

    async function run() {
        if (!data || request.current) return;
        const current = new AbortController();
        request.current = current;
        setBusy(data.active ? "Checking answers…" : "Preparing your quiz…");
        setError("");
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session || session.user.id !== studentId) throw Error("Sign in again to continue.");
            if (data.active) {
                const { data: result, error } = await supabase.rpc("skill_assessment", {
                    p_job: job, p_skill: skill, p_revision: revision, p_action: "submit",
                    p_attempt: data.active.id, p_answers: answers,
                }).abortSignal(current.signal);
                if (error || !result) throw Error(error?.code === "PT409"
                    ? "This attempt changed. Reload your progress." : "Could not confirm your result. Reload progress before retrying.");
                setData(result);
            } else {
                const response = await fetch("/api/skill-plan", {
                    method: "POST", cache: "no-store", signal: AbortSignal.any([current.signal, AbortSignal.timeout(55000)]),
                    headers: { "x-recruvia-language": language, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
                    body: JSON.stringify({ job, revision, id: state.id, ...budget, quizIndex: parseSkills(state.required.join(",")).indexOf(skill) }),
                });
                const payload = await response.json();
                if (!response.ok || !payload.practice?.active) throw Error(payload.error || "Could not prepare a quiz.");
                setData(payload.practice);
            }
            refresh();
            setIndex(0);
            setAnswers([-1, -1, -1, -1, -1]);
            panel.current?.scrollIntoView({ block: "start" });
        } catch (e) {
            if (!current.signal.aborted) setError(e instanceof Error && e.name === "Error" ? e.message : "Unable to connect. Please retry.");
        } finally {
            request.current = null;
            if (!current.signal.aborted) setBusy("");
        }
    }

    const active = data?.active;
    const question = active?.questions[index];
    const progress = mastery(data?.history ?? []);
    return <div ref={panel} aria-live="polite" className="scroll-mt-36 space-y-4 [overflow-wrap:anywhere]">
        {error && <div role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900">
            <p>{t(error)}</p>
            <button type="button" className={link} onClick={() => {
                setData(null); setIndex(0); setAnswers([-1,-1,-1,-1,-1]); setError(""); setReload(n => n + 1);
            }}>{t("Reload progress")}</button>
        </div>}
        {!data && !error && <p>{t("Loading practice…")}</p>}
        {data && active && question ? <>
            <div className="flex flex-wrap justify-between gap-2 font-semibold text-indigo-800">
                <span>{levelLabel(active.level)} {t("· Question")} {index + 1} {t("of 5")}</span>
                <span>{answers.filter(n => n >= 0).length} {t("answered")}</span>
            </div>
            <fieldset lang={proseLanguage(question.question)} ref={questionPanel} tabIndex={-1} disabled={!!busy} key={active.id + index} className="min-w-0 space-y-2">
                <legend className="mb-3 font-semibold leading-6 text-slate-950">{question.question}</legend>
                {question.choices.map((choice, i) => <label key={i}
                    className={"flex cursor-pointer items-start gap-3 rounded-lg border p-3 " +
                        (answers[index] === i ? "border-indigo-500 bg-indigo-50" : "border-slate-200 hover:border-indigo-300")}>
                    <input type="radio" className="mt-1 accent-indigo-600" name={"choice-" + index} checked={answers[index] === i}
                        onChange={() => setAnswers(previous => previous.map((v, n) => n === index ? i : v))} />
                    <span><strong>{letters[i]}.</strong> {choice}</span>
                </label>)}
            </fieldset>
            <div className="flex justify-between gap-2">
                <button type="button" disabled={index === 0 || !!busy} className={link} onClick={() => changeQuestion(index - 1)}>{t("Previous")}</button>
                {index < 4 ? <button type="button" className={button} disabled={answers[index] === -1} onClick={() => changeQuestion(index + 1)}>{t("Next question")}</button> :
                    <button type="button" className={button} disabled={!!busy || answers.includes(-1)} onClick={run}>{t(busy) || t("Submit answers")}</button>}
            </div>
            <p className="text-xs text-slate-500">{t("Your quiz is saved. Unsubmitted choices reset when you switch skills or close this window.")}</p>
        </> : data && <>
            <div className="rounded-xl bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-slate-950">{progress.label === "Mastered in practice" ? t("Challenge unlocked") : t(progress.label)}</strong>
                    <span className="text-xs">{data.total} {data.total === 1 ? t("attempt") : t("attempts")}</span>
                </div>
                {progress.average !== null && <p className="mt-1 font-semibold text-indigo-800">
                    {progress.average}% · {data.total === 1 ? t("First attempt") : t("Average of last ") + Math.min(data.total, 3) + t(" attempts")}
                </p>}
                <p className="mt-2 text-xs leading-5">{data.level === "Challenge" ? t("Two scores of 80% or higher in a row. Try the Challenge level next.")
                    : (data.last?.score ?? 0) >= 80 ? t("Score at least 80% once more to unlock Challenge questions.")
                    : t("Score at least 80% twice in a row to unlock Challenge questions.")}</p>
                {!!data.history.length && <details className="mt-2">
                    <summary className="cursor-pointer font-semibold text-indigo-700">{t("Recent scores")}</summary>
                    <ol className="mt-2 space-y-2">{data.history.map(row => <li key={row.at} className="flex justify-between gap-2 text-xs">
                        <span>{new Date(row.at).toLocaleString(language === "kn" ? "kn-IN" : "en-IN")} · {levelLabel(row.level)}</span><strong>{row.score}%</strong>
                    </li>)}</ol>
                </details>}
            </div>
            <button type="button" className={link} onClick={back}>{t("↑ Today’s preparation")}</button>
            {!!data.topics?.length && <p>{t("Next quiz revisits")} <strong>{data.topics.slice(0,2).map(t => t.topic).join(language === "kn" ? " ಮತ್ತು " : " and ")}</strong> {t("with fresh questions.")}</p>}
            {data.last && <Feedback result={data.last} study={() => study(skill)} />}
            {canStart ? <button type="button" disabled={!!busy} className={button + " w-full"} onClick={run}>
                {t(busy) || (data.last ? t("Retake quiz") : t("Start quiz")) + " · " + levelLabel(data.level)}
            </button> : <p>{t("Select a published skill of up to 100 characters to practise.")}</p>}
        </>}
    </div>;
}

export function SkillAssessment(props: Props) {
    const { t } = useAiLanguage();
    const { missing, matched, state } = props;
    const selected = props.selected || missing[0] || matched[0];
    const [started, setStarted] = useState(false);
    return <details data-practice-quizzes className="scroll-mt-40 rounded-xl border border-indigo-200 bg-white p-4" onToggle={event => {
        if (event.currentTarget.open) setStarted(true);
    }}>
        <summary className="cursor-pointer font-bold text-indigo-900">{t("Skill quizzes and mastery")}</summary>
        <div className="mt-3 space-y-4">
            <p className="text-xs leading-5 text-slate-600">{t("Gemini uses your programme, skill, practice focus and earlier quiz topics and questions to generate five fresh questions. Your scores are private to this drive and do not affect placement eligibility.")}</p>
            <label className="block font-semibold">{t("Quiz skill")}
                <select className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 font-normal"
                    value={selected} onChange={e => props.select(e.target.value)}>
                    {missing.length > 0 && <optgroup label={t("Missing from profile")}>{missing.map(s => <option key={s}>{s}</option>)}</optgroup>}
                    {matched.length > 0 && <optgroup label={t("Listed skills")}>{matched.map(s => <option key={s}>{s}</option>)}</optgroup>}
                </select>
            </label>
            {started && <Practice key={selected + state.revision} {...props} skill={selected} />}
        </div>
    </details>;
}
