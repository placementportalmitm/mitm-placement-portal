"use client";

import { useEffect, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { features, tools, type Tool } from "@/lib/ai-operations";

type Votes = { day: string; choices: Partial<Record<Tool, boolean | null>> };

export function AiUsefulness() {
    const [votes,setVotes] = useState<Votes | null>(null);
    const [busy,setBusy] = useState(false);
    const [message,setMessage] = useState("");
    useEffect(()=>{
        if(busy) return;
        const controller = new AbortController();
        async function read() {
            if (document.hidden) return;
            const { data,error } = await supabase.rpc("ai_usefulness").abortSignal(controller.signal);
            if(!controller.signal.aborted && !error && data?.choices) setVotes(data);
        }
        void read();
        const timer = setInterval(read,60000);
        window.addEventListener("focus",read);
        return ()=>{controller.abort();clearInterval(timer);window.removeEventListener("focus",read);};
    },[busy]);
    if (!votes) return null;
    const choices = features.filter(f=>Object.hasOwn(votes.choices,f));
    if (!choices.length) return null;
    async function rate(feature:Tool, helpful:boolean) {
        if (!votes || busy) return;
        setBusy(true);
        try {
            const next = votes.choices[feature]===helpful ? null : helpful;
            const { data,error } = await supabase.rpc("ai_usefulness",{
                p_feature:feature,p_helpful:next,p_day:votes.day,
            }).abortSignal(AbortSignal.timeout(10000));
            if(error || !data?.choices) throw Error();
            setVotes(data);
            setMessage(next===null?"Rating removed.":"Thanks for rating "+tools[feature]+".");
        } catch {setMessage("Could not confirm your rating. Check your selection and try again.");}
        finally {setBusy(false);}
    }
    return <section className="rv-panel" aria-label="AI feedback">
        <h3 className="font-bold text-slate-900">Was today’s AI help useful?</h3>
        <p className="mb-3 mt-1 text-sm text-slate-600">The placement office sees totals only. Select a rating again to remove it.</p>
        {choices.map(feature=><div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2" key={feature}>
            <b className="text-sm">{tools[feature]}</b>
            <div className="flex gap-2">{[true,false].map(value=>{
                const Icon = value ? ThumbsUp : ThumbsDown;
                const label = value ? "Helpful" : "Not helpful";
                return <button key={label} aria-label={tools[feature]+" · "+label} disabled={busy} aria-pressed={votes.choices[feature]===value}
                    className="flex min-h-10 items-center gap-2 rounded-xl bg-slate-50 px-3 text-sm font-semibold text-slate-700 hover:bg-indigo-100 aria-pressed:bg-indigo-600 aria-pressed:text-white"
                    onClick={()=>void rate(feature,value)}><Icon size={16}/>{label}</button>;
            })}</div>
        </div>)}
        <p role="status" className="text-sm text-indigo-800">{message}</p>
    </section>;
}
