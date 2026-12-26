"use client";

import dynamic from "next/dynamic";
import { PanelLoading } from "@/components/panel-loading";
import { BarChart3, BriefcaseBusiness, CalendarClock, CalendarDays, CheckCircle2, CirclePause, FileBadge, House, MapPin, Plus, SlidersHorizontal, XCircle } from "lucide-react";
import { usePortalRoute, visit, returnTo } from "@/components/portal-navigation";
import { PortalFrame, Welcome, Metrics, Empty, type Destination } from "@/components/portal-frame";
import { useFeedback } from "@/components/portal-feedback";
import { DashboardLoading, Skeleton } from "@/components/panel-loading";
import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { actionLabels, actionsFor, branches as BRANCHES, driveState, managementFields, type DriveAction, type ManagedDrive as Job } from "@/lib/drive-management";
import type { Application } from "@/lib/applicant-search";
import { formatStageTime, fromCampusInput, type Interview } from "@/lib/application-history";
import { getDashboardPath } from "@/lib/portal-access";
import { matchingEmbedding } from "@/lib/matching-embedding";
import { parseSkills } from "@/lib/skill-matching";
import { hasRecruiterApproval } from "@/lib/recruiter-approval";
import { useDriveUpdates } from "@/lib/use-drive-updates";
import { useDriveClock } from "@/lib/use-drive-clock";
import { useRouter } from "next/navigation";

const JobDescriptionGenerator = dynamic(() => import("@/components/job-description-generator").then(m => m.JobDescriptionGenerator), { loading: PanelLoading });
const ManageDrive = dynamic(() => import("@/components/manage-drive").then(m => m.ManageDrive), { loading: PanelLoading });
const HRApplicants = dynamic(() => import("@/components/hr-applicants").then(m => m.HRApplicants), { loading: PanelLoading });
const DriveMonitor = dynamic(() => import("@/components/drive-monitor").then(m => m.DriveMonitor), { loading: PanelLoading });
const IssueOffer = dynamic(() => import("@/components/issue-offer").then(m => m.IssueOffer), { loading: PanelLoading });
const FinalSelectionImport = dynamic(() => import("@/components/final-selection-import").then(m => m.FinalSelectionImport), { loading: PanelLoading });
const HROfferHistory = dynamic(() => import("@/components/offer-history").then(m => m.HROfferHistory), { loading: PanelLoading });
const InterviewCalendar = dynamic(() => import("@/components/interview-calendar").then(m => m.InterviewCalendar), { loading: PanelLoading });
const RecruitmentAnalytics = dynamic(() => import("@/components/recruitment-analytics").then(m => m.RecruitmentAnalytics), { loading: PanelLoading });

interface RecruiterProfile {
    id: string;
    full_name: string;
    company_name: string;
    company_website: string | null;
    designation: string;
    is_verified_by_tpo: boolean;
    approval_reviewed_at: string | null;
}

