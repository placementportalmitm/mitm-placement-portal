import { useState } from "react";
import { criteria, focusIndex, maximum, percentage, revisedAnswer, type FollowUp, type Review, type Track } from "@/lib/mock-interview";
import { VoiceAnswer } from "./voice-answer";

type Props = {
    reviews: Review[]; answers: string[]; track: Track; busy: string; saved: boolean; spoken: boolean;
    followUps: (FollowUp | null)[];
    draft: string | null; pending: boolean; edit: (value: string | null) => void;
    revise: (index: number) => void; study: (skill: string) => void; skills: string[];
};

const action = "rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const link = "py-2 font-semibold text-indigo-700 hover:underline disabled:opacity-50";

function Notes({ review }: { review: Review }) {
    return <div className="space-y-3 leading-relaxed">
        <p><strong className="block text-emerald-800">What worked</strong>{review.strength}</p>
        <p><strong className="block text-amber-900">Next improvement</strong>{review.improve}</p>
        <details className="rounded-xl bg-slate-50 p-3">
            <summary className="cursor-pointer font-semibold text-slate-800">Example approach</summary>
            <p className="my-2 text-xs text-slate-600">Use this as a guide. Describe only your own experience.</p>
            <p className="whitespace-pre-wrap">{review.example}</p>
        </details>
    </div>;
}

function revisionFocus(field: HTMLTextAreaElement | null) {
    if (field) {
        field.focus({ preventScroll: true });
        field.scrollIntoView({ block: "center" });
    }
}

export function InterviewCoach({ reviews, answers, followUps, track, busy, saved, spoken, draft, pending, edit, revise, study, skills }: Props) {
    const [index, setIndex] = useState(() => reviews.reduce((best, r, i) => r.score < reviews[best].score ? i : best, 0));
    const review = reviews[index];
    const clarification = followUps[index];
    const original = [answers[index]?.trim(), clarification?.reply].filter(Boolean).join("\n\n");
    const canReview = pending || (draft !== null && revisedAnswer(original, draft));
    const { coach, retry } = review;
    const labels = criteria(track);
    const focus = coach ? focusIndex(coach.marks) : 0;
    const skill = retry?.coach?.skill || coach?.skill;
    return <section className="space-y-4" aria-label="Interview feedback">
        <div className="flex items-center gap-3 rounded-2xl bg-indigo-50 p-4 text-indigo-950">
            <strong className="shrink-0 whitespace-nowrap text-2xl tabular-nums sm:text-3xl">{percentage(reviews)}%</strong>
            <div><h3 className="font-bold">Practice feedback{coach && " · " + coach.level}</h3>
                <p className="mt-1 text-xs">Based on your first answers. Each question counts equally. Gemini can make mistakes.</p>
            </div>
        </div>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Review a question">
            {reviews.map((r, i) => <button key={i} aria-pressed={index === i} disabled={!!busy || draft !== null}
                onClick={() => setIndex(i)} className={"rounded-xl border px-1 py-2 text-xs font-semibold sm:text-sm " +
                    (index === i ? "border-indigo-600 bg-indigo-50 text-indigo-900" : "border-slate-200 hover:bg-slate-50")}>
                Q{i + 1}<span className="block tabular-nums">{r.score}{r.retry && " → " + r.retry.score}/10</span>
            </button>)}
        </div>
        <article key={index} className="space-y-4">
            <h4 aria-live="polite" className="text-base font-semibold leading-relaxed text-slate-950">{index + 1}. {review.question}</h4>
            {answers[index] && <details><summary className={"cursor-pointer " + link}>Your original answer</summary>
                <p className="whitespace-pre-wrap">{answers[index]}</p>
                {clarification && <>
                    <p className="mt-3 font-semibold">{clarification.question}</p>
                    <p className="whitespace-pre-wrap">{clarification.reply}</p>
                </>}
            </details>}
            {coach && <div className="space-y-3 rounded-2xl border border-slate-200 p-4">
                <h5 className="font-bold text-slate-950" aria-live="polite">
                    {retry ? "First answer " + review.score + "/10 → Revision " + retry.score + "/10" : "How you scored"}
                </h5>
                {labels.map((label, i) => {
                    const before = coach.marks[i];
                    const after = retry?.coach?.marks[i];
                    return <div key={label}>
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                            <span>{label}</span>
                            <span className="tabular-nums">{before}{after !== undefined && " → " + after}/{maximum[i]}</span>
                        </div>
                        <div className="my-1.5 flex gap-1" aria-hidden="true">
                            {Array.from({ length: maximum[i] }, (_, j) =>
                                <span key={j} className={"h-1.5 flex-1 rounded-full " +
                                    (j < (after ?? before) ? "bg-indigo-500" : "bg-slate-100")} />)}
                        </div>
                        <p className="text-slate-600">{retry && <strong>Before · </strong>}{coach.reasons[i]}</p>
                        {retry?.coach && <p className="mt-1 text-indigo-900"><strong>Now · </strong>{retry.coach.reasons[i]}</p>}
                    </div>;
                })}
            </div>}
            {retry && <details><summary className={"cursor-pointer " + link}>First feedback</summary><Notes review={review}/></details>}
            <Notes review={retry ?? review}/>
            {coach && <div className="space-y-3 rounded-2xl bg-indigo-50 p-4 text-indigo-950">
                <h5 className="font-bold">{retry ? "Keep practising" : review.score === 10 ? "Stretch question" : "Focus on " + labels[focus].toLowerCase()}</h5>
                <p id="practice-probe">{retry?.coach?.followUp ?? coach.followUp}</p>
                {skill && skills.includes(skill) && <button disabled={!!busy || draft !== null} className={link} onClick={() => study(skill)}>Study {skill} ↗</button>}
                {!retry && saved && (draft === null ? <div>
                    <p className="mb-3 text-xs leading-5">One revision per question. Your original score stays in your history.</p>
                    <button disabled={!!busy} className={action} onClick={() => edit(original)}>Revise answer</button>
                </div> : <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (canReview) revise(index); }}>
                    <p className="text-xs leading-5">Answer the original question in full and address the follow-up. Gemini reviews only this new answer. Leave out personal details.</p>
                    <VoiceAnswer id="practice-revision" focus={revisionFocus} describedBy="practice-probe" question={coach.followUp}
                        autoRead={spoken} disabled={!!busy} locked={pending} value={draft} onChange={edit} label="Your revised answer">
                    {!canReview && !!original && <p className="text-xs font-medium">Add or change a detail before using your one revision.</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <button type="submit" className={action} disabled={!!busy || !canReview}>
                            {busy || (pending ? "Retry saving revision" : "Review revision")}
                        </button>
                        <button type="button" disabled={!!busy} className={link} onClick={() => {
                            if (!draft || window.confirm("Discard this revision?")) edit(null);
                        }}>Cancel revision</button>
                    </div>
                    </VoiceAnswer>
                </form>)}
            </div>}
        </article>
    </section>;
}
