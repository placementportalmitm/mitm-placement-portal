"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BadgeCheck, BookOpen, Building2, Check, ChevronRight, GraduationCap, Inbox, LockKeyhole, RefreshCw, Search, Send, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { alumniError, matchesAlumni, ongoing, type Network, type Mentor, type Conversation, type Experience, type Entry } from "@/lib/alumni";
import { Empty, Monogram } from "./portal-frame";
import { PanelLoading } from "./panel-loading";

const panel="min-w-0 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";
const field="block min-h-11 min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-normal text-slate-950 focus:border-indigo-500 focus:outline-indigo-500";
const hint="text-sm leading-6 text-slate-600";
const button="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition active:scale-[.98] disabled:cursor-wait disabled:opacity-60";
const primary=button+" bg-indigo-600 text-white hover:bg-indigo-700";
const secondary=button+" bg-indigo-50 text-indigo-800 hover:bg-indigo-100";
const danger=button+" bg-rose-50 text-rose-800 hover:bg-rose-100";
const detail="cursor-pointer py-2 text-sm font-bold text-indigo-700";
const timestamp=(value:string)=>new Date(value).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"})+" IST";
const privacy="Leave out contact details, links, confidential questions and other people's personal information.";

type Change=(action:string,entry:Entry|undefined,data?:Record<string,string>,then?:()=>void)=>void;
function send(e:FormEvent<HTMLFormElement>,change:Change,action:string,row?:Entry,then?:()=>void) {
    e.preventDefault();
    const data:Record<string,string>={};
    new FormData(e.currentTarget).forEach((v,key)=>{data[key]=String(v).trim()});
    change(action,row,data,then);
}
function Field({title,name,min=2,max=90,initial="",example,lines}:{
    title:string;name:string;min?:number;max?:number;initial?:string;example?:string;lines?:number;
}) {
    const props={name,required:true,minLength:min,maxLength:max,defaultValue:initial,placeholder:example,className:field};
    return <label className="grid min-w-0 gap-1.5 text-sm font-semibold text-slate-800">
        <span>{title} {lines&&<span className="font-normal text-slate-500">· {min}–{max} characters</span>}</span>
        {lines?<textarea {...props} rows={lines}/>:<input {...props}/>}
    </label>;
}
function Employer({record}:{record?:Mentor|Experience}) {
    return <div className="grid gap-4 sm:grid-cols-2">
        <Field name="company" title="Company" initial={record?.company}/>
        <Field name="position" title="Job title" initial={record?.position}/>
    </div>;
}
function Status({state}:{state:string}) {
    const color=state==="approved"||state==="accepted"?"bg-emerald-50 text-emerald-800":
        state==="pending"?"bg-amber-50 text-amber-900":"bg-slate-100 text-slate-700";
    return <span className={"inline-flex rounded-full px-3 py-1 text-xs font-bold capitalize "+color}>{state}</span>;
}
function Identity({person}:{person:Mentor}) {
    return <div className="flex min-w-0 items-center gap-3"><Monogram name={person.name}/>
        <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-1.5 font-bold text-slate-950">{person.name}
                {person.state==="approved"&&<span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800"><BadgeCheck size={16}/> Verified</span>}
            </h3>
            <p className={hint}>{[person.programme,person.batch&&"Batch "+String(person.batch).slice(-2),person.usn].filter(Boolean).join(" · ")}</p>
        </div></div>;
}
function Profile({person,children}:{person:Mentor;children?:ReactNode}) {
    return <article className={panel+" flex flex-col gap-4"}>
        <Identity person={person}/>
        <div><h4 className="text-lg font-bold text-slate-950">{person.position}</h4>
            <p className="flex items-center gap-2 text-sm font-semibold text-indigo-700"><Building2 size={16} className="shrink-0"/>{person.company}</p></div>
        <p className={hint+" flex-1 whitespace-pre-wrap"}>{person.bio}</p>
        {children}
    </article>;
}
function Story({item,person,children}:{item:Experience;person:Mentor;children?:ReactNode}) {
    return <article className={panel+" space-y-4"}>
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="text-sm font-bold text-indigo-700">{item.company} · {item.year}</p>
                <h3 className="text-xl font-bold text-slate-950">{item.position}</h3></div>
            <Identity person={person}/>
        </div>
        <div><h4 className="mb-1 font-semibold text-slate-900">Interview rounds</h4>
            <p className={hint+" whitespace-pre-wrap"}>{item.rounds}</p></div>
        <div className="rounded-2xl bg-teal-50 p-4 text-teal-950"><h4 className="mb-1 flex items-center gap-2 font-semibold"><BookOpen size={17}/> How to prepare</h4>
            <p className="whitespace-pre-wrap text-sm leading-6">{item.advice}</p></div>
        {children}
    </article>;
}

function Review({record,person,change}:{record:Mentor|Experience;person:Mentor;change:Change}) {
    const profile="bio" in record;
    const kind=profile?"profile":"story";
    const pending=record.state==="pending";
    return <div className="space-y-3 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-center gap-2"><Status state={record.state}/>
            <span className="text-xs text-slate-500">{timestamp(record.changed)}</span></div>
        {record.note&&<p className={hint}>{record.note}</p>}
        {pending&&(profile||person.state==="approved")&&
            <form className="space-y-3" onSubmit={e=>send(e,change,"approve_"+kind,record)}>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-indigo-600"/>
                    {profile?"I checked graduation, identity and employment against the college record.":"I reviewed this story for accuracy, privacy and confidential content."}
                </label>
                <button className={primary}><Check size={16}/>{profile?"Verify mentor":"Publish story"}</button>
            </form>}
        {!profile&&person.state!=="approved"&&<p className={hint}>Hidden until the mentor is verified.</p>}
        {(pending||record.state==="approved")&&<details>
            <summary className={detail+" text-rose-800"}>{pending?"Return for changes":profile?"Revoke verification":"Remove story"}</summary>
            <form className="space-y-3" onSubmit={e=>send(e,change,"return_"+kind,record)}>
                <Field title="Reason shared with the author" name="note" min={5} max={400} lines={2}/>
                {profile&&!pending&&<p className={hint}>This hides their stories and closes all open requests.</p>}
                <button className={danger}>Confirm removal and send reason</button>
            </form>
        </details>}
    </div>;
}

function Mentorship({thread,change}:{thread:Conversation;change:Change}) {
    const {incoming,state,messages}=thread;
    return <article className={panel+" space-y-4"}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div>
            <p className="text-sm font-semibold text-indigo-700">{incoming?"From ":"To "}{thread.name}</p>
            <h3 className="text-lg font-bold">{thread.topic}</h3></div><Status state={state}/></div>
        <p className={hint+" whitespace-pre-wrap"}>{thread.question}</p>
        <div className="space-y-2">{messages.map((msg,i)=>{
            const mine=msg.mentor===incoming;
            return <div key={i} className={"max-w-[92%] rounded-2xl p-3 "+(mine?"ml-auto bg-indigo-50":"bg-slate-100")}>
                <p className="text-xs font-semibold text-slate-600">{mine?"You":thread.name} · {timestamp(msg.sent)}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{msg.body}</p>
            </div>
        })}</div>
        {state==="pending"&&<div className="flex flex-wrap gap-2">
            {incoming?<><button className={primary} onClick={()=>change("accept",thread)}>Accept request</button>
                <button className={danger} onClick={()=>change("decline",thread)}>Decline</button></>:
                <button className={secondary} onClick={()=>change("cancel",thread)}>Cancel request</button>}
        </div>}
        {state==="accepted"&&<>
            {messages.length<50?<form className="space-y-3" onSubmit={e=>send(e,change,"reply",thread)}>
                <Field name="body" title="Your reply" min={1} max={1000} lines={3}/>
                <button className={primary}><Send size={16}/> Send reply</button>
            </form>:<p className={hint}>You reached 50 replies. Close this conversation to start another.</p>}
            <details><summary className={detail}>End mentorship</summary>
                <button className={danger} onClick={()=>change("close",thread)}>Close conversation for both of us</button></details>
        </>}
        <p className="text-xs text-slate-500">Updated {timestamp(thread.changed)}</p>
    </article>;
}

function Contribute({data,person,change}:{data:Network;person?:Mentor;change:Change}) {
    const eligible=data.batch&&data.batch<=data.currentYear;
    const verified=person?.state==="approved";
    return <div className="space-y-5">
        <section className={panel+" space-y-4"}>
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold">Your mentor profile</h2>
                {person&&<Status state={person.state}/>}</div>
            <p className={hint}>Graduated from MIT Mysore? The placement office checks your identity, graduating batch and employer before listing you. Your name, programme, batch and profile will be visible to signed-in students.</p>
            {person?.note&&<p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">TPO feedback · {person.note}</p>}
            {verified&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-teal-50 p-4">
                <div><Identity person={person}/><p className={hint}>{person.position} · {person.company}</p></div>
                <button className={secondary} onClick={()=>change("availability",person)}>{person.available?"Pause new requests":"Resume requests"}</button>
            </div>}
            {!eligible?<p className={hint}>You need a TPO-confirmed graduating batch for this year or earlier. You can still browse stories and request guidance.</p>:
                <details open={!person||person.state==="returned"||person.state==="withdrawn"}>
                    <summary className={detail}>{person?"Edit and resubmit":"Apply to mentor"} · Batch {String(data.batch).slice(-2)}</summary>
                    <form className="mt-2 space-y-4" onSubmit={e=>send(e,change,"profile",person)}>
                        <Employer record={person}/>
                        <Field name="bio" title="How can you help students?" min={20} max={500} lines={4} initial={person?.bio} example="Share the topics you mentor and your industry experience."/>
                        <p className={hint}>{privacy}</p>
                        <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1 size-4 shrink-0 accent-indigo-600"/>
                            I have graduated and agree to receive requests once verified. {verified&&"Resubmission will hide my listing and stories and close open conversations."}</label>
                        <button className={primary}>Submit for verification</button>
                    </form>
                </details>}
            {person&&person.state!=="withdrawn"&&<details><summary className={detail+" text-rose-800"}>Withdraw profile</summary>
                <p className={hint}>Your listing and stories will disappear and all open conversations will close.</p>
                <button className={danger+" mt-2"} onClick={()=>change("withdraw_profile",person)}>Confirm withdrawal</button></details>}
        </section>
        {verified&&<section className={panel}>
            <h2 className="text-xl font-bold">Share a placement experience</h2>
            <p className={hint+" mt-1"}>Describe one company and role. Each story goes to the TPO for review. {privacy}</p>
            <form key={data.stories.length} className="mt-4 space-y-4" onSubmit={e=>send(e,change,"story",person)}>
                <Employer record={person}/>
                <label className="grid max-w-52 gap-1.5 text-sm font-semibold">Interview year
                    <input className={field} name="year" type="number" required min={1990} max={data.currentYear} defaultValue={data.batch??data.currentYear}/></label>
                <Field name="rounds" title="Interview rounds" min={20} max={1800} lines={5} example="Describe the sequence, format and skills assessed in each round."/>
                <Field name="advice" title="Preparation advice" min={20} max={1200} lines={4} example="What would you practise first? Include a concrete exercise or study routine."/>
                <button className={primary}>Submit story for review</button>
            </form>
        </section>}
        {person&&data.stories.filter(x=>x.mentor===person.id).map(x=>
            <Story key={x.id+x.revision} item={x} person={person}>
                <Status state={x.state}/>{x.note&&<p className={hint}>TPO feedback · {x.note}</p>}
                {x.state!=="withdrawn"&&<details><summary className={detail}>Withdraw story</summary>
                    <button className={danger} onClick={()=>change("withdraw_story",x)}>Confirm withdrawal</button></details>}
            </Story>)}
    </div>;
}

type View="people"|"stories"|"requests"|"contribute";
export default function AlumniNetwork({staff=false}:{staff?:boolean}) {
    const [network,setNetwork]=useState<Network|null>(null);
    const [view,setView]=useState<View>("people");
    const [query,setQuery]=useState("");
    const [filter,setFilter]=useState(staff?"pending":"all");
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState("");
    const [notice,setNotice]=useState("");
    const [limit,setLimit]=useState(12);
    const lock=useRef(false);
    const refresh=useCallback(async()=>{
        const {data,error}=await supabase.rpc("alumni_home");
        if(error||!data||data.staff!==staff) throw Error("network");
        setNetwork(data);
    },[staff]);
    const sync=useCallback(async()=>{
        if(lock.current)return;
        lock.current=true;
        setBusy(true);setError("");setNotice("");
        try {await refresh()}
        catch {setNetwork(null);setError("The alumni network could not load. Please refresh.")}
        finally {lock.current=false;setBusy(false)}
    },[refresh]);
    useEffect(()=>{
        const controller=new AbortController();
        void supabase.rpc("alumni_home").abortSignal(controller.signal).then(({data,error})=>{
            if(controller.signal.aborted)return;
            if(error||!data||data.staff!==staff)setError("The alumni network could not load. Please refresh.");
            else setNetwork(data);
        });
        return ()=>controller.abort();
    },[staff]);
    const change:Change=async(action,record,values={},then)=>{
        if(lock.current)return;
        lock.current=true;setBusy(true);setError("");setNotice("");
        try {
            const {error}=await supabase.rpc("alumni_change",{
                p_action:action,p_id:record?.id??null,p_revision:record?.revision??0,p_data:values
            });
            if(error){setError(alumniError(error.code));return}
            try {await refresh()}
            catch {setNetwork(null);setError("Saved. Refresh to load your latest changes.");return}
            then?.();
            setNotice(action==="request"?"Request sent. Open My requests to follow up.":
                action==="story"||action==="profile"?"Submitted for TPO review.":"Changes saved.");
        }catch{setError(alumniError(""))}
        finally {lock.current=false;setBusy(false)}
    };
    if(!network)return error?<div role="alert" className={panel}>{error} <button className={secondary} onClick={sync}>Refresh</button></div>:<PanelLoading/>;
    const {mentors,stories,requests}=network;
    const own=mentors.find(p=>p.mine);
    const people=new Map(mentors.map(p=>[p.id,p]));
    const listed=mentors.filter(p=>staff||p.state==="approved");
    const published=stories.filter(s=>staff||(s.state==="approved"&&people.get(s.mentor)?.state==="approved"));
    const review=(state:string)=>staff?(filter==="all"||state===filter):true;
    const profiles=listed.filter(p=>review(p.state)&&(staff||filter!=="open"||p.available)&&
        matchesAlumni(query,[p.name,p.programme,p.company,p.position,p.bio,p.usn]));
    const experiences=published.filter(s=>review(s.state)&&matchesAlumni(query,[s.company,s.position,s.rounds,s.advice]));
    const count=view==="people"?profiles.length:experiences.length;
    const browse=view==="people"||view==="stories";
    const openThreads=requests.filter(ongoing);
    const tabs:[View,string,number?][]=[
        ["people",staff?"Mentor profiles":"Find mentors",staff?mentors.filter(x=>x.state==="pending").length:listed.length],
        ["stories",staff?"Story reviews":"Placement stories",staff?stories.filter(x=>x.state==="pending").length:published.length],
    ];
    if(!staff)tabs.push(["requests","My requests",openThreads.length],["contribute","Mentor profile"]);
    function select(key:View){
        setView(key);setQuery("");setFilter(staff?"pending":"all");setLimit(12);setNotice("");setError("");
    }
    return <section className="relative min-w-0 space-y-5 text-slate-950 [overflow-wrap:anywhere]" aria-busy={busy}>
        <div className="relative isolate overflow-hidden rounded-3xl bg-linear-to-br from-indigo-950 via-indigo-900 to-indigo-700 p-5 text-white sm:p-7">
            <GraduationCap aria-hidden size={220} strokeWidth={1} className="pointer-events-none absolute -right-9 -bottom-12 -z-10 -rotate-12 opacity-10"/>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-indigo-100"><Users size={17}/> MIT Mysore · Alumni</span>
                <button disabled={busy} onClick={sync} className={button+" border border-white/25 bg-white/10 hover:bg-white/20"}>
                    <RefreshCw size={16} className={busy?"motion-safe:animate-spin":""}/>Refresh</button>
            </div>
            <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">{staff?"Alumni moderation":"Alumni network"}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-indigo-100">{staff?
                "Check each graduate against the college record. Review stories separately before students see them. Counts show pending reviews.":
                "Meet verified graduates, explore their interview experiences and ask a mentor for guidance."}</p>
        </div>
        {(notice||error)&&<div role={error?"alert":"status"} className={"sticky top-2 z-10 flex items-center justify-between gap-3 rounded-xl p-3 text-sm shadow-sm "+(error?"bg-rose-50 text-rose-900":"bg-teal-50 text-teal-900")}>
            {error||notice}<button className="p-2 font-bold" onClick={()=>{setError("");setNotice("")}}>Dismiss</button></div>}
        <fieldset disabled={busy} className="min-w-0 space-y-5">
            <div role="group" aria-label="Alumni sections" className="flex flex-wrap gap-2">
                {tabs.map(([key,label,n])=><button key={key} aria-pressed={key===view} onClick={()=>select(key)}
                    className={key===view?primary:secondary}>{label}
                    {n!==undefined&&<span className="rounded-full bg-black/10 px-2 text-xs">{n}</span>}</button>)}
            </div>
            {browse&&<>
                <div className="flex flex-wrap items-center gap-3">
                    <label className="relative min-w-0 flex-[1_1_260px]">
                        <Search aria-hidden size={18} className="absolute top-3.5 left-3 text-slate-500"/>
                        <input type="search" aria-label="Search alumni" placeholder={view==="people"?"Company, role or mentor":"Company, role or topic"}
                            className={field+" pl-10!"} value={query} onChange={e=>{setQuery(e.target.value);setLimit(12)}}/>
                    </label>
                    {staff?<select aria-label="Review status" value={filter} className={field+" max-w-52"} onChange={e=>{setFilter(e.target.value);setLimit(12)}}>
                        <option value="pending">Awaiting review</option><option value="approved">Approved</option>
                        <option value="returned">Returned</option><option value="withdrawn">Withdrawn</option><option value="all">All submissions</option>
                    </select>:view==="people"&&<label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                        <input type="checkbox" className="size-4 accent-indigo-600" checked={filter==="open"} onChange={e=>setFilter(e.target.checked?"open":"all")}/>Accepting requests</label>}
                </div>
                {!staff&&view==="stories"&&<p className={hint}>Personal experiences reviewed by the placement office. Check the current campus drive for official requirements.</p>}
                {!count&&<Empty icon={Search} title={query?"No matching results":staff?"No submissions in this view":view==="people"?"No mentors available yet":"No published stories yet"}>
                    {query||filter==="open"?<button className={secondary} onClick={()=>select(view)}>Clear filters</button>:
                    staff?"Choose another review status to see earlier decisions.":"Check back after the placement office approves new submissions."}
                </Empty>}
            </>}
            {view==="people"&&<div className="grid items-start gap-4 xl:grid-cols-2">
                {profiles.slice(0,limit).map(person=>{
                    const active=openThreads.find(t=>!t.incoming&&t.mentor===person.id);
                    return <Profile key={person.id+person.revision} person={person}>
                        {staff?<Review record={person} person={person} change={change}/>:
                            person.mine?<button className={secondary} onClick={()=>select("contribute")}>Manage your listing</button>:
                            active?<button className={secondary} onClick={()=>select("requests")}>View {active.state} request <ChevronRight size={16}/></button>:
                            !person.available?<p className={hint}>Not accepting new requests</p>:
                            <details><summary className={primary}>Request mentorship <ChevronRight size={16}/></summary>
                                <form className="mt-4 space-y-3" onSubmit={e=>send(e,change,"request",person,()=>select("requests"))}>
                                    <Field title="Topic" name="topic" min={3} example="Preparing for a case interview"/>
                                    <Field title="What would you like help with?" name="question" min={15} max={800} lines={4}/>
                                    <p className={hint}>The mentor will see your name and question. {privacy}</p>
                                    <button className={primary}><Send size={16}/> Send request</button>
                                </form>
                            </details>}
                    </Profile>
                })}
            </div>}
            {view==="stories"&&experiences.slice(0,limit).map(item=>{
                const author=people.get(item.mentor);
                if(!author)return null;
                return <Story key={item.id+item.revision} item={item} person={author}>
                    {staff?<Review record={item} person={author} change={change}/>:
                        !author.mine&&<button className={secondary} onClick={()=>{select("people");setQuery(author.name)}}>View mentor <ChevronRight size={16}/></button>}
                </Story>
            })}
            {browse&&count>limit&&<button className={secondary} onClick={()=>setLimit(n=>n+12)}>Show more · {count-limit} remaining</button>}
            {view==="requests"&&<>
                <p className={hint+" flex items-start gap-2"}><LockKeyhole size={17} className="mt-1 shrink-0"/>
                    Only you and the other participant see your messages. Refresh for updates. {privacy}</p>
                {!requests.length&&<Empty icon={Inbox} title="No requests yet">Choose a mentor and send a specific question to start a conversation.</Empty>}
                {requests.map(t=><Mentorship key={t.id+t.revision} thread={t} change={change}/>)}
            </>}
            {view==="contribute"&&<Contribute key={own?.revision??0} data={network} person={own} change={change}/>}
        </fieldset>
    </section>;
}
