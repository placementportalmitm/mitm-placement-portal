"use client";

import { AiLanguageSwitch, useAiLanguage } from "./ai-language";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { openPanel, visit } from "./portal-navigation";
import { ArrowRight, BookOpen, BriefcaseBusiness, CalendarDays, CheckCircle2, ChevronRight, CircleHelp, Compass, FileSearch, GraduationCap, House, ListChecks, MapPin, MessagesSquare, Minus, NotebookPen, PanelsTopLeft, Rocket, Sparkles, Trophy, UserRound, X } from "lucide-react";
import { activeInterviews, formatStageTime, type StudentApplication } from "@/lib/application-history";
import { acceptsApplications } from "@/lib/drive-search";
import { applicationBlockReason, type StudentAcademics } from "@/lib/drive-eligibility";
import type { StudentDrive } from "./drive-details";
import { Empty, Metrics, Monogram, Welcome, type Destination } from "./portal-frame";
import { SelectionGlide } from "./selection-glide";
import { PanelLoading } from "./panel-loading";

const SkillGap = dynamic(() => import("./skill-gap").then(m=>m.SkillGap), {loading:PanelLoading});
const ResumeAnalysis = dynamic(() => import("./resume-analysis").then(m=>m.ResumeAnalysis), {loading:PanelLoading});
const MockInterview = dynamic(() => import("./mock-interview").then(m=>m.MockInterview), {loading:PanelLoading});

export type StudentSection = "overview" | "campus-drives" | "my-applications" | "profile" | "portfolio" | "placement-support" | "career" | "alumni";
export const studentNav: Destination<StudentSection>[] = [
    {key:"overview",name:"Overview",short:"Home",icon:House,group:"Workspace"},
    {key:"campus-drives",name:"Campus Drives",short:"Drives",icon:BriefcaseBusiness},
    {key:"my-applications",name:"My Applications",short:"Applications",icon:ListChecks},
    {key:"profile",name:"My profile",short:"Profile",icon:UserRound},
    {key:"portfolio",name:"Portfolio",icon:PanelsTopLeft},
    {key:"career",name:"Career guidance",icon:Compass,group:"Preparation"},
    {key:"alumni",name:"Alumni network",icon:GraduationCap},
    {key:"placement-support",name:"Placement support",icon:CircleHelp},
];

export function studentSection(hash: string): StudentSection {
    if (hash.startsWith("drive-")) return "campus-drives";
    if (hash.startsWith("application-") || hash==="official-offers") return "my-applications";
    return studentNav.find(item=>item.key===hash)?.key ?? "overview";
}

