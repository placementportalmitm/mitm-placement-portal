"use client";

import { Sparkles } from "lucide-react";
import { openPanel } from "./portal-navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { noAnswer, policyQuestion, privacyHint, relatedOnly, type PolicyReply } from "@/lib/policy-assistant";
import { applicationBlockReason, type StudentAcademics } from "@/lib/drive-eligibility";
import { acceptsApplications } from "@/lib/drive-search";
import type { StudentDrive } from "./drive-details";

type Props = { student: StudentAcademics & { id: string }; jobs: StudentDrive[]; now: number; gaps: string[] | null };
type Turn = { question: string; answer: PolicyReply };
const examples = [
    "Can I apply after accepting an offer?",
    "What if I miss a round?",
    "Can I apply with a backlog?",
];
const link = "font-semibold text-indigo-700 hover:underline";

function DriveCheck({ student, jobs, now, gaps }: Props) {
    const [id, setId] = useState("");
    const job = jobs.find(j => j.id === id);
    const status = !job ? "" : job.cancelled_at ? "This drive was cancelled." :
        job.application_status ? "You already applied. Check My Applications for your status." :
        !acceptsApplications(job, now) ? "Applications closed." :
        applicationBlockReason(student, job, gaps) ?? "You meet the current profile and academic checks. Review the rules when applying.";
    return <div className="mt-3 rounded-lg border border-indigo-100 bg-white p-3">
        <label className="block font-semibold text-slate-900">Check a drive
            <select className="mt-2 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-sm font-normal"
                value={id} onChange={e => setId(e.target.value)}>
                <option value="">Choose a campus drive</option>
                {jobs.map(item => <option key={item.id} value={item.id}>{[item.company_name, item.title].filter(Boolean).join(" · ")} · {item.ctc_lpa} LPA</option>)}
            </select>
        </label>
        {job && <div role="status" className="mt-2 space-y-1 leading-5">
            <p className="font-semibold text-indigo-900">{status.includes("listed above") ? "Complete your profile before applying." : status}</p>
            <p className="font-medium">{[job.company_name, job.title].filter(Boolean).join(" · ")}</p>
            <p>Minimum CGPA {job.min_cgpa} · Your CGPA {student.cgpa ?? "missing"}</p>
            <p>Active backlogs allowed · {job.max_backlogs_allowed} · Yours {student.active_backlogs ?? "missing"}</p>
            <p>Branches · {job.allowed_departments?.join(", ") || "Check with the placement office"}</p>
            <p>Deadline · {new Date(job.deadline).toLocaleString("en-IN", {timeZone:"Asia/Kolkata"})} IST</p>
            <p className="text-xs text-slate-500">From Campus Drives and your dashboard. Your records stay out of the AI request.</p>
        </div>}
    </div>;
}

function Answer({ answer }: { answer: PolicyReply }) {
    return <div className="space-y-2 rounded-xl rounded-tl-sm border border-slate-200 bg-white p-4 leading-6">
        <p className="text-xs font-bold text-indigo-800">Placement rules · Version {answer.version}</p>
        {answer.mode === "unknown" && <p>{noAnswer}</p>}
        {answer.mode === "related" && <p>{relatedOnly}</p>}
        {answer.sources.map(source => <div key={source.id}>
            <p>{source.explanation || source.rule}</p>
            {source.explanation && source.explanation !== source.rule ?
                <details className="mt-1 text-xs">
                    <summary className={"cursor-pointer " + link}>Rule {source.id} · {source.title}</summary>
                    <blockquote className="my-2 border-l-2 border-indigo-200 pl-3 text-sm text-slate-700">{source.rule}</blockquote>
                </details> :
                <p className="text-xs font-semibold text-indigo-700">Rule {source.id} · Published wording</p>}
        </div>)}
        {!answer.semantic && <p className="text-xs text-amber-900">Semantic search unavailable. Checked keywords only.</p>}
    </div>;
}