export default function HRDashboard() {
    const notify = useFeedback();
    const router = useRouter();
    const [fetching, setFetching] = useState(true);
    const [profile, setProfile] = useState<RecruiterProfile | null>(null);
    const [jobsError, setJobsError] = useState(false);
    const [jobs, setJobs] = useState<Job[]>([]);
    const [now] = useDriveClock(jobs);

    const [managing, setManaging] = useState<{ job: Job; action: DriveAction } | null>(null);
    const [receipt, setReceipt] = useState("");
    const route = usePortalRoute(!fetching && !!profile);
    const [view, driveId] = route.split("/");
    const approved = !!profile && hasRecruiterApproval(profile);
    const drive = approved && driveId ? jobs.find(job => job.id === driveId) : undefined;
    const selectedJob = view === "applicants" ? drive : undefined;
    const attendanceDrive = view === "attendance" ? drive?.id : undefined;
    const analyticsDrive = approved && view === "analytics" ? drive?.id ?? "" : null;
    const calendar = approved && view === "calendar";
    const historyOpen = approved && view === "history";
    const showNewJobForm = approved && view === "new";
    const [loadedDrive, setLoadedDrive] = useState<string | null>(null);
    const [applicants, setApplicants] = useState<Application[]>([]);
    const [loadingApplicants, setLoadingApplicants] = useState(false);
    const [applicantsError, setApplicantsError] = useState(false);
    const applicantRequest = useRef(0);
    const openDrive = useRef<string | null>(null);
    const recruiterId = useRef<string | null>(null);

    const [offerModalApp, setOfferModalApp] = useState<Application | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [issuedCount, setIssuedCount] = useState(0);

    const [fullName, setFullName] = useState("");
    const [companyName, setCompanyName] = useState("");
    const [companyWebsite, setCompanyWebsite] = useState("");
    const [designation, setDesignation] = useState("");
    const [jobTitle, setJobTitle] = useState("");
    const [jobDesc, setJobDesc] = useState("");
    const [requiredSkills, setRequiredSkills] = useState("");
    const [location, setLocation] = useState("");
    const [ctc, setCtc] = useState("");
    const [tier, setTier] = useState("Dream");
    const [minCgpa, setMinCgpa] = useState("7.0");
    const [maxBacklogs, setMaxBacklogs] = useState("0");
    const [deadline, setDeadline] = useState("");
    const [allowedDepartments, setAllowedDepartments] = useState<string[]>(BRANCHES);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchHRData = useCallback(async () => {
        const { data: authData } = await supabase.auth.getUser();

        if (!authData.user) {
            router.replace("/login");
            return;
        }

        const destination = await getDashboardPath(authData.user.id).catch(() => "/login");
        if (destination !== "/hr") {
            router.replace(destination);
            return;
        }

        const { data: hrData } = await supabase.from("recruiters").select("*").eq("id", authData.user.id).single();

        if (hrData) {
            setProfile(hrData);
            setFullName(hrData.full_name);
            setCompanyName(hrData.company_name);
            setCompanyWebsite(hrData.company_website || "");
            setDesignation(hrData.designation);

            const { data: jobsData, error: jobError } = await supabase
                .from("jobs")
                .select(managementFields)
                .eq("recruiter_id", authData.user.id)
                .order("created_at", { ascending: false });

            setJobsError(!!jobError);
            if (jobsData) setJobs(jobsData);
        }
        setFetching(false);
    }, [router]);

    useEffect(() => {
        // Listen for auth state changes to handle session restoration on refresh
        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            (event, session) => {
                // Returning from a résumé tab must not discard the filters or confirmation.
                if (session && (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") && recruiterId.current === session.user.id) return;
                if (recruiterId.current !== (session?.user.id ?? null)) {
                    recruiterId.current = session?.user.id ?? null;
                    applicantRequest.current++;
                    openDrive.current = null;
                    setManaging(null);
                    setJobTitle("");
                    setJobDesc("");
                    setRequiredSkills("");
                    setReceipt("");
                    setApplicants([]);
                    setLoadedDrive(null);
                    setImportOpen(false);
                    setFetching(true);
                    setOfferModalApp(null);
                    setProfile(null);
                    setJobs([]);
                    setJobsError(false);
                }
                if (!session) {
                    router.replace("/login");
                    return;
                }
                fetchHRData();
            }
        );

        return () => {
            subscription.unsubscribe();
        };
    }, [router, fetchHRData]);

    const handleLogout = async () => {
        await supabase.auth.signOut();
        router.replace("/login");
    };

    const handleSaveProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        const { data: authData } = await supabase.auth.getUser();
        if (!authData.user) return;

        const { error: upsertError } = await supabase.from("recruiters").upsert({
            id: authData.user.id,
            full_name: fullName,
            company_name: companyName,
            company_website: companyWebsite || null,
            designation: designation,
        });

        if (upsertError) setError(upsertError.message);
        else await fetchHRData();
        setLoading(false);
    };

    const handlePostJob = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        const { data: authData } = await supabase.auth.getUser();
        if (!authData.user || authData.user.id !== profile?.id || !hasRecruiterApproval(profile)) {
            setError("TPO approval is required to publish a drive.");
            setLoading(false);
            return;
        }

        if (allowedDepartments.length === 0) {
            setError("Please select at least one allowed branch for this drive.");
            setLoading(false);
            return;
        }

        try {
            const skills = parseSkills(requiredSkills);
            if (!jobTitle.trim() || !location.trim()) {
                setLoading(false);
                return setError("Enter a job title and location.");
            }
            if (!skills.length || !jobDesc.trim()) {
                setError("Enter a job description and at least one required skill.");
                setLoading(false);
                return;
            }
            const closes = fromCampusInput(deadline);
            if (!closes || Date.parse(closes) <= Date.now()) {
                setLoading(false);
                return setError("Choose a future application deadline in IST.");
            }
            const description = jobDesc.trim();
            const embedding = await matchingEmbedding(description);

            const { error: insertError } = await supabase.from("jobs").insert({
                recruiter_id: authData.user.id,
                title: jobTitle.trim(),
                description,
                required_skills: skills,
                location: location.trim(),
                ctc_lpa: parseFloat(ctc),
                tier: tier,
                min_cgpa: parseFloat(minCgpa),
                max_backlogs_allowed: parseInt(maxBacklogs),
                allowed_departments: allowedDepartments,
                deadline: closes,
                is_active: true,
                requirement_embedding: embedding
            });

            if (insertError) {
                setError(insertError.message);
                if (insertError.code === "PHR01") {
                    await fetchHRData();
                }
            }
            else {
                setRequiredSkills("");
                setJobDesc("");
                setJobTitle("");
                setLocation("");
                setCtc("");
                setDeadline("");
                setReceipt(embedding ? "Campus drive published." : "Campus drive published. AI matching is currently unavailable.");
                if (window.location.hash === "#new") returnTo("");
                await fetchHRData();
            }
        } catch (err) {
            setError("Failed to post job: " + (err instanceof Error ? err.message : "Please try again."));
        }

        setLoading(false);
    };

    const fetchApplicants = useCallback(async (job: Job, preserveFilters = false) => {
        // A late response from a bulk action or disconnected channel must never
        // replace the board just opened for a different drive.
        if (preserveFilters && openDrive.current !== job.id) return;
        const request = ++applicantRequest.current;
        if (!preserveFilters) {
            setIssuedCount(0);
            openDrive.current = job.id;
            setLoadedDrive(job.id);
            setApplicants([]);
            setLoadingApplicants(true);
            setApplicantsError(false);
        }
        const rows: Application[] = [];
        let expected: number | undefined;
        try {
            const { data: latest, error: jobError } = await supabase.from("jobs")
                .select(managementFields).eq("id", job.id).single();
            if (request !== applicantRequest.current) return;
            if (jobError || !latest) throw new Error("Drive unavailable");
            if (latest.revision !== job.revision) {
                setJobs(current => current.map(row => row.id === job.id ? latest : row));
            }
            // Load all pages before enabling "select all". The final ID tie-break
            // keeps equal scores and unscored applicants in a stable order.
            const pageSize = 500;
            for (;;) {
                const { data, error, count } = await supabase.from("applications")
                    .select(`id, status, match_score, rules_version, rules_accepted_at, updated_at, interview_at,
                        interview_end_at, interview_round, interview_location, interview_note, interviewer_name, interview_url,
                        student:students ( id, full_name, usn, branch, department, cgpa, active_backlogs, resume_url,
                        extracted_skills_text, is_placed, has_pending_offer, is_blacklisted, academic_verified_at )`, { count: "exact" })
                    .eq("job_id", job.id)
                    .order("match_score", { ascending: false, nullsFirst: false })
                    .order("applied_at").order("id")
                    .range(rows.length, rows.length + pageSize - 1);
                if (request !== applicantRequest.current) return;
                if (error || !data || count === null) throw new Error("Applicant list unavailable");
                expected ??= count;
                if (expected !== count) throw new Error("Applicant count changed");
                rows.push(...data as unknown as Application[]);
                if (rows.length === count) break;
                if (rows.length > count || !data.length) throw new Error("Applicant list changed");
            }
            if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Applicant order changed");
            setApplicants(rows);
            setApplicantsError(false);
        } catch {
            if (request === applicantRequest.current) setApplicantsError(true);
        } finally {
            if (request === applicantRequest.current) setLoadingApplicants(false);
        }
    }, []);

    useEffect(() => {
        let active = true;
        const invalidate = () => {
            applicantRequest.current++;
            openDrive.current = null;
        };
        queueMicrotask(() => {
            if (!active) return;
            setImportOpen(false);
            setOfferModalApp(null);
            setManaging(null);
            if (selectedJob) void fetchApplicants(selectedJob);
            else setLoadedDrive(null);
        });
        return () => {
            active = false;
            invalidate();
        };
    }, [selectedJob, fetchApplicants]);

    const live = useDriveUpdates(selectedJob && profile && hasRecruiterApproval(profile) ? selectedJob.id : null,
        async () => { if (selectedJob) await fetchApplicants(selectedJob, true); });

    const updateApplication = async (app: Application, change: { status: string } | Interview): Promise<"conflict" | void> => {
        if (!selectedJob || openDrive.current !== selectedJob.id || applicantsError) return;
        const { data, error } = await supabase.from("applications").update(change)
            .eq("job_id", selectedJob.id).eq("id", app.id).eq("updated_at", app.updated_at)
            .select("id, status, updated_at, interview_at, interview_end_at, interview_round, interview_location, interview_note, interviewer_name, interview_url").single();
        if (openDrive.current !== selectedJob.id) return;
        if (error) {
            if (error.code === "23P01" && "interview_at" in change) return "conflict";
            if (error.code === "PGRST116") {
                notify("This application changed or is no longer available. Review the refreshed list.");
                void fetchApplicants(selectedJob, true);
            } else {
                notify("Could not update application. " + error.message);
            }
            return;
        }
        setApplicants(prev => prev.map(item => item.id === app.id && item.updated_at === app.updated_at ? { ...item, ...data } : item));
    };

    const handleStatusChange = async (app: Application, newStatus: string) => {
        if (newStatus === "offered") {
            if (app && app.student) {
                setOfferModalApp(app);
            }
            return;
        }

        await updateApplication(app, { status: newStatus });
    };

    if (fetching) return <DashboardLoading/>;
    if (profile) {
        type View = "home"|"calendar"|"history"|"analytics"|"new";
        const links: Destination<View>[] = [
            {key:"home",name:"Campus Drives",short:"Drives",icon:House,group:"Recruitment"},
        ];
        if (approved) links.push(
            {key:"calendar",name:"Interview calendar",short:"Interviews",icon:CalendarDays},
            {key:"history",name:"Offer history",short:"Offers",icon:FileBadge},
            {key:"analytics",name:"Recruitment analytics",short:"Analytics",icon:BarChart3},
            {key:"new",name:"Post a drive",icon:Plus,group:"Create"},
        );
        const active:View = historyOpen?"history":calendar?"calendar":analyticsDrive!==null?"analytics":showNewJobForm?"new":"home";
        function navigate(view:View) {
            if ((!approved && view!=="home") || loading) return;
            visit(view === "home" ? "" : view);
            setError(null);
            setReceipt("");
            window.scrollTo(0,0);
        }
        const openCount=jobs.filter(j=>driveState(j,now)==="Open").length;
        const closedCount=jobs.filter(j=>driveState(j,now)==="Closed").length;
        const soon=jobs.filter(j=>driveState(j,now)==="Open"&&Date.parse(j.deadline)<=now+7*86400000).length;
        return <PortalFrame role="Recruiter Portal" name={profile.full_name} detail={profile.company_name}
            items={links} active={active} select={navigate} logout={handleLogout}
            title={selectedJob?"Applicants":attendanceDrive?"Attendance":undefined}
            actions={approved?<span className="rv-green rv-verified"><CheckCircle2 size={15}/> Verified by TPO</span>:undefined}>
            <div className="rv-page" key={route}>
                    {historyOpen && hasRecruiterApproval(profile) ? (
                        <HROfferHistory key={profile.id} recruiterId={profile.id} onBack={() => returnTo("")} />
                    ) : calendar && hasRecruiterApproval(profile) ? (
                        <InterviewCalendar recruiterId={profile.id} onBack={() => returnTo("")} />
                    ) : attendanceDrive && hasRecruiterApproval(profile) ? (
                        <DriveMonitor key={attendanceDrive} jobId={attendanceDrive} onBack={() => returnTo("")} />
                    ) : analyticsDrive !== null && hasRecruiterApproval(profile) ? (
                        <RecruitmentAnalytics initialDrive={analyticsDrive} jobs={jobs} onBack={() => returnTo("")} />
                    ) : selectedJob ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                            <div className="p-6 border-b border-gray-100 flex flex-wrap gap-3 justify-between items-center bg-gray-50">
                                <div>
                                    <button onClick={() => returnTo("")} className="text-indigo-600 hover:text-indigo-800 text-sm font-bold mb-2 flex items-center gap-1">← Back to Drives</button>
                                    <h2 className="text-xl font-bold text-gray-900">Applicants for {selectedJob.title}</h2>
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                    <span role="status" className={"text-xs font-semibold " + (live && !applicantsError ? "text-emerald-800" : "text-slate-600")}>
                                        {applicantsError ? "Refresh failed" : live ? "● Live updates" : "Checking every 30 seconds"}
                                    </span>
                                    {!selectedJob.cancelled_at && loadedDrive === selectedJob.id && hasRecruiterApproval(profile) && (
                                        <button type="button" disabled={loadingApplicants || applicantsError}
                                            onClick={() => { setIssuedCount(0); setImportOpen(true); }}
                                            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                                            Import final list
                                        </button>
                                    )}
                                    <button type="button" disabled={loadingApplicants} onClick={() => void fetchApplicants(selectedJob, true)}
                                        className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                                        Refresh applicants
                                    </button>
                                </div>
                            </div>

                            {issuedCount > 0 && <p role="status" className="bg-emerald-50 p-4 text-sm font-semibold text-emerald-900">
                                {issuedCount} {issuedCount === 1 ? "offer" : "offers"} issued. See Offer history for responses.
                            </p>}
                            {loadingApplicants || loadedDrive !== selectedJob.id ? (
                                <Skeleton message="Loading applicants"/>
                            ) : applicantsError && !applicants.length ? (
                                <div role="alert" className="p-12 text-center text-red-700">Could not load applicants. Please try again.</div>
                            ) : applicants.length === 0 ? (
                                <div className="p-12 text-center text-gray-500">No students have applied to this drive yet.</div>
                            ) : (
                                <>
                                    {selectedJob.cancelled_at && <p className="bg-rose-50 p-3 text-rose-900">Drive cancelled · {selectedJob.cancellation_reason}</p>}
                                    {applicantsError && <p role="alert" className="bg-amber-50 p-3 text-amber-900">Showing the last saved list. Refresh applicants to resume editing.</p>}
                                    <HRApplicants key={selectedJob.id} job={selectedJob} applicants={applicants}
                                        approved={!selectedJob.cancelled_at && !applicantsError && hasRecruiterApproval(profile)} reload={() => fetchApplicants(selectedJob, true)}
                                        changeStage={handleStatusChange}
                                        schedule={(app, details) => updateApplication(app, { ...details, status: "interviewing" })} />
                                </>
                            )}
                        </div>

                    ) : !showNewJobForm ? (

                        <div className="rv-page">
                            <Welcome label={profile.company_name} title="Recruitment hub"
                                copy={approved ? "Manage your drives, review applications and plan interviews." :
                                    profile.approval_reviewed_at?"Recruiter approval revoked. Contact the placement office.":"Your company is awaiting approval from the placement office."}
                                action={approved?"Post a new drive":undefined} onAction={()=>navigate("new")}/>
                            {!jobsError && <Metrics items={[
                                {label:"Total drives",value:jobs.length,icon:BriefcaseBusiness},
                                {label:"Open for applications",value:openCount,icon:CheckCircle2},
                                {label:"Closing in 7 days",value:soon,icon:CalendarClock},
                                {label:"Closed drives",value:closedCount,icon:CirclePause},
                            ]}/>}
                            <div className="rv-page-title"><h2>Your campus drives</h2>
                                {approved && <button className="rv-link" onClick={()=>navigate("analytics")}>View analytics <BarChart3 size={17}/></button>}
                            </div>
                            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                            {receipt && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{receipt}</p>}
                            {jobsError ? (
                                <Empty title="Couldn’t load your drives">
                                    <button type="button" onClick={() => void fetchHRData()}>Try again</button>
                                </Empty>
                            ) : jobs.length === 0 ? (
                                <Empty icon={approved?BriefcaseBusiness:XCircle} title={approved?"Your first drive starts here":"No campus drives yet"}>
                                    {approved?<>Create a job description, set eligibility and preview the drive before publishing.
                                        <button onClick={()=>navigate("new")}>Create a drive →</button></>:"The placement office must approve your company before you can post a drive."}
                                </Empty>
                            ) : (
                                <div className="rv-job-grid">
                                    {jobs.map((job) => {
                                        const state = driveState(job, now);
                                        const open = state === "Open";
                                        return (
                                        <article key={job.id} className="rv-job">
                                            <div>
                                                <div className="flex items-start justify-between gap-3">
                                                    <h3>{job.title}</h3>
                                                    <span className={open?"rv-green":"rv-pill"}>{state}</span>
                                                </div>
                                                <p><MapPin size={15}/>{job.location||"Location pending"} · ₹{job.ctc_lpa} LPA · {job.tier}</p>
                                                <p><CalendarDays size={15}/>{open?"Apply by":"Deadline"} · {formatStageTime(job.deadline)}</p>
                                                {job.cancelled_at && <p className="mt-3 break-words rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{job.cancellation_reason}</p>}
                                            </div>
                                            {hasRecruiterApproval(profile) && !job.cancelled_at && (
                                                <details><summary><SlidersHorizontal size={15}/> Manage drive</summary>
                                                <div className="mt-5 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4">
                                                    {actionsFor(state).map(action => (
                                                        <button key={action} type="button" onClick={() => {
                                                            setReceipt("");
                                                            setError(null);
                                                            setManaging({ job, action });
                                                        }} className={"rounded-lg border px-2 py-2 text-sm font-semibold " +
                                                            (action === "cancel" ? "border-rose-200 text-rose-700 hover:bg-rose-50" :
                                                                "border-slate-200 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700")}>
                                                            {actionLabels[action]}
                                                        </button>
                                                    ))}
                                                </div>
                                                </details>
                                            )}
                                            <div className="rv-job-actions">
                                                <button className="rv-primary" disabled={!approved} onClick={() => visit("applicants/" + job.id)}>View Applicants →</button>
                                            {hasRecruiterApproval(profile) && (
                                                <button type="button" onClick={() => visit("attendance/" + job.id)}
                                                    className="py-1 text-sm font-semibold text-teal-800 hover:underline">
                                                    Live attendance
                                                </button>
                                            )}
                                            {hasRecruiterApproval(profile) && (
                                                <button type="button" onClick={() => visit("analytics/" + job.id)}
                                                    className="py-1 text-sm font-semibold text-indigo-700 hover:underline">
                                                    Drive analytics
                                                </button>
                                            )}
                                            </div>
                                        </article>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                    ) : (

                        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100">
                            <div className="flex justify-between items-center mb-6">
                                <h2 className="text-2xl font-bold text-gray-900">Post a Campus Drive</h2>
                                <button onClick={() => returnTo("")} className="text-sm text-gray-500 hover:text-gray-900 font-medium">Cancel</button>
                            </div>

                            <form onSubmit={handlePostJob} className="space-y-6">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Role / Job Title</label>
                                        <input type="text" aria-label="Role / Job Title" required maxLength={180} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" placeholder="e.g. Software Development Engineer" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Location</label>
                                        <input type="text" aria-label="Location" required value={location} onChange={(e) => setLocation(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" placeholder="e.g. Bangalore, Remote" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">CTC (in LPA)</label>
                                        <input type="number" aria-label="CTC (in LPA)" step="0.01" min="0.01" max="999.99" required value={ctc} onChange={(e) => setCtc(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" placeholder="e.g. 12.5" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Job Tier</label>
                                        <select value={tier} onChange={(e) => setTier(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900">
                                            <option value="Mass">Mass</option>
                                            <option value="Core">Core</option>
                                            <option value="Dream">Dream</option>
                                            <option value="Super Dream">Super Dream</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Minimum CGPA Cutoff</label>
                                        <input type="number" min="0" max="10" step="0.01" required value={minCgpa} onChange={(e) => setMinCgpa(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Max Backlogs Allowed</label>
                                        <input type="number" min="0" required value={maxBacklogs} onChange={(e) => setMaxBacklogs(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" />
                                    </div>

                                    <div className="col-span-1 md:col-span-2">
                                        <label className="block text-sm font-medium text-gray-700 mb-2">Allowed Branches</label>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            {BRANCHES.map(dept => (
                                                <label key={dept} className="flex items-center gap-2 text-sm text-gray-900 bg-gray-50 px-3 py-2 rounded-md border border-gray-200 cursor-pointer hover:bg-gray-100 transition">
                                                    <input
                                                        type="checkbox"
                                                        checked={allowedDepartments.includes(dept)}
                                                        onChange={(e) => {
                                                            if (e.target.checked) setAllowedDepartments(prev => [...prev, dept]);
                                                            else setAllowedDepartments(prev => prev.filter(d => d !== dept));
                                                        }}
                                                        className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                                                    />
                                                    {dept}
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                </div>

                                <JobDescriptionGenerator title={jobTitle} description={jobDesc} skills={requiredSkills}
                                    disabled={loading} onApply={(text, skills) => {
                                        setJobDesc(text);
                                        setRequiredSkills(skills);
                                        setError(null);
                                    }} />
                                <div>
                                    <label htmlFor="job-description" className="block text-sm font-bold text-gray-900 mb-1">Job description and responsibilities</label>
                                    <p className="text-xs text-indigo-700 mb-3">Gemini compares the description with each applicant’s listed skills to rank applicants.</p>
                                    <textarea id="job-description" required maxLength={20000} rows={8} value={jobDesc} onChange={(e) => setJobDesc(e.target.value)} className="block w-full rounded-md border border-indigo-300 px-3 py-2 text-gray-900 shadow-sm" placeholder="e.g. We are looking for a developer with expertise in React, Next.js, Node.js, and PostgreSQL..."></textarea>
                                </div>

                                <div>
                                    <label htmlFor="required-skills" className="block text-sm font-medium text-gray-700">Required skills</label>
                                    <input id="required-skills" required type="text" value={requiredSkills} onChange={e => setRequiredSkills(e.target.value)}
                                        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 shadow-sm"
                                        placeholder="React, Next.js, Node.js, PostgreSQL" aria-describedby="required-skills-help" />
                                    <p id="required-skills-help" className="mt-1 text-xs text-gray-600">Separate skills with commas to see which ones each applicant listed.</p>
                                </div>

                                <div>
                                    <label className="block text-sm font-medium text-gray-700">Application deadline (IST)</label>
                                    <input type="datetime-local" aria-label="Application deadline (IST)" required value={deadline} onChange={(e) => setDeadline(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" />
                                </div>

                                {error && <div className="text-sm text-red-600 font-medium p-3 bg-red-50 rounded-md">{error}</div>}

                                <button type="submit" disabled={loading} className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-4 rounded-md transition disabled:bg-indigo-400">
                                    {loading ? "Generating AI Embeddings & Posting Drive..." : "Publish Campus Drive"}
                                </button>
                            </form>
                        </div>
                    )}
                </div>

                {managing && <ManageDrive {...managing} onClose={() => setManaging(null)}
                    onSaved={message => {
                        setManaging(null);
                        setReceipt(message);
                        void fetchHRData();
                    }} />}
                {importOpen && selectedJob && loadedDrive === selectedJob.id && (
                    <FinalSelectionImport key={selectedJob.id} job={selectedJob} recruiter={profile}
                        onClose={() => setImportOpen(false)}
                        onIssued={count => {
                            setImportOpen(false);
                            setIssuedCount(count);
                            void fetchApplicants(selectedJob, true);
                        }} />
                )}
                {offerModalApp && selectedJob && loadedDrive === selectedJob.id && (
                    <IssueOffer applicant={offerModalApp} recruiter={profile} job={selectedJob}
                        stale={!!selectedJob.cancelled_at || applicantsError || !applicants.some(row => row.id === offerModalApp.id && row.updated_at === offerModalApp.updated_at)}
                        onClose={() => setOfferModalApp(null)}
                        onIssued={() => {
                            setOfferModalApp(null);
                            void fetchApplicants(selectedJob, true);
                            notify("Offer issued. Acceptance closes further applications. Decline or expiry releases the hold.", "success");
                        }} />
                )}
        </PortalFrame>;
    }

    // --- VIEW 3: HR ONBOARDING FORM ---
    return (
        <div className="rv-setup min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
            <div className="sm:mx-auto sm:w-full sm:max-w-md">
                <h2 className="text-center text-3xl font-extrabold text-gray-900">Recruiter Setup</h2>
                <p className="mt-2 text-center text-sm text-gray-600">Register your company profile to start hiring.</p>
            </div>

            <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
                <div className="bg-white py-8 px-4 shadow sm:rounded-lg sm:px-10">
                    <form onSubmit={handleSaveProfile} className="space-y-6">
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Full Name</label>
                            <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 text-gray-900 focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Company Name</label>
                            <input type="text" required value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 text-gray-900 focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Your Designation</label>
                            <input type="text" required value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="e.g. Senior Talent Acquisition" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 text-gray-900 focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Company Website <span className="text-gray-400 font-normal">(Optional)</span></label>
                            <input type="url" value={companyWebsite} onChange={(e) => setCompanyWebsite(e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 text-gray-900 focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                        </div>

                        {error && <div className="text-sm text-red-600 font-medium">{error}</div>}

                        <button type="submit" disabled={loading} className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:bg-indigo-400">
                            {loading ? "Saving..." : "Create Recruiter Profile"}
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}