type StudentProps = {
    profile:StudentAcademics & {id:string; full_name:string; resume_url:string|null};
    applications:StudentApplication[]|null;
    jobs:StudentDrive[];
    now:number;
    gaps:string[]|null;
    failure:boolean;
    offerCount:number|null;
    edit:()=>void;
    drives:(id?:string,eligible?:boolean)=>void;
};
export function StudentHome({profile,jobs,applications,now,gaps,failure,offerCount,drives,edit}:StudentProps) {
    const open=jobs.filter(job=>acceptsApplications(job,now)).sort((a,b)=>Date.parse(a.deadline)-Date.parse(b.deadline));
    const eligible=open.filter(job=>!job.application_status && !applicationBlockReason(profile,job,gaps));
    const next=activeInterviews(applications??[],now)[0];
    const interviewJob=jobs.find(j=>j.id===next?.job_id);
    const first=profile.full_name.trim().split(/\s+/)[0];
    const priority=profile.has_pending_offer ? "offer" : profile.is_placed ? "placed" : gaps?.length ? "profile" : "drives";
    const greeting=priority==="placed" ? "Congratulations" : "Welcome back";
    const action=priority==="offer"||priority==="placed" ? ()=>{visit("my-applications");} : priority==="profile"?edit:()=>drives();
    return <>
        <Welcome label="Student workspace" title={greeting+(first?", "+first:"")+"!"}
            copy={priority==="offer"?"You have an offer waiting for your decision.":priority==="placed"?"Your placement is confirmed. Review your offer and next steps.":priority==="profile"?"Finish your profile to start applying for campus drives.":eligible.length?
                "You’re eligible for "+eligible.length+" open "+(eligible.length===1?"drive.":"drives.")+" Check the deadlines before you apply.":
                "Track your applications and prepare for your next opportunity."}
            action={priority==="profile"?"Complete profile":priority==="drives"?"Explore drives":"My Applications"} onAction={action}/>
        <Metrics items={[
            {icon:BriefcaseBusiness,label:"Open drives",value:failure?"—":open.length,action:()=>drives()},
            {icon:CheckCircle2,label:"Eligible to apply",value:failure||!gaps?"—":eligible.length,action:()=>drives(undefined,true)},
            {icon:NotebookPen,label:"Applications",value:applications?.length??"—",action:()=>{visit("my-applications");}},
            {icon:Trophy,label:"Offers received",value:offerCount??"—",action:()=>{visit(offerCount?"official-offers":"my-applications");}},
        ]}/>
        <div className="rv-columns">
            <section className="rv-panel">
                <header><h2>Campus drives</h2><button onClick={()=>drives()}>View all <ArrowRight size={15}/></button></header>
                {failure ? <Empty title="Drives unavailable" icon={BriefcaseBusiness}>Open Campus Drives to try again.</Empty> :
                    open.length ? open.slice(0,4).map(job=>
                        <button key={job.id} className="rv-drive" onClick={()=>drives(job.id)}>
                            <Monogram name={job.company_name||job.title}/>
                            <div><strong>{job.title}</strong><small>{job.company_name || "Campus drive"}</small>
                                <p><MapPin size={13}/>{job.location||"Location pending"} <span>·</span> ₹{job.ctc_lpa} LPA</p></div>
                            <span className={eligible.includes(job)?"rv-green":"rv-pill"}>{job.application_status?"Applied":eligible.includes(job)?"Eligible":"View criteria"}</span>
                            <ChevronRight size={17}/>
                        </button>):<Empty title="No open drives right now" icon={BriefcaseBusiness}>Check past drives or prepare your profile for the next opening.</Empty>}
            </section>
            <section className="rv-panel">
                <header><h2>Up next</h2><CalendarDays size={18}/></header>
                {next && <a className="rv-event" href={"#application-"+next.job_id}><i><MessagesSquare size={20}/></i><div>
                    <strong>{next.interview_round||"Interview"} · {interviewJob?.company_name||"Campus drive"}</strong>
                    <small>{formatStageTime(next.interview_at)}</small></div></a>}
                {open.filter(j=>!j.application_status).slice(0,next?2:3).map(job=>{
                    const date=new Date(job.deadline);
                    return <button key={job.id} onClick={()=>drives(job.id)} className="rv-event">
                        <time dateTime={job.deadline}>{date.toLocaleDateString("en-IN",{day:"2-digit",timeZone:"Asia/Kolkata"})}
                        <span>{date.toLocaleDateString("en-IN",{month:"short",timeZone:"Asia/Kolkata"})}</span></time>
                        <div><strong>{job.company_name||job.title}</strong><small>Apply by {date.toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata",hour12:true})} IST</small></div>
                    </button>;
                })}
                {!next&&!open.some(j=>!j.application_status)&&<Empty icon={CalendarDays} title="Your schedule is clear">Interviews and application deadlines will appear here.</Empty>}
                <a href="#career" className="rv-guide"><Compass size={18}/> Career guidance <ArrowRight size={16}/></a>
            </section>
        </div>
    </>;
}

const assistants=[
    {name:"Skill gaps",icon:BookOpen,help:"Open today’s plan, review weak topics and practise with fresh quizzes."},
    {name:"Mock interview",icon:MessagesSquare,help:"Practise technical or HR questions for a role you applied to."},
    {name:"Résumé check",icon:FileSearch,help:"Compare your uploaded résumé with a job description."},
];
export type ToolSelection = { index: number; job: StudentDrive; application?: string };
export function PreparationTool({ selection, profile, edit, close }: Pick<StudentProps,"profile"|"edit"> & {
    selection: ToolSelection; close: () => void;
}) {
    const { index, job, application } = selection;
    if (index === 0) return <SkillGap studentId={profile.id} job={job} close={close}/>;
    if (index === 1 && application) return <MockInterview application={application} job={job}
        title={[job.company_name,job.title].filter(Boolean).join(" · ")} studentId={profile.id} close={close}/>;
    if (index === 2) return <ResumeAnalysis job={job} studentId={profile.id} hasResume={!!profile.resume_url} editProfile={edit} close={close}/>;
    return null;
}

export function AgentBar({profile,jobs,applications,edit}:Pick<StudentProps,"profile"|"jobs"|"applications"|"edit">) {
    const { t } = useAiLanguage();
    const [compact,setCompact]=useState(false);
    const [index,setIndex]=useState(0);
    const [selection,setSelection]=useState<ToolSelection|null>(null);
    const dialog=useRef<HTMLDialogElement>(null);
    const launcher=useRef<HTMLButtonElement>(null);
    const options=jobs.filter(j=>index===1 ? applications?.some(a=>a.job_id===j.id) : !j.cancelled_at);
    const close=()=>setSelection(null);
    function openTab(i:number) {
        setIndex(i);
        openPanel(dialog.current, "agents");
    }
    return <>
        <div className={"rv-agents"+(compact?" rv-small":"")} role="group" aria-label="AI agents">
            <button ref={launcher} className="rv-agent-main" onClick={()=>compact ? setCompact(false) : openTab(index)}
                aria-label={compact?"Expand AI agents":"AI agents"}><span className="rv-orb"/>AI agents</button>
            <div className="rv-agent-tray" inert={compact}>
                <div>
                    {assistants.map(({icon:Icon,name},i)=><button key={name} onClick={()=>openTab(i)}><Icon size={16}/>{name}</button>)}
                    <button onClick={() => {
                        launcher.current?.focus({ preventScroll: true });
                        setCompact(true);
                    }} aria-label="Minimize AI agents"><Minus size={17}/></button>
                </div>
            </div>
        </div>
        <dialog data-panel="agents" id="ai-picker" ref={dialog} className="rv-command rv-picker" aria-label="AI preparation">
            <div><header><strong><Sparkles size={19}/> AI agents</strong><button aria-label="Close AI agents" onClick={()=>dialog.current?.close()}><X size={19}/></button></header>
            <div className="px-4"><AiLanguageSwitch/></div>
            <div className="rv-tabs"><SelectionGlide selected={index}/>{assistants.map(({name},i)=><button key={name} aria-pressed={index===i} onClick={()=>setIndex(i)}>{t(name)}</button>)}</div>
            <p key={index}>{t(assistants[index].help)}</p>
            {options.length ? options.map(job=><button type="button" className="rv-drive" key={job.id} onClick={()=>{
                dialog.current?.close();
                setSelection({job,index,application:applications?.find(a=>a.job_id===job.id)?.id});
            }}><Monogram name={job.company_name||job.title}/><div><strong>{job.title}</strong><small>{job.company_name}</small></div><ChevronRight size={18}/></button>)
                : <Empty title={index===1?"No roles to practise yet":"No drives available"} icon={index===1?GraduationCap:Rocket}>
                    {index===1?"After you apply, select the role here to start practising.":"Choose Career guidance to start exploring roles."}
                    <a href={index===1?"#campus-drives":"#career"} onClick={()=>dialog.current?.close()}>{index===1?"Explore drives":"Career guidance"} →</a></Empty>}</div>
        </dialog>
        {selection && <PreparationTool selection={selection} profile={profile} edit={edit} close={close}/>}
    </>;
}