export function AskRecruvia(props: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const pending = useRef<AbortController | null>(null);
    const end = useRef<HTMLDivElement>(null);
    const [turns, setTurns] = useState<Turn[]>([]);
    const [draft, setDraft] = useState("");
    const [error, setError] = useState("");
    const [waiting, setWaiting] = useState("");
    const [check, setCheck] = useState(false);
    useEffect(() => () => pending.current?.abort(), []);
    useEffect(() => {
        if (dialog.current?.open) end.current?.scrollIntoView({ block: "nearest" });
    }, [turns, waiting, error, check]);

    function clear() {
        pending.current?.abort();
        pending.current = null;
        setDraft(""); setError(""); setTurns([]); setWaiting(""); setCheck(false);
    }

    async function ask(question: string) {
        if (pending.current) return;
        const previous = turns.at(-1);
        const input = policyQuestion({ question, previous: previous?.answer.mode === "answer" ? previous.question : undefined });
        if (!input) return setError(privacyHint);
        const controller = new AbortController();
        pending.current = controller;
        setError(""); setWaiting(input.question); setDraft("");
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session || session.user.id !== props.student.id) throw Error("Sign in again to ask a question.");
            const res = await fetch("/api/ask-recruvia", {
                method: "POST", cache: "no-store",
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(38000)]),
                headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
                body: JSON.stringify(input),
            });
            const answer = await res.json();
            if (!res.ok || !Array.isArray(answer?.sources)) throw Error(answer?.error || "Please retry your question.");
            if (controller.signal.aborted) return;
            setTurns(old => [...old.filter(t => t.answer.version === answer.version).slice(-9), { question: input.question, answer }]);
            if (/backlog|arrears|cgpa|branch|department|eligib|deadline|cut.?off|why can.t i apply/i.test(input.question)) setCheck(true);
        } catch (e) {
            if (controller.signal.aborted) return;
            setDraft(input.question);
            setError(e instanceof Error && e.name === "Error" ? e.message : "Could not reach Ask Recruvia. Please try again.");
        } finally {
            if (pending.current === controller) { pending.current = null; setWaiting(""); }
        }
    }

    return <>
        <button type="button" className="rv-ask" aria-label="Ask Recruvia"
            aria-haspopup="dialog" onClick={() => openPanel(dialog.current, "assistant")}><Sparkles size={17}/><span>Ask Recruvia</span></button>
        <dialog data-panel="assistant" ref={dialog} aria-label="Ask Recruvia" onClose={clear}
            className="m-auto w-[min(94vw,39rem)] overflow-hidden rounded-2xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
            <div className="flex max-h-[90dvh] flex-col">
                <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                    <div><h2 className="text-xl font-bold text-slate-950">Ask Recruvia</h2>
                        <p className="text-xs text-slate-600">Placement rules and drive eligibility</p>
                    </div>
                    <div className="flex flex-wrap justify-end gap-3">
                        {!!(turns.length || waiting) && <button type="button" className={link} onClick={clear}>Clear chat</button>}
                        <button className="rounded-lg border border-slate-200 px-3 py-2 font-semibold" onClick={() => dialog.current?.close()}>Close</button>
                    </div>
                </header>
                <div className="min-h-0 space-y-4 overflow-y-auto bg-slate-50 p-5 [overflow-wrap:anywhere]">
                    {!turns.length && !waiting && <div>
                        <p className="mb-3 font-semibold">What would you like to know?</p>
                        <div className="flex flex-wrap gap-2">{examples.map(q =>
                            <button key={q} className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-left font-medium text-indigo-800 hover:bg-indigo-50"
                                onClick={() => ask(q)}>{q}</button>)}</div>
                    </div>}
                    <div role="log" aria-label="Conversation" className="space-y-4">
                        {turns.map((turn,i) => <div key={i} className="space-y-3">
                            <p className="ml-auto w-fit max-w-[88%] rounded-xl rounded-br-sm bg-indigo-700 px-4 py-3 text-white">{turn.question}</p>
                            <Answer answer={turn.answer} />
                        </div>)}
                        {waiting && <div role="status"><p className="font-semibold">{waiting}</p><p>Checking the current rulebook…</p></div>}
                    </div>
                    {error && <p role="alert" className="text-rose-800">{error}</p>}
                    {!!props.jobs.length && <div>
                        <button className={link} aria-expanded={check} onClick={() => setCheck(!check)}>{check ? "Hide drive check" : "Check my eligibility"}</button>
                        {check && <DriveCheck {...props} />}
                    </div>}
                    <div ref={end} />
                </div>
                <form onSubmit={e => {e.preventDefault(); void ask(draft);}} className="space-y-2 border-t border-slate-200 p-4">
                    <div className="flex gap-2">
                        <input aria-label="Placement question" maxLength={300} value={draft} disabled={!!waiting}
                            placeholder="Ask about placement rules…" onChange={e => setDraft(e.target.value)}
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5" />
                        <button className="rounded-lg bg-indigo-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50"
                            disabled={!!waiting || !draft.trim()}>Send</button>
                    </div>
                    <p className="text-xs leading-5 text-slate-600">Gemini receives your question and, for context, the previous question. Omit personal details. Closing clears this chat.</p>
                </form>
            </div>
        </dialog>
    </>;
}
