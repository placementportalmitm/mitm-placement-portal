"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { StudentDrive } from "./drive-details";
import { InterviewCoach } from "./interview-coach";
import { ReadQuestions, VoiceAnswer } from "./voice-answer";
import { supabase } from "@/lib/supabase";
import { formatStageTime } from "@/lib/application-history";
import { answerLimit, firstAnswerLimit, percentage, practicePlan, progress, withClarification,
    type FollowUp, type Revision, type Attempt, type InterviewRequest, type Review, type Session, type Track } from "@/lib/mock-interview";

const SkillGap = dynamic(() => import("./skill-gap").then(m => m.SkillGap));

type Props = { job?: StudentDrive; application: string; title: string; studentId: string; close: () => void };
const primary = "rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const tracks = {
    technical: { name: "Technical", focus: "Skills, reasoning and trade-offs" },
    hr: { name: "HR", focus: "Situation, actions, outcome and reflection" },
};

async function generate(studentId: string, input: InterviewRequest) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || session.user.id !== studentId) throw new Error("Sign in again to continue.");
    const response = await fetch("/api/mock-interview", {
        method: "POST", headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify(input), cache: "no-store", signal: AbortSignal.timeout(55000),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (!response?.ok || !result) throw new Error(result?.error || "Could not reach the coach. Please retry.");
    return result;
}

async function journal(application: string, track: Track, action: "history" | "save" | "delete" | "retry", id?: string, reviews?: Review[] | Revision) {
    const { data, error } = await supabase.rpc("mock_interview", {
        p_application: application, p_track: track, p_action: action, p_attempt: id, p_reviews: reviews,
    });
    if (error?.code === "PT409") throw new Error("This review has changed. Reopen your practice history to check the saved version.");
    if (error || !Array.isArray(data)) throw new Error("Could not " + (action === "history" ? "load" : action) + " practice history. Please retry.");
    return data as Attempt[];
}

function History({ attempts, open, disabled }: { attempts: Attempt[]; open: (attempt: Attempt) => void; disabled: boolean }) {
    const stats = progress(attempts);
    return <section aria-label="Practice progress" className="space-y-3 border-t border-slate-200 pt-5">
        <h3 className="font-bold text-slate-900">Your progress</h3>
        {!stats.count ? <p className="text-slate-600">Finish your first round to see your scores here.</p> : <>
            <p className="text-xs text-slate-600">First answers · {attempts[0].reviews[0]?.coach?.level ?? "Earlier scoring"} rounds only</p>
            <dl className="grid grid-cols-3 gap-2">
                {Object.entries({ Sessions: stats.count, Latest: stats.latest + "%", Best: stats.best + "%" }).map(([label, number]) =>
                    <div key={label} className="rounded-xl bg-slate-50 p-3">
                        <dt className="text-xs font-medium text-slate-600">{label}</dt>
                        <dd className="mt-1 text-xl font-bold text-slate-950">{number}</dd>
                    </div>)}
            </dl>
            {stats.change !== null && <p className="text-sm font-medium text-indigo-800">
                {stats.change === 0 ? "Same score as last time" :
                    (stats.change > 0 ? "+" : "−") + Math.abs(stats.change) + " percentage points since the previous comparable round"}
            </p>}
            <ul className="divide-y divide-slate-100">
                {attempts.map(attempt => {
                    const score = percentage(attempt.reviews);
                    return <li key={attempt.id}>
                        <button disabled={disabled} className="flex w-full items-center gap-3 py-3 text-left text-xs hover:text-indigo-700 sm:text-sm" onClick={() => open(attempt)}>
                            <time className="min-w-0 flex-1" dateTime={attempt.completedAt}>{formatStageTime(attempt.completedAt)}
                                <span className="block text-slate-600">{attempt.reviews[0]?.coach?.level ?? "Earlier scoring"}</span></time>
                            <span className="hidden h-2 flex-1 rounded-full bg-slate-100 sm:block"><span className="block h-full rounded-full bg-indigo-500" style={{ width: score + "%" }} /></span>
                            <strong className="shrink-0 whitespace-nowrap">{score}%</strong><span className="shrink-0 whitespace-nowrap font-semibold text-indigo-700">Review →</span>
                        </button>
                    </li>;
                })}
            </ul>
        </>}
    </section>;
}

export function MockInterview({ application, job, title, studentId, close }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [track, setTrack] = useState<Track>("technical");
    const [history, setHistory] = useState<Attempt[] | null>(null);
    const [retry, setRetry] = useState(0);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [session, setSession] = useState<Session | null>(null);
    const [index, setIndex] = useState(0);
    const [answers, setAnswers] = useState<string[]>(["", "", ""]);
    const [spoken, setSpoken] = useState(false);
    const [followUps, setFollowUps] = useState<(FollowUp | null)[]>([null, null, null]);
    const followUp = followUps[index];
    const currentAnswer = followUp?.reply ?? answers[index];
    const responses = answers.map((answer, i) => withClarification(answer, followUps[i]));
    const remaining = followUp ? answerLimit - withClarification(answers[index], { ...followUp, reply: "" }).length : answerLimit;
    const [result, setResult] = useState<{ id: string; reviews: Review[] } | null>(null);
    const [draft, setDraft] = useState<string | null>(null);
    const [pending, setPending] = useState<Revision | null>(null);
    const [lesson, setLesson] = useState<string | null>(null);
    const plan = practicePlan(history ?? [], track);
    const saved = result && history?.some(attempt => attempt.id === result.id);

    useEffect(() => {
        const modal = dialog.current!;
        modal.showModal();
        return () => modal.close();
    }, []);
    useEffect(() => {
        let active = true;
        journal(application, track, "history").then(rows => {
            if (active) setHistory(rows);
        }).catch(e => { if (active) setError(e.message); });
        return () => { active = false; };
    }, [application, track, retry]);

    function reset() {
        setDraft(null);
        setPending(null);
        setSession(null);
        setResult(null);
        setAnswers(["", "", ""]);
        setFollowUps([null, null, null]);
        setIndex(0);
        setError("");
        dialog.current?.scrollTo(0, 0);
    }

    function leave(exit: boolean) {
        if (busy) return;
        if (draft !== null && !window.confirm("Discard this revision?")) return;
        if (session && !saved && !window.confirm(result ? "Discard unsaved feedback?" : "End this round and discard your answers?")) return;
        if (exit) close();
        else reset();
    }

    async function run(label: string, work: () => Promise<void>) {
        if (busy) return;
        setBusy(label);
        setError("");
        try {
            await work();
        } catch (e) {
            setError(e instanceof Error ? e.message : "Please try again.");
        } finally {
            setBusy("");
            dialog.current?.scrollTo(0, 0);
        }
    }

    function start() {
        void run("Preparing your questions…", async () => {
            const data = await generate(studentId, { application, track, action: "start" });
            reset();
            setSession(data.session);
        });
    }

    function revise(index: number) {
        if (!result || !saved || !draft?.trim()) return;
        void run(pending ? "Saving revision…" : "Reviewing revision…", async () => {
            const revision = pending ?? { index, review: (await generate(studentId, {
                action: "retry", application, track, attempt: result.id, index, answer: draft,
            })).review };
            setPending(revision);
            const rows = await journal(application, track, "retry", result.id, revision);
            const updated = rows.find(a => a.id === result.id);
            if (!updated) throw new Error("Reopen your history to check this round.");
            setHistory(rows);
            setResult(updated);
            setDraft(null);
            setPending(null);
        });
    }

    function updateFollowUp(value: FollowUp | null) {
        setFollowUps(previous => previous.map((old, i) => i === index ? value : old));
    }

    function askFollowUp() {
        if (!session || followUp || !answers[index].trim() || answers[index].length > firstAnswerLimit) return;
        void run("Preparing a follow-up based on your answer…", async () => {
            const { question } = await generate(studentId, {
                application, track, action: "followup", session, index, answer: answers[index],
            });
            updateFollowUp({ question, reply: "" });
        });
    }

    function submit() {
        if (!session || !currentAnswer.trim()) return;
        if (index < 2) {
            setIndex(index + 1);
            setError("");
            dialog.current?.scrollTo(0, 0);
            return;
        }
        void run("Reviewing your answers…", async () => {
            const { reviews } = await generate(studentId, { application, track, action: "review", session, answers: responses });
            // Preserve the review if storage fails. Retry saving without calling Gemini a second time.
            setResult({ id: session.id, reviews });
            setHistory(await journal(application, track, "save", session.id, reviews));
        });
    }

    return <><dialog ref={dialog} aria-labelledby="practice-title" onCancel={e => { e.preventDefault(); leave(true); }}
        className="m-auto max-h-[92dvh] w-[min(94vw,47rem)] rounded-2xl bg-white text-left text-sm text-slate-700 shadow-xl backdrop:bg-slate-950/50 [overflow-wrap:anywhere]">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white p-5 sm:px-7">
            <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">Gemini · Private practice</p>
                <h2 id="practice-title" className="mt-1 text-xl font-bold text-slate-950">
                    {session || result ? tracks[track].name + " interview" : "Mock interview"}
                </h2>
                <p className="mt-1 text-slate-600">{title}</p>
            </div>
            <button className={secondary} disabled={!!busy} onClick={() => leave(true)}>Close</button>
        </header>
        <div className="space-y-5 p-5 sm:p-7">
            {busy && <p role="status" className="rounded-lg bg-indigo-50 p-3 font-medium text-indigo-900">{busy}</p>}
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-900"><span>{error}</span>{" "}
                {session && !result && "Your answers are still here."}
                {!history && <button className="font-bold underline" onClick={() => { setError(""); setRetry(retry + 1); }}>Retry</button>}
            </p>}
            {error && history && !result && !session && <section className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50 p-4">
                <h3 className="font-bold text-slate-950">Practise on your own · 3 minutes</h3>
                <p>{track === "technical"
                    ? "Choose one requirement for " + title + ". Explain a task that uses it, one constraint and how you would check your result."
                    : "Describe a time your team disagreed. What did you do, what changed and how would that help you in " + title + "?"}</p>
                <p>Speak for 90 seconds. Check for a specific example, your own decision and a measurable result. Repeat once with the missing detail.</p>
                <p className="text-xs text-slate-600">Self-practice is ungraded and won’t change your progress.</p>
            </section>}
            {result ? <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <button className={secondary} disabled={!!busy} onClick={() => leave(false)}>Back to progress</button>
                    {saved ? <button className={primary} disabled={!!busy || draft !== null} onClick={start}>Practise again</button>
                        : <button className={primary} disabled={!!busy} onClick={() => void run("Saving feedback…", async () => {
                            setHistory(await journal(application, track, "save", result.id, result.reviews));
                        })}>Retry saving</button>}
                </div>
                {saved && !!job?.required_skills?.length && <button className={secondary + " w-full"}
                    disabled={!!busy || draft !== null} onClick={() => setLesson("")}>Open today’s preparation plan →</button>}
                <InterviewCoach reviews={result.reviews} answers={answers} followUps={followUps} track={track} saved={!!saved} spoken={spoken}
                    busy={busy} draft={draft} pending={!!pending} revise={revise} skills={job?.required_skills ?? []}
                    edit={value => { setDraft(value); setPending(null); setError(""); }} study={setLesson} />
                {saved && <button className="font-semibold text-rose-700" disabled={!!busy || draft !== null} onClick={() => {
                    if (window.confirm("Delete this practice result from your history?")) void run("Deleting result…", async () => {
                        setHistory(await journal(application, track, "delete", result.id));
                        reset();
                    });
                }}>Delete result</button>}
            </> : session ? <form className="space-y-4" onSubmit={e => { e.preventDefault(); submit(); }}>
                <p aria-live="polite" className="font-semibold text-indigo-700">Question {index + 1} of 3 · {session.level ?? "Standard"}</p>
                <div className="flex gap-2" aria-hidden="true">
                    {[0, 1, 2].map(n => <div key={n} className={"h-1.5 flex-1 rounded-full " + (n <= index ? "bg-indigo-600" : "bg-slate-100")} />)}
                </div>
                {followUp && <details className="rounded-xl bg-slate-50 p-3">
                    <summary className="cursor-pointer font-semibold text-indigo-800">Follow-up · See your first answer</summary>
                    <p className="my-2 font-semibold">{session.questions[index]}</p>
                    <p className="whitespace-pre-wrap">{answers[index]}</p>
                </details>}
                <h3 aria-live="polite" id="practice-question" className="text-lg font-semibold leading-relaxed text-slate-950">
                    {followUp?.question ?? session.questions[index]}
                </h3>
                <VoiceAnswer key={index + (followUp ? "-followup" : "-first")} id="practice-answer" describedBy="practice-question"
                    question={followUp?.question ?? session.questions[index]} autoRead={spoken} limit={remaining}
                    label={followUp ? "Your clarification" : "Your answer"} disabled={!!busy} value={currentAnswer}
                    onChange={value => {
                        if (followUp) updateFollowUp({ ...followUp, reply: value });
                        else setAnswers(previous => previous.map((old, i) => i === index ? value : old));
                    }}>
                {followUp ? <button type="button" className="min-h-10 font-semibold text-indigo-700" onClick={() => {
                    if (!followUp.reply.trim() || window.confirm("Discard this clarification and return to your first answer?")) {
                        updateFollowUp(null);
                        setError("");
                    }
                }}>Skip follow-up</button> : <div className="flex flex-wrap items-center gap-2 rounded-xl bg-indigo-50 p-3">
                    <button type="button" className={secondary} disabled={!currentAnswer.trim() || currentAnswer.length > firstAnswerLimit}
                        onClick={askFollowUp}>Ask follow-up</button>
                    <p className="min-w-32 flex-1 text-xs leading-5 text-indigo-950">
                        {currentAnswer.length > firstAnswerLimit ? "Shorten to " + firstAnswerLimit + " characters to leave room for a follow-up."
                            : "Optional · Send this answer to Gemini for a tailored question."}
                    </p>
                </div>}
                <div className="flex flex-wrap justify-between gap-2">
                    <button type="button" className={secondary} disabled={!!busy}
                        onClick={() => { if (!index) leave(false); else { setIndex(index - 1); setError(""); dialog.current?.scrollTo(0, 0); } }}>
                        {index === 0 ? "End round" : "Previous"}
                    </button>
                    <button type="submit" className={primary} disabled={!!busy || !currentAnswer.trim()}>
                        {index === 2 ? "Get feedback" : "Next question"}
                    </button>
                </div>
                </VoiceAnswer>
            </form> : <>
                <fieldset disabled={!!busy}>
                    <legend className="mb-3 font-bold text-slate-900">Choose your round</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {(["technical", "hr"] as const).map(mode => <button key={mode} aria-pressed={mode === track}
                            aria-label={tracks[mode].name} onClick={() => {
                                if (mode === track) return;
                                setHistory(null);
                                setTrack(mode);
                                setError("");
                            }} className={"rounded-xl border p-4 text-left " + (mode === track
                                ? "border-indigo-600 bg-indigo-50 text-indigo-950 ring-1 ring-indigo-600" : "border-slate-200 hover:border-indigo-400")}>
                            <strong className="mb-1 block text-base">{tracks[mode].name}</strong>{tracks[mode].focus}
                        </button>)}
                    </div>
                </fieldset>
                <div className="space-y-2">
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
                        <strong className="text-indigo-950">{plan.level} · 3 questions</strong>
                        <p className="mt-1">{plan.focus ? "Practise " + plan.focus.toLowerCase() + " based on your last " + plan.rounds + (plan.rounds === 1 ? " round." : " rounds.") :
                            "Type or speak your answers, ask for a follow-up and get feedback on each response."}</p>
                    </div>
                    <ReadQuestions checked={spoken} change={setSpoken} />
                    <p className="text-xs leading-5 text-slate-600">Gemini receives your programme, the role details and your answers. Leave out names, contact details and confidential information. Recruvia keeps your latest 30 reviews for each interview type on this application. Only feedback is saved. It may describe details of your answer. HR and TPOs cannot see your results.</p>
                </div>
                <button className={primary + " w-full"} disabled={!!busy || !history} onClick={start}>Start interview</button>
                {history ? <History attempts={history} open={setResult} disabled={!!busy} />
                    : !error && <p role="status">Loading your progress…</p>}
            </>}
        </div>
    </dialog>
        {job && lesson !== null && <SkillGap job={job} initialSkill={lesson} studentId={studentId} close={() => setLesson(null)} />}
    </>;
}
