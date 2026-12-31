"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Award, CodeXml, ExternalLink, PanelsTopLeft, X } from "lucide-react";
import { projectLink, type Showcase } from "@/lib/portfolio";
import { supabase } from "@/lib/supabase";

function ProjectLink({ url, kind }: { url:string; kind:"repo"|"demo" }) {
    if (!url) return null;
    let href:string;
    try { href=projectLink(url,kind); } catch { return null; }
    return <a className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100"
        href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {kind==="repo" ? <CodeXml size={16}/> : <ExternalLink size={16}/>}
        <span className="min-w-0 [overflow-wrap:anywhere]">{kind==="repo" ? "GitHub repository" : "Live demo · "+new URL(href).hostname}</span>
        <ArrowUpRight className="shrink-0" size={15}/>
    </a>;
}

// Both roles see the same renderer. HR receives only the database projection.
export function ShowcaseDialog({ name, preview, application, close }: {
    name:string; close:()=>void;
} & ({preview:Showcase;application?:never}|{application:string;preview?:never})) {
    const ref=useRef<HTMLDialogElement>(null);
    const heading=useId();
    const [result,setResult]=useState<Showcase|null|undefined>(preview);
    const [error,setError]=useState(false);
    const [retry,setRetry]=useState(0);
    useEffect(()=>{
        const dialog=ref.current!;
        dialog.showModal();
        return ()=>dialog.close();
    },[]);
    useEffect(()=>{
        if (!application) return;
        let active=true;
        let task:AbortController | undefined;
        const refresh=async()=>{
            task?.abort();
            if (document.hidden) {
                setResult(undefined);
                return;
            }
            const request=new AbortController();
            task=request;
            const {data,error}=await supabase.rpc("applicant_portfolio",{p_application:application})
                .abortSignal(request.signal);
            if (!active || request.signal.aborted) return;
            setError(!!error);
            setResult(error?null:data);
        };
        void refresh();
        const timer=setInterval(refresh,20000);
        document.addEventListener("visibilitychange",refresh);
        return ()=>{
            active=false;
            task?.abort();
            clearInterval(timer);
            document.removeEventListener("visibilitychange",refresh);
        };
    },[application,retry]);
    return <dialog ref={ref} aria-labelledby={heading} onCancel={e=>{e.preventDefault();close();}}
        className="m-auto max-h-[90dvh] w-[min(94vw,44rem)] overflow-y-auto rounded-3xl bg-white text-left text-slate-950 shadow-xl backdrop:bg-slate-950/50">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-100 bg-white/95 px-5 py-4 backdrop-blur">
            <h2 id={heading} className="font-bold">{preview?"Recruiter preview":"Student portfolio"}</h2>
            <button className="rounded-full bg-slate-100 p-2.5" aria-label="Close portfolio" onClick={close}><X size={19}/></button>
        </header>
        <div className="space-y-5 p-5 [overflow-wrap:anywhere] sm:p-7">
            {error ? <p role="alert">Couldn’t verify sharing. <button className="font-bold text-indigo-700" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>
                : result===undefined ? <p role="status">Checking access…</p>
                : !result ? <p role="status">This portfolio is no longer shared with you.</p>
                : <>
                    <div className="rounded-2xl bg-linear-to-br from-indigo-950 to-indigo-700 p-6 text-white">
                        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-indigo-100"><PanelsTopLeft size={17}/> Selected work</p>
                        <h3 className="mt-2 text-2xl font-bold tracking-tight">{name}</h3>
                        {result.skills.length>0 && <ul aria-label="Shared skills" className="mt-4 flex flex-wrap gap-2">
                            {result.skills.map(skill=><li className="max-w-full rounded-full bg-white/15 px-3 py-1 text-sm" key={skill}>{skill}</li>)}
                        </ul>}
                    </div>
                    {result.projects.map((p,i)=><article key={i} className="space-y-2 rounded-2xl border border-slate-200 p-4 sm:p-5">
                        <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">Project {String(i+1).padStart(2,"0")}</p>
                        <h4 className="text-lg font-bold">{p.title}</h4>
                        {p.description && <p className="whitespace-pre-wrap text-sm leading-6 text-slate-600">{p.description}</p>}
                        {(p.repo||p.demo) && <div className="flex flex-wrap gap-2 pt-1">
                            <ProjectLink url={p.repo} kind="repo"/><ProjectLink url={p.demo} kind="demo"/>
                        </div>}
                    </article>)}
                    {result.achievements.length>0 && <section>
                        <h4 className="mb-3 text-lg font-bold">Achievements</h4>
                        <ul className="space-y-3">{result.achievements.map((title,i)=><li key={i} className="flex gap-3 text-sm leading-6">
                            <Award className="shrink-0 text-amber-600" size={21}/>{title}</li>)}</ul>
                    </section>}
                    <p className="text-xs text-slate-500">Student-provided information. External links open in a new tab.</p>
                </>}
        </div>
    </dialog>;
}

export function useSharedPortfolios(drive:string,approved:boolean,roster:unknown) {
    const [shared,setShared]=useState<Set<string>>(new Set());
    useEffect(()=>{
        if (!approved) return;
        const controller=new AbortController();
        const refresh=async()=>{
            const {data,error}=await supabase.rpc("shared_portfolio_ids",{p_drive:drive}).abortSignal(controller.signal);
            if (!controller.signal.aborted) setShared(new Set(error?[]:data));
        };
        void refresh();
        window.addEventListener("focus",refresh);
        return ()=>{controller.abort();window.removeEventListener("focus",refresh);};
    },[approved,drive,roster]);
    return shared;
}
