"use client";

import { AiLanguageSwitch, useAiLanguage } from "./ai-language";
import { proseLanguage } from "@/lib/ai-language";
import { ruleGloss } from "@/lib/kannada";
import { ArrowUp, BookOpen, CalendarDays, ClipboardCheck, FileText, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isPlacementRules } from "@/lib/placement-rules";
import { policyQuestion, privacyHint, type PolicyReply } from "@/lib/policy-assistant";
import { followUps, needsDrive, planQuestion, policyContext, type Plan } from "@/lib/assistant-guide";
import { DashboardAnswer, driveName, RuleAnswer, type Dashboard, type Navigate } from "./assistant-answers";
import { PreparationTool, type ToolSelection } from "./student-home";
import { openPanel, visit } from "./portal-navigation";

type Props = Dashboard & { refresh: (id:string)=>Promise<void>; drives: (id?:string, eligible?:boolean)=>void };
type Turn = { question: string; plan: Plan; answer?: PolicyReply; anchor?: string };
const examples = [
    { icon:ClipboardCheck, label:"Check my eligibility" },
    { icon:CalendarDays, label:"My interview schedule" },
    { icon:FileText, label:"Can I apply after accepting an offer?" },
    { icon:BookOpen, label:"View placement rules" },
];

function suggestions(turn: Turn) {
    if (needsDrive(turn.plan.topic) && !turn.plan.drive) return [];
    if (turn.plan.topic==="policy" && turn.answer?.mode==="answer" && turn.answer.sources.some(s=>/\boffers?\b/i.test(s.rule))) {
        return ["What if I decline it?", "Can I apply to a higher tier?", "Show my offers"].filter(item=>item!==turn.question);
    }
    return followUps[turn.plan.topic].filter(item=>item!==turn.question);
}

