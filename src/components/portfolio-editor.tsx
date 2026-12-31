"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Award, Check, CodeXml, Eye, EyeOff, FolderGit2, LockKeyhole, Plus, Send, Trash2, Users, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { audience, fromProfile, limits, newProject, preparePortfolio, previewPortfolio,
    type Portfolio, type PortfolioItem, type PortfolioProfile, type PortfolioState, type Project, type Showcase } from "@/lib/portfolio";
import { Skeleton } from "./panel-loading";
import { ShowcaseDialog } from "./portfolio-showcase";

const panel="min-w-0 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";
const input="mt-1.5 block min-h-11 min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-normal text-slate-950 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-indigo-500";
const secondary="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50";
const label="block text-sm font-semibold text-slate-800";
const muted="text-sm leading-6 text-slate-600";

function Visibility({checked,onChange,children,disabled=false}:{
    checked:boolean;onChange:(value:boolean)=>void;children:ReactNode;disabled?:boolean;
}) {
    return <label className={"inline-flex min-h-10 max-w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium "+
        (disabled?"bg-slate-100 text-slate-500":checked?"bg-indigo-50 text-indigo-900":"bg-slate-100 text-slate-700")}>
        <input className="size-4 shrink-0 accent-indigo-600" type="checkbox" checked={checked} disabled={disabled} onChange={e=>onChange(e.target.checked)}/>
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </label>;
}

function ItemList({kind,items,change,text,setText}:{
    kind:"skills"|"achievements";items:PortfolioItem[];change:(items:PortfolioItem[])=>void;
    text:string;setText:(value:string)=>void;
}) {
    const skills=kind==="skills";
    const [error,setError]=useState("");
    const add=()=>{
        const strings=(skills?text.split(/[,;\n|]/):[text]).map(s=>s.trim()).filter(Boolean);
        const titles=new Set(items.map(v=>v.title.toLowerCase()));
        const next=items.slice();
        for(const title of strings) {
            if(title.length>(skills?80:500))return setError("Shorten this entry.");
            if(!titles.has(title.toLowerCase())){
                titles.add(title.toLowerCase());
                next.push({title,visible:false});
            }
        }
        if (next.length>limits[kind])return setError("You can add up to "+limits[kind]+" "+kind+".");
        if (next.length===items.length)return setError("Enter a new "+(skills?"skill":"achievement")+".");
        change(next);
        setText("");setError("");
    };
    return <section className={panel}>
        <h3 className="flex items-center gap-2 text-lg font-bold tracking-tight">{skills?<CodeXml size={21}/>:<Award size={21}/>}{skills?"Skills":"Achievements"}</h3>
        <p className={muted}>Tick each {skills?"skill":"achievement"} you want to show.</p>
        {items.length>0 && <ul className={"mt-4 flex flex-wrap gap-2 "+(skills?"":"flex-col")}>
            {items.map((item,i)=><li className="flex max-w-full items-center gap-1" key={i}>
                <Visibility checked={item.visible} onChange={visible=>change(items.map((v,j)=>i===j?{...v,visible}:v))}>{item.title}</Visibility>
                <button type="button" aria-label={"Remove "+item.title} onClick={()=>change(items.filter((_,j)=>i!==j))}
                    className="shrink-0 rounded-full p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-800"><X size={16}/></button>
            </li>)}
        </ul>}
        <div className="mt-4 flex min-w-0 flex-wrap items-end gap-2">
            <label className={label+" min-w-0 flex-1 basis-48"}>{skills?"New skills":"New achievement"}
                <input className={input} value={text} maxLength={500} placeholder={skills?"Python, SQL, AutoCAD":"Award, milestone or competition"}
                    onChange={e=>{setText(e.target.value);setError("");}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();add();}}}/>
            </label>
            <button className={secondary} type="button" onClick={add}>{skills?"Add skills":"Add achievement"}</button>
        </div>
        {error && <p className="mt-2 text-sm text-rose-800" role="alert">{error}</p>}
    </section>;
}

