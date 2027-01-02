import { useAiLanguage } from "./ai-language";
import { proseLanguage } from "@/lib/ai-language";
import { ruleGloss } from "@/lib/kannada";
import { ArrowUpRight, BookOpenCheck } from "lucide-react";
import type { ReactNode } from "react";
import { activeInterviews, formatInterviewTime, stageNames, type StudentApplication } from "@/lib/application-history";
import { applicationBlockReason, type StudentAcademics } from "@/lib/drive-eligibility";
import { acceptsApplications } from "@/lib/drive-search";
import { offerStatus, type Offer } from "@/lib/placement-offers";
import { needsDrive, type Plan } from "@/lib/assistant-guide";
import { type PolicyReply, noAnswer, relatedOnly } from "@/lib/policy-assistant";
import type { StudentDrive } from "./drive-details";

export type Dashboard = {
    student: StudentAcademics & { id: string; full_name: string; resume_url: string | null };
    jobs: StudentDrive[]; now: number; gaps: string[] | null;
    applications: StudentApplication[] | null; offers: Offer[] | null; driveError: boolean;
};

export type Destination = "profile" | "career" | "support" | "drives" | "eligible" | "applications" | "offers" | "resume" | "skills" | "mock";
export type Navigate = (destination: Destination, job?: StudentDrive) => void;
export const driveName = (job: StudentDrive) => [job.company_name, job.title].filter(Boolean).join(" · ");
const formatDate = (value: string, language: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(language === "kn" ? "kn-IN" : "en-IN", {
    timeZone:"Asia/Kolkata", day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",
}) + " IST" : "Time not confirmed";

function Source({ children }: { children: ReactNode }) {
    return <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
        <BookOpenCheck size={15} aria-hidden/>{children}
    </div>;
}

export function RuleAnswer({ answer, open }: { answer: PolicyReply; open: Navigate }) {
    const { language, t } = useAiLanguage();
    const offers = answer.sources.some(s => /\boffers?\b/i.test(s.rule));
    const profile = answer.sources.some(s => /academic|document/i.test(s.rule));
    return <>
        <Source>{t("Published placement rules · Version")} {answer.version}</Source>
        {answer.mode === "unknown" && <p>{t(noAnswer)}</p>}
        {answer.mode === "related" && <p className="font-medium text-amber-900">{t(relatedOnly)}</p>}
        {answer.sources.map(source => <div key={source.id}>
            {language === "kn" ? <p>{ruleGloss(source.rule)}</p> : source.explanation && source.explanation !== source.rule && <p>{source.explanation}</p>}
            <details className="mt-1 rounded-lg bg-slate-50 px-3 py-2" open={language === "kn" || !source.explanation || source.explanation === source.rule}>
                <summary className="cursor-pointer text-xs font-semibold leading-5 text-indigo-800">
                    {t("Rule")} {source.id} · {source.title || t("Published wording")}
                </summary>
                <blockquote lang={proseLanguage(source.rule)} className="mt-2 border-l-2 border-indigo-200 pl-3 text-sm text-slate-700">{source.rule}</blockquote>
            </details>
        </div>)}
        {answer.verificationUnavailable && <p className="text-xs text-amber-900">{t("I couldn’t confirm a direct answer. Check the published wording or try again later.")}</p>}
        {!answer.semantic && <p className="text-xs text-slate-600">{t("Only keyword search was available.")}</p>}
        {answer.mode !== "answer" ? <Jump action={()=>open("support")}>{t("Placement support")}</Jump> :
            offers ? <Jump action={()=>open("offers")}>{t("Review my offers")}</Jump> :
            profile ? <Jump action={()=>open("profile")}>{t("Edit profile")}</Jump> :
            <Jump action={()=>open("drives")}>{t("View campus drives")}</Jump>}
    </>;
}

function Jump({ action, children }: { action: () => void; children: ReactNode }) {
    return <button type="button" onClick={action} className="inline-flex max-w-full items-center gap-1 rounded-lg bg-indigo-50 px-3 py-2 text-left text-sm font-semibold text-indigo-800 hover:bg-indigo-100">
        {children}<ArrowUpRight className="shrink-0" aria-hidden size={15}/>
    </button>;
}

const featureNames = {resume:"Résumé ATS check", skills:"Skill gap analysis", mock:"Mock interview"};

export function DashboardAnswer({ data, plan, open, choose, interactive }: {
    data: Dashboard; plan: Plan; open: Navigate; choose: (job: StudentDrive) => void; interactive: boolean;
}) {
    const { language, t } = useAiLanguage();
    const date = (value: string) => t(formatDate(value, language));
    const { jobs, student, gaps, offers, applications, now, driveError } = data;
    const { topic, drive, choices } = plan;
    const job = jobs.find(item => item.id === drive);
    const application = applications?.find(a => a.job_id === drive);
    const browse = <Jump action={()=>open("drives")}>{t("Browse campus drives")}</Jump>;
    const history = <Jump action={()=>open("applications")}>{t("My Applications")}</Jump>;
    const edit = <Jump action={()=>open("profile")}>{t("Edit profile")}</Jump>;
    const all = <Jump action={()=>open("offers")}>{t("Review my offers")}</Jump>;

    const inScope = (item: {job_id: string}) => (!drive || item.job_id===drive) && (!choices || choices.includes(item.job_id));
    switch (topic) {
        case "help": return <p>{t("I can check drive requirements, find interviews and offers, open preparation tools or look up published rules. Try a company name or choose a question below.")}</p>;
        case "clarify": return <p>{t("Do you mean a campus drive, an interview or a placement offer? Choose a topic below or include the role in your question.")}</p>;
        case "career": return <><p>{t("Choose your interests and available study time to explore career paths and build a roadmap.")}</p>
            <Jump action={()=>open("career")}>{t("Career guidance")}</Jump></>;
        case "support": return <><p>{t("For an individual decision or an unpublished exception, check with the placement office. Placement support also has resources for preparation.")}</p>
            <Jump action={()=>open("support")}>{t("Placement support")}</Jump></>;
        case "profile": return <><p>{t("Open your profile to review your academic details, upload documents or update your résumé.")}</p>{edit}</>;
        case "offers": {
            if (!offers) return <><p>{t("I couldn’t load your offers. Check My Applications before making a decision.")}</p>{history}</>;
            const rows = offers.filter(inScope);
            const pending = rows.find(o=>offerStatus(o, now)==="Pending");
            const latest = pending ?? rows[0];
            return <><Source>{t("My Applications · Official offers")}</Source>
                {latest ? <><p className="font-semibold">{latest.company_at_issue} · {latest.jobs?.title || t("Placement offer")}</p>
                    <p>{t(offerStatus(latest,now))}{pending && t(" · Respond by ") + date(pending.expires_at)}</p>{all}</>
                    : <><p>{t("I don’t see an offer for this selection.")}</p>{history}</>}</>;
        }
        case "interviews":
        case "applications": {
            if (!applications) return <><p>{t("I couldn’t verify your application history right now.")}</p>{history}</>;
            const rows = applications.filter(inScope);
            const upcoming = activeInterviews(rows,now);
            const interviews = topic==="interviews";
            const visible = interviews ? upcoming : rows;
            return <><Source>{t("My Applications")} · {interviews ? t("Interview schedule") : t("Recruitment status")}</Source>
                {!visible.length && <p>{interviews ? t("I don’t see a current or upcoming interview on this schedule. Check My Applications for pending updates.") : t("I don’t see an application for this selection.")}</p>}
                {visible.slice(0,3).map(app=>{
                    const role=jobs.find(j=>j.id===app.job_id);
                    return <div key={app.id} className="border-l-2 border-indigo-200 pl-3">
                        <p className="font-semibold">{role ? driveName(role) : t("Campus application")}</p>
                        <p>{interviews && app.interview_at && app.interview_end_at ? formatInterviewTime(app.interview_at, app.interview_end_at) : t(stageNames[app.status] ?? "Check application")}</p>
                        {interviews && <p>{[app.interview_round, app.interview_location].filter(Boolean).join(" · ") || t("Check My Applications for the venue or link.")}</p>}
                        {role && <Jump action={()=>open("applications",role)}>{t("View application")}</Jump>}
                    </div>;
                })}
                {visible.length !== 1 || !jobs.some(j=>j.id===visible[0]?.job_id) ? history : null}</>;
        }
        case "drives": return <><p>{t("Search by company or role, check deadlines and bookmark drives in Campus Drives.")}</p>{browse}</>;
        case "eligible": {
            if (driveError || gaps===null) return <><p>{t("I couldn’t verify eligibility. Please refresh your dashboard.")}</p>{browse}</>;
            const eligible = jobs.filter(j => !j.cancelled_at && !j.application_status && acceptsApplications(j,now) && !applicationBlockReason(student,j,gaps));
            return <><Source>{t("Campus Drives · Profile checks")}</Source>
                <p>{eligible.length ? t("Open drives matching your current checks, excluding existing applications") : t("I don’t see an open drive you can apply to right now.")}</p>
                {eligible.slice(0,3).map(j => <div key={j.id}><Jump action={()=>open("drives",j)}>{driveName(j)}</Jump></div>)}
                {eligible.length ? <Jump action={()=>open("eligible")}>{t("All eligible drives")}</Jump> : browse}</>;
        }
    }
    if (!needsDrive(topic)) return null;
    if (driveError) return <><p>{t("I couldn’t load the campus drive details. Refresh the dashboard and try again.")}</p>{browse}</>;
    if (!drive) {
        const options=jobs.filter(j => (!choices || choices.includes(j.id)) && (topic!=="mock" || applications?.some(a=>a.job_id===j.id)));
        if (!options.length) return <><p>{topic==="mock" ? applications ? t("Choose a role you’ve applied to for a mock interview. I don’t see one available here.") : t("I couldn’t check your applications.") : t("No matching drives are visible to me.")}</p>{topic==="mock" ? history : browse}</>;
        return <><p>{choices ? t("I found more than one match. Which role do you mean?") : t("Which campus drive should I check?")}</p>
            {interactive && <label className="block text-xs font-semibold text-slate-600">{t("Choose a drive")}
                <select className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 text-sm font-normal text-slate-950"
                    value="" onChange={e=>{const item = options.find(j=>j.id===e.target.value); if (item) choose(item);}}>
                    <option value="">{t("Select company and role")}</option>
                    {options.map(j=><option key={j.id} value={j.id}>{driveName(j)} · {j.ctc_lpa} LPA · {date(j.deadline)}</option>)}
                </select>
            </label>}</>;
    }
    if (!job) return <><p>{t("This drive is no longer visible. I can’t verify its details.")}</p>{browse}</>;
    const closed = !acceptsApplications(job,now);
    const blocked = applicationBlockReason(student,job,gaps);
    const applied = !!(application || job.application_status);
    const view = <Jump action={()=>open("drives",job)}>{t("View drive")}</Jump>;
    const prepare = topic==="mock" || topic==="skills" || topic==="resume";
    return <>
        <Source>{topic==="eligibility" ? t("Campus Drives · My profile") : t("Campus Drives")}</Source>
        <p className="font-semibold text-slate-950">{driveName(job)}</p>
        {job.cancelled_at ? <p>{t("This drive was cancelled.")}</p> :
        prepare ? <>
            {topic==="mock" && !application ? <p>{t("Mock interviews are available for roles you’ve applied to. Check your application first.")}</p> :
             topic==="resume" && !student.resume_url ? <><p>{t("Save a résumé PDF in your profile before running an ATS check.")}</p>{edit}</> :
             <Jump action={()=>open(topic,job)}>{t("Open")} {t(featureNames[topic])}</Jump>}
        </> : topic==="details" ? <>
            <p>{job.location || t("Location not listed")} · {job.ctc_lpa} LPA</p>
            <p><strong>{t("Required skills")}</strong> · {job.required_skills?.join(", ") || t("Not specified. Check the job description.")}</p>
            <p>{closed ? t("Applications closed") : t("Apply by")} · {date(job.deadline)}</p>
        </> : topic==="deadline" ? <p>{closed ? t("Applications closed. Listed deadline") : t("Apply by")} · {date(job.deadline)}</p> :
        <>
            <p className="font-semibold text-indigo-900">{applied ? t("You’ve already applied for this drive.") : closed ? t("Applications closed.") :
                blocked?.includes("listed above") ? t("Complete your profile before applying.") :
                blocked ? t(blocked) : t("You meet the current dashboard checks. Review the rules before submitting.")}</p>
            <div className="rounded-lg bg-slate-50 p-3 text-xs leading-5">
                <p>{t("Minimum CGPA")} {job.min_cgpa ?? t("unlisted")} {t("· Yours")} {student.cgpa ?? t("missing")}</p>
                <p>{t("Active backlogs allowed")} {job.max_backlogs_allowed ?? t("unlisted")} {t("· Yours")} {student.active_backlogs ?? t("missing")}</p>
                <p>{t("Eligible branches ·")} {job.allowed_departments?.join(", ") || t("Check with the placement office")}</p>
                <p>{t("Your branch ·")} {student.branch || student.department || t("missing")}</p>
            </div>
            {!applied && !closed && !!gaps?.length && <p>{t("Missing profile items ·")} {gaps.map(t).join(", ")}</p>}
            {!applied && !closed && (student.has_pending_offer || student.is_placed ? all : !!gaps?.length && edit)}
        </>}
        <div className="flex flex-wrap gap-2">{view}{applied && <Jump action={()=>open("applications",job)}>{t("View application")}</Jump>}</div>
    </>;
}