export function AskRecruvia(props: Props) {
    const { language, t } = useAiLanguage();
    const dialog = useRef<HTMLDialogElement>(null);
    const pending = useRef<AbortController | null>(null);
    const end = useRef<HTMLDivElement>(null);
    const [turns, setTurns] = useState<Turn[]>([]);
    const [draft, setDraft] = useState("");
    const [error, setError] = useState("");
    const [waiting, setWaiting] = useState("");
    const [tool, setTool] = useState<ToolSelection|null>(null);
    const [changed, setChanged] = useState(false);
    const last = turns.at(-1);
    useEffect(() => () => pending.current?.abort(), []);
    useEffect(() => {
        if (!dialog.current?.open) return;
        const frame=requestAnimationFrame(()=>{
            const area=end.current?.parentElement;
            const latest=area?.querySelector<HTMLElement>("[data-current]");
            if (latest && area && latest.offsetHeight>area.clientHeight) latest.scrollIntoView({block:"start"});
            else end.current?.scrollIntoView({block:"nearest"});
        });
        return ()=>cancelAnimationFrame(frame);
    }, [turns, waiting, error]);

    function clear() {
        pending.current?.abort();
        pending.current = null;
        setDraft(""); setError(""); setTurns([]); setWaiting(""); setChanged(false);
    }

    // Only internal, read-only destinations can be opened from an answer.
    const open: Navigate = (destination, job) => {
        dialog.current?.close();
        if (destination==="drives" || destination==="eligible") return props.drives(job?.id, destination==="eligible");
        if (destination==="applications") return visit(job ? "application-"+job.id : "my-applications");
        if (destination==="offers") return visit(props.offers?.length ? "official-offers" : "my-applications");
        if (destination==="profile") return visit("edit-profile");
        if (destination==="support") return visit("placement-support");
        if (destination==="career") return visit("career");
        if (!job || job.cancelled_at) return;
        const application = props.applications?.find(a=>a.job_id===job.id)?.id;
        if (destination==="mock" && !application) return visit("my-applications");
        setTool({job,application,index:destination==="skills"?0:destination==="mock"?1:2});
    };

    function append(turn:Turn) {
        const version=turn.answer?.version;
        const newVersion=!!version && turns.some(t=>t.answer && t.answer.version!==version);
        setChanged(newVersion);
        setTurns(old=>[...(newVersion ? [] : old.slice(-9)),turn]);
    }

    async function ask(question:string) {
        if (pending.current) return;
        const input=policyQuestion({question});
        if (!input) return setError(privacyHint);
        const plan=planQuestion(input.question,props.jobs,last?.plan,last?.anchor);
        setError(""); setDraft("");
        if (plan.topic!=="policy" && plan.topic!=="rules") {
            append({question:input.question,plan});
            return;
        }
        const previous=policyContext(input.question,last?.anchor,last?.plan);
        const controller=new AbortController();
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(38000)]);
        pending.current=controller;
        setWaiting(input.question);
        try {
            const {data:{session}}=await supabase.auth.getSession();
            signal.throwIfAborted();
            if (!session || session.user.id!==props.student.id) throw Error("Sign in again to ask a question.");
            if (plan.topic==="rules") {
                const {data,error}=await supabase.rpc("current_placement_rules").abortSignal(signal).single();
                signal.throwIfAborted();
                if (error || !isPlacementRules(data)) throw Error("I couldn’t load the current rulebook. Please retry.");
                append({question:input.question,plan,answer:{version:data.version,mode:"answer",semantic:false,
                    sources:data.rules.map((rule,i)=>({rule,id:i+1,title:null,explanation:null}))}});
                return;
            }
            const res=await fetch("/api/ask-recruvia",{
                method:"POST",cache:"no-store",signal,
                headers:{Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},
                body:JSON.stringify({question:input.question, ...(previous ? {previous,previousVersion:last?.answer?.version} : {})}),
            });
            const answer=await res.json();
            signal.throwIfAborted();
            if (res.status===409) {
                setTurns([]); setChanged(true);
                throw Error("Please ask again using the full question.");
            }
            if (!res.ok || !Array.isArray(answer?.sources)) throw Error(answer?.error || "Please retry your question.");
            append({question:input.question,plan,answer,
                anchor:answer.mode==="answer" ? (previous || input.question) : undefined});
        } catch (e) {
            if (controller.signal.aborted) return;
            setDraft(input.question);
            setError(e instanceof Error && e.name==="Error" ? e.message : "I couldn’t verify the current rules. Try again or open the rulebook.");
        } finally {
            if (pending.current===controller) { pending.current=null; setWaiting(""); }
        }
    }

    return <>
        {tool && <PreparationTool profile={props.student} selection={tool} edit={()=>visit("edit-profile")} close={()=>setTool(null)}/>}
        <button type="button" className="rv-ask" aria-label="Ask Recruvia" aria-haspopup="dialog" onClick={()=>{
            openPanel(dialog.current,"assistant");
            void props.refresh(props.student.id);
        }}><Sparkles size={17}/><span>Ask Recruvia</span></button>
        <dialog lang={language} data-panel="assistant" ref={dialog} aria-label="Ask Recruvia" onClose={clear}
            className="m-auto w-[min(95vw,41rem)] overflow-hidden rounded-3xl bg-white p-0 text-sm text-slate-800 shadow-2xl backdrop:bg-slate-950/45">
            <div className="flex h-[min(90dvh,44rem)] flex-col">
                <header className="flex shrink-0 items-center gap-3 border-b border-slate-100 px-4 py-3 sm:px-6">
                    <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-indigo-100 text-indigo-700"><Sparkles size={21}/></span>
                    <div className="mr-auto"><h2 className="text-base font-bold text-slate-950 sm:text-lg">Ask Recruvia</h2>
                        <p className="hidden text-xs text-slate-500 sm:block">{t("Placement rules, preparation and your dashboard")}</p></div>
                    {!!(turns.length || waiting || draft) && <button className="py-2 text-xs font-semibold text-indigo-700" onClick={clear}>{t("Clear chat")}</button>}
                    <button aria-label={t("Close")} className="rounded-full bg-slate-100 p-2.5 hover:bg-slate-200" onClick={()=>dialog.current?.close()}><X size={17}/></button>
                </header>
                <div className="shrink-0 px-4"><AiLanguageSwitch disabled={!!waiting}/></div>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-slate-50 p-4 [overflow-wrap:anywhere] sm:p-6">
                    {changed && <p role="status" className="rounded-xl bg-amber-50 p-3 text-amber-900">{t("The placement rules changed. I cleared the previous conversation.")}</p>}
                    {!turns.length && !waiting && <div className="space-y-4">
                        <div><h3 className="text-xl font-bold tracking-tight text-slate-950">{t("What can I help you with?")}</h3>
                            <p className="mt-1 leading-5 text-slate-600">{t("Ask about a drive by company or role. You can follow up with “When does it close?”")}</p></div>
                        <div className="grid gap-2 sm:grid-cols-2">{examples.map(({icon:Icon,label})=>
                            <button key={label} className="flex items-center gap-3 rounded-2xl border border-indigo-100 bg-white p-3.5 text-left font-semibold text-indigo-950 transition-colors hover:border-indigo-300 hover:bg-indigo-50" onClick={()=>ask(t(label))}>
                                <Icon size={19} className="shrink-0 text-indigo-600"/>{t(label)}
                            </button>)}</div>
                    </div>}
                    <div role="log" aria-label={t("Conversation")} className="space-y-5">
                        {turns.map((turn,i)=><div key={i} data-current={turn===last && !waiting && !error ? "" : undefined} className="space-y-3">
                            <p className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-indigo-700 px-4 py-2.5 font-medium text-white">{turn.question}</p>
                            <div className="space-y-2.5 rounded-2xl rounded-tl-sm border border-slate-200 bg-white p-4 leading-6">
                                {turn.answer ? turn.plan.topic==="rules" ?
                                    <><p className="font-semibold">{t("Published placement rules · Version")} {turn.answer.version}</p>
                                    <ol className="list-decimal space-y-2.5 pl-5 marker:font-semibold marker:text-indigo-700">
                                        {turn.answer.sources.map(item=><li key={item.id}>
                                        {language === "kn" && <p>{ruleGloss(item.rule)}</p>}
                                        <span lang={proseLanguage(item.rule)}>{item.rule}</span>
                                    </li>)}
                                    </ol></> : <RuleAnswer answer={turn.answer} open={open}/> :
                                <DashboardAnswer data={props} plan={turn.plan} open={open} interactive={turn===last && !waiting}
                                    choose={job=>append({question:driveName(job),plan:{topic:turn.plan.topic,drive:job.id}})}/>}
                            </div>
                        </div>)}
                        {waiting && <div role="status" className="space-y-2"><p className="font-semibold">{waiting}</p>
                            <div className="flex items-center gap-2 text-indigo-800"><span className="size-4 rounded-full border-2 border-indigo-200 border-t-indigo-700 motion-safe:animate-spin"/>
                                {t("Checking published rules…")}
                                <button className="ml-auto font-semibold" onClick={()=>{
                                    pending.current?.abort();pending.current=null;setDraft(waiting);setWaiting("");
                                }}>{t("Cancel")}</button>
                            </div></div>}
                    </div>
                    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{t(error)}</p>}
                    {last && !waiting && !error && <div className="flex flex-wrap gap-2">
                        {suggestions(last).map(item=><button key={item} onClick={()=>ask(t(item))}
                            className="rounded-2xl border border-indigo-200 bg-white px-3 py-2 text-left text-xs font-semibold text-indigo-800 hover:bg-indigo-50">{t(item)}</button>)}
                    </div>}
                    <div ref={end}/>
                </div>
                <form onSubmit={e=>{e.preventDefault();void ask(draft);}} className="shrink-0 space-y-2 border-t border-slate-100 p-3 sm:px-5">
                    <div className="rv-chat-input flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 pl-3.5 motion-safe:transition-shadow">
                        <input aria-label={t("Placement question")} maxLength={300} value={draft} disabled={!!waiting}
                            placeholder={last ? "Ask a follow-up…" : "Ask about placements…"} onChange={e=>{setDraft(e.target.value);setError("");}}
                            className="min-w-0 flex-1 bg-transparent py-1.5 text-base"/>
                        <button aria-label={t("Send")} className="rounded-xl bg-indigo-700 p-2.5 text-white disabled:bg-indigo-200"
                            disabled={!!waiting || !draft.trim()}><ArrowUp size={19}/></button>
                    </div>
                    <p className="text-xs leading-4 text-slate-500">{t("Dashboard checks stay in the portal. Gemini may receive a policy question and its earlier topic. Omit personal details. Closing clears chat.")}</p>
                </form>
            </div>
        </dialog>
    </>;
}