function ProjectFields({item,index,edit,remove}:{item:Project; index:number; edit:(p:Partial<Project>)=>void; remove:()=>void}) {
    return <fieldset className="mt-5 min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
        <legend className="px-1 text-sm font-bold text-indigo-800">Project {index+1}</legend>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <Visibility checked={item.visible} onChange={visible=>edit(visible?{visible}:{visible,showRepo:false,showDemo:false})}>Show project</Visibility>
            <button type="button" className="flex items-center gap-1 p-2 text-sm font-semibold text-rose-700"
                onClick={()=>{if(!(item.title||item.description||item.demo||item.repo)||confirm("Remove this project from your portfolio? Your profile will stay unchanged."))remove();}}>
                <Trash2 size={15}/>Remove
            </button>
        </div>
        <label className={label}>Project title<input className={input} maxLength={120} value={item.title} placeholder="Campus resource planner"
            onChange={e=>edit({title:e.target.value})}/></label>
        <label className={label}>What you built
            <textarea rows={3} className={input} maxLength={600} placeholder="Describe your contribution, the tools you used and the result."
                value={item.description} onChange={e=>edit({description:e.target.value})}/>
        </label>
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
            {(["repo","demo"] as const).map(key=>{
                const repo=key==="repo";
                const share=repo?"showRepo":"showDemo";
                return <div className="min-w-0 space-y-2" key={key}>
                    <label className={label}>{repo?"GitHub repository":"Live demo"} <span className="font-normal text-slate-500">(optional)</span>
                        <input className={input} type="url" inputMode="url" autoCapitalize="none" spellCheck={false} value={item[key]}
                            placeholder={repo?"https://github.com/owner/repo":"https://example.com"} maxLength={512}
                            onChange={e=>edit({[key]:e.target.value,[share]:false})}/>
                    </label>
                    <Visibility checked={item.visible && item[share]} disabled={!item.visible || !item[key].trim()}
                        onChange={value=>edit({[share]:value})}>{repo?"Show repository":"Show demo"}</Visibility>
                </div>;
            })}
        </div>
        {!item.visible && <p className="flex items-center gap-2 text-xs text-slate-600"><EyeOff size={15}/>Hidden, including both links</p>}
    </fieldset>;
}

export default function PortfolioEditor({profile}:{profile:PortfolioProfile}){
    const [state,setState]=useState<PortfolioState|null>(null);
    const [failed,setFailed]=useState(false);
    const [request,setRequest]=useState(0);
    useEffect(()=>{
        const task=new AbortController();
        async function load(){
            const {data,error}=await supabase.rpc("my_portfolio",{p_student:profile.id}).abortSignal(task.signal);
            if(task.signal.aborted)return;
            if(error||!data)setFailed(true);
            else setState(data);
        }
        void load();
        return ()=>task.abort();
    },[profile.id,request]);
    const reload=()=>{setFailed(false);setState(null);setRequest(n=>n+1);};
    if(failed)return <section className={panel} role="alert">Couldn’t load your portfolio. <button className={secondary} onClick={reload}>Retry</button></section>;
    return state?<Workspace initial={state} profile={profile} reload={reload}/>:<Skeleton message="Loading portfolio"/>;
}

function Workspace({initial,profile,reload}:{initial:PortfolioState;profile:PortfolioProfile;reload:()=>void}){
    const [saved,setSaved]=useState(initial);
    const [content,setContent]=useState(()=>initial.draft??fromProfile(profile));
    const [options,setOptions]=useState(initial.applications);
    const [preview,setPreview]=useState<Showcase|null>(null);
    const [pending,setPending]=useState(false);
    const [error,setError]=useState("");
    const [message,setMessage]=useState("");
    const [skillText,setSkillText]=useState("");
    const [awardText,setAwardText]=useState("");
    const sharing=useRef<HTMLElement>(null);
    const current=audience(saved.applications).length;
    const selected=audience(options);
    const dirty=!!(skillText.trim()||awardText.trim()) || JSON.stringify(saved.draft??fromProfile(profile))!==JSON.stringify(content)
        || JSON.stringify(saved.applications)!==JSON.stringify(options);
    const change=(patch:Partial<Portfolio>)=>{
        setMessage("");setError("");
        setContent({...content,...patch});
    };
    useEffect(()=>{
        if(!dirty)return;
        const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
        window.addEventListener("beforeunload",warn);
        return ()=>window.removeEventListener("beforeunload",warn);
    },[dirty]);
    function validate() {
        if(skillText.trim())throw Error("Select Add skills or clear the new skills field.");
        if(awardText.trim())throw Error("Select Add achievement or clear the new achievement field.");
        return preparePortfolio(content);
    }
    function prepare(clean:Portfolio) {
        const visible=previewPortfolio(clean);
        if(!visible.projects.length&&!visible.skills.length&&!visible.achievements.length)throw Error("Choose at least one project, skill or achievement to show.");
        return visible;
    }
    function showPreview(){
        try{setMessage("");setError("");setPreview(prepare(validate()));}catch(e){setError((e as Error).message);}
    }
    async function save(stop=false){
        if(pending)return;
        setPending(true);setError("");setMessage("");
        try{
            const clean=stop?null:validate();
            if(clean && selected.length)prepare(clean);
            const {data,error}=stop ? await supabase.rpc("stop_portfolio_sharing",{p_student:profile.id}) :
                await supabase.rpc("save_portfolio",{p_student:profile.id,p_revision:saved.revision,
                    p_content:clean,p_audience:selected});
            if(error || !data){
                if(error?.code==="PVP01"||error?.code==="PVP02")throw Error("Your portfolio or recruiter list changed. Reload before saving.");
                throw Error("Couldn’t confirm the change. Reload to check your saved portfolio.");
            }
            setSaved(data);setOptions(data.applications);
            if(!stop)setContent(data.draft);
            setMessage(stop?"Sharing stopped. Any unsaved edits are still here.":selected.length?"Portfolio saved and shared.":"Portfolio saved privately.");
        } catch(e) {setError((e as Error).message);}
        finally{setPending(false);}
    }
    return <section aria-label="Portfolio editor" className="min-w-0 space-y-5 text-slate-950">
        <header className="relative isolate overflow-hidden rounded-3xl bg-linear-to-br from-indigo-950 via-indigo-800 to-indigo-600 p-6 text-white sm:p-8">
            <PanelsArt/>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-semibold">
                {current?<Users size={15}/>:<LockKeyhole size={15}/>}{current?"Shared on "+current+(current===1?" application":" applications"):"Private to you"}
            </p>
            <h2 className="text-3xl font-bold tracking-tight">My portfolio</h2>
            <p className="mt-2 max-w-md text-sm leading-6 text-indigo-50">Choose the work you want recruiters to see. Edits here won’t change your profile, résumé or AI matching evidence.</p>
            <button type="button" className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-indigo-800 xl:hidden"
                onClick={()=>{sharing.current?.focus({preventScroll:true});sharing.current?.scrollIntoView({block:"start"});}}>
                <Users size={16}/>Review sharing and save
            </button>
        </header>
        <fieldset disabled={pending} className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-5">
                <section className={panel}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="flex items-center gap-2 text-lg font-bold tracking-tight"><FolderGit2 size={21}/>Projects</h3>
                        <button className={secondary} disabled={content.projects.length>=limits.projects} type="button"
                            onClick={()=>change({projects:[...content.projects,newProject()]})}><Plus size={17}/>Add project</button>
                    </div>
                    {!content.projects.length && <p className="mt-4 rounded-2xl border border-dashed border-indigo-200 bg-indigo-50/50 p-5 text-sm leading-6 text-slate-600">
                        Start with a class project, internship or competition. You can showcase the work even without a link.
                    </p>}
                    {content.projects.map((item,i)=><ProjectFields key={i} index={i} item={item}
                        edit={patch=>change({projects:content.projects.map((p,j)=>i===j?{...p,...patch}:p)})}
                        remove={()=>change({projects:content.projects.filter((_,j)=>i!==j)})}/>)}
                    <p className="mt-4 text-xs leading-5 text-slate-500">Use public links only. Keep private data and access tokens out of descriptions and URLs.</p>
                </section>
                <ItemList kind="skills" items={content.skills} text={skillText} setText={setSkillText} change={skills=>change({skills})}/>
                <ItemList kind="achievements" items={content.achievements} text={awardText} setText={setAwardText} change={achievements=>change({achievements})}/>
            </div>
            <aside ref={sharing} tabIndex={-1} aria-label="Recruiter access" className={panel+" scroll-mt-24 space-y-4 xl:sticky xl:top-24 xl:max-h-[calc(100dvh-12rem)] xl:overflow-y-auto"}>
                <h3 className="flex items-center gap-2 text-lg font-bold tracking-tight"><Users size={21}/>Recruiter access</h3>
                <p className={muted}>Everyone you select sees the same portfolio. Leave all applications unchecked to keep it private.</p>
                <button type="button" className={secondary+" w-full"} onClick={showPreview}><Eye size={18}/>Preview as recruiter</button>
                <div className="space-y-2">
                    {!options.length && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Eligible applications appear here after you apply to a drive with an approved recruiter.</p>}
                    {options.map(a=><label key={a.application} className={"flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm "+
                        (a.shared?"border-indigo-300 bg-indigo-50":"border-slate-200")}>
                        <input className="mt-1 size-4 shrink-0 accent-indigo-600" type="checkbox" checked={a.shared}
                            onChange={e=>{setMessage("");setError("");setOptions(options.map(v=>v===a?{...a,shared:e.target.checked}:v));}}/>
                        <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{a.company}</strong><span className="block text-slate-600">{a.title}</span></span>
                    </label>)}
                </div>
                <div className="space-y-2 border-t border-slate-200 pt-4">
                    {dirty && <p className="text-sm font-medium text-amber-800">Unsaved changes</p>}
                    <button type="button" className="rv-primary w-full justify-center" onClick={()=>void save()}>
                        {pending?<span className="rv-spinner"/>:selected.length?<Send size={17}/>:<Check size={18}/>}
                        {pending?"Saving…":selected.length?"Save and share":"Save privately"}
                    </button>
                    {current>0 && <button type="button" className="min-h-11 w-full rounded-xl bg-rose-50 text-sm font-semibold text-rose-700"
                        onClick={()=>void save(true)}>Stop all sharing</button>}
                    <button type="button" className="min-h-10 w-full text-sm font-semibold text-indigo-700"
                        onClick={()=>{if(!dirty||confirm("Discard unsaved edits and reload your portfolio?"))reload();}}>Reload saved portfolio</button>
                    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
                    {message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
                </div>
                <p className="text-xs leading-5 text-slate-500">Stopping sharing blocks future views. Recruiters may retain information they already saw. Application details and separately shared documents remain available under their own rules.</p>
            </aside>
        </fieldset>
        {preview && <ShowcaseDialog preview={preview} name={profile.full_name} close={()=>setPreview(null)}/>}
    </section>;
}

function PanelsArt(){
    return <svg aria-hidden="true" viewBox="0 0 280 210" className="pointer-events-none absolute -right-3 top-0 -z-10 hidden h-full w-64 lg:block">
        <g transform="rotate(12 150 108)">
            <rect x="72" y="22" width="162" height="124" rx="18" fill="#c7d2fe" opacity=".28"/>
            <rect x="56" y="40" width="162" height="124" rx="18" fill="#c7d2fe" opacity=".48"/>
            <rect x="40" y="58" width="162" height="124" rx="18" fill="white"/>
            <circle cx="65" cy="80" r="5" fill="#fb923c"/><path d="M82 80h68" stroke="#c7d2fe" strokeWidth="7" strokeLinecap="round"/>
            <rect x="56" y="98" width="56" height="66" rx="10" fill="#e0e7ff"/>
            <path d="M124 110h60m-60 14h39m-39 29h23" stroke="#818cf8" strokeWidth="7" strokeLinecap="round"/>
            <path d="M65 130l39-19-14 39-8-14 13-16-17 12Z" fill="#f97316"/>
        </g>
    </svg>;
}
