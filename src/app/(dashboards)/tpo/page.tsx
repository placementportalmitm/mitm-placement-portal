"use client";

import dynamic from "next/dynamic";
import { PanelLoading } from "@/components/panel-loading";
import { Activity, BarChart3, BookOpen, BriefcaseBusiness, Building2, ChevronRight, ClipboardCheck, FileSpreadsheet, GraduationCap, HeartHandshake, House, ShieldCheck, Megaphone, MessagesSquare, Trophy, Users } from "lucide-react";
import { DashboardLoading } from "@/components/panel-loading";
import { usePortalRoute, visit, returnTo } from "@/components/portal-navigation";
import { Empty, Metrics, PortalFrame, Welcome, type Destination } from "@/components/portal-frame";
import { useFeedback } from "@/components/portal-feedback";
import { BreakdownChart } from "@/components/breakdown-chart";
import { driveState } from "@/lib/drive-management";
import { useDriveClock } from "@/lib/use-drive-clock";
import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { DocumentDownload } from "@/components/student-document";
import type { AcademicRecord } from "@/components/marks-review";
import { batchLabel } from "@/lib/placement-report";
import { academicFields } from "@/lib/student-documents";
import { hasRecruiterApproval } from "@/lib/recruiter-approval";
import { readTpoDrives } from "@/lib/read-tpo-drives";
import type { TpoDrive } from "@/lib/tpo-drives";
import { getDashboardPath } from "@/lib/portal-access";
import { useRouter } from "next/navigation";

const PlacementDiscipline = dynamic(() => import("@/components/placement-discipline").then(m => m.PlacementDiscipline), { loading: PanelLoading });
const MarksReview = dynamic(() => import("@/components/marks-review").then(m => m.MarksReview), { loading: PanelLoading });
const TpoFeedback = dynamic(() => import("@/components/tpo-feedback").then(m => m.TpoFeedback), { loading: PanelLoading });
const AiOperations = dynamic(() => import("@/components/tpo-ai-operations").then(m => m.AiOperations), { loading: PanelLoading });
const AlumniNetwork = dynamic(() => import("@/components/alumni-network"), { loading: PanelLoading });
const TpoAnalytics = dynamic(() => import("@/components/tpo-analytics").then(m => m.TpoAnalytics), { loading: PanelLoading });
const TpoSupport = dynamic(() => import("@/components/tpo-support").then(m => m.TpoSupport), { loading: PanelLoading });
const TpoReports = dynamic(() => import("@/components/tpo-reports").then(m => m.TpoReports), { loading: PanelLoading });
const GraduationBatches = dynamic(() => import("@/components/graduation-batches").then(m => m.GraduationBatches), { loading: PanelLoading });
const TpoAnnouncements = dynamic(() => import("@/components/tpo-announcements").then(m => m.TpoAnnouncements), { loading: PanelLoading });
const TpoAccounts = dynamic(() => import("@/components/tpo-accounts").then(m => m.TpoAccounts), { loading: PanelLoading });
const TpoRulebook = dynamic(() => import("@/components/tpo-rulebook").then(m => m.TpoRulebook), { loading: PanelLoading });
const TpoEligibility = dynamic(() => import("@/components/tpo-eligibility").then(m => m.TpoEligibility), { loading: PanelLoading });
const TpoDrives = dynamic(() => import("@/components/tpo-drives").then(m => m.TpoDrives), { loading: PanelLoading });

interface Recruiter {
    id: string;
    full_name: string;
    company_name: string;
    company_website: string | null;
    designation: string;
    is_verified_by_tpo: boolean;
    approval_reviewed_at: string | null;
}

interface Student extends AcademicRecord {
    graduation_year: number | null;
    expected_graduation_year: number | null;
    is_placed: boolean;
    has_pending_offer: boolean;
    placement_offers: { accepted_by_student: boolean | null }[];
    current_offer_tier: string | null;
    is_blacklisted: boolean;
}

const studentColumns = "id,full_name,usn,graduation_year,expected_graduation_year,branch,department,cgpa,active_backlogs,academic_verified_at,marks_review_id,tenth_percentage,twelfth_percentage,tenth_marks_url,twelfth_marks_url,degree_marks_url,is_placed,has_pending_offer,current_offer_tier,is_blacklisted,placement_offers(accepted_by_student)";

async function readStudentDirectory(): Promise<Student[]> {
    const students: Student[] = [];
    const pageSize = 500;
    for (let start = 0; ; start += pageSize) {
        const { data, error } = await supabase.from("students").select(studentColumns)
            .order("usn").order("id").range(start, start + pageSize - 1);
        if (error) throw error;
        students.push(...data);
        if (data.length < pageSize) return students;
    }
}

const sections = ["home", "recruiters", "students", "jobs", "feedback", "analytics", "ai-operations", "announcements", "reports", "rulebook", "support", "accounts", "alumni"] as const;
type Tab = typeof sections[number];

export default function TPODashboard() {
    const notify = useFeedback();
    const router = useRouter();
    const [fetching, setFetching] = useState(true);
    const route = usePortalRoute(!fetching);
    const [key, driveId] = route.split("/");
    const activeTab = key === "roster" || key === "monitor" ? "jobs" : sections.find(name => name === key) ?? "home";

    const [recruiters, setRecruiters] = useState<Recruiter[]>([]);
    const [savingRecruiter, setSavingRecruiter] = useState(false);
    const [students, setStudents] = useState<Student[] | null>(null);
    const [discipline, setDiscipline] = useState<Student | null>(null);
    const [studentSearch, setStudentSearch] = useState("");
    const [suspendedOnly, setSuspendedOnly] = useState(false);
    const [reviewing, setReviewing] = useState<Student | null>(null);
    const [reviewNotice, setReviewNotice] = useState("");
    const [jobs, setJobs] = useState<TpoDrive[]>([]);
    const [jobsError, setJobsError] = useState(false);


    useEffect(() => {
        let latestRequest = 0;
        let currentUser: string | undefined;
        const load = async (userId: string, request: number) => {
            try {
                const path = await getDashboardPath(userId);
                if (request !== latestRequest) return;
                if (path !== "/tpo") {
                    router.replace(path);
                    return;
                }
                const [recruiterRes, studentRes, jobRes] = await Promise.all([
                    supabase.from("recruiters").select("*").order("created_at", { ascending: false }),
                    readStudentDirectory().catch(() => null),
                    readTpoDrives().catch(() => null),
                ]);
                if (request !== latestRequest) return;
                setRecruiters(recruiterRes.data ?? []);
                setStudents(studentRes);
                setReviewNotice(studentRes ? "" : "Could not load the student directory. Reload the page to try again.");
                setJobs(jobRes ?? []);
                setJobsError(!jobRes);
                setFetching(false);
            } catch {
                if (request === latestRequest) router.replace("/login");
            }
        };
        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            (_event, session) => {
                const request = ++latestRequest;
                if (!session || currentUser !== session.user.id) {
                    currentUser = session?.user.id;
                    setFetching(true);
                    setReviewing(null);
                    setDiscipline(null);
                }
                if (!session) {
                    router.replace("/login");
                    return;
                }
                void load(session.user.id, request);
            }
        );

        return () => {
            latestRequest++;
            subscription.unsubscribe();
        };
    }, [router]);

    const handleLogout = async () => {
        await supabase.auth.signOut();
        router.replace("/login");
    };

    const reviewRecruiter = async (id: string, approved: boolean) => {
        setSavingRecruiter(true);
        try {
            const { data, error } = await supabase.rpc("review_recruiter", { p_recruiter_id: id, p_approved: approved });
            if (error) return notify(error.message);
            notify(approved ? "Recruiter approved." : "Recruiter approval revoked.", "success");
            setRecruiters(prev => prev.map(r => r.id === id ? { ...r, is_verified_by_tpo: approved, approval_reviewed_at: data } : r));
        } finally {
            setSavingRecruiter(false);
        }
    };

    const finishReview = async (message: string) => {
        setReviewing(null);
        setReviewNotice(message);
        try {
            setStudents(await readStudentDirectory());
        } catch {
            setReviewNotice(message + " Reload to refresh the directory.");
        }
    };

    const updateSuspension = useCallback((id: string, active: boolean) => {
        setStudents(rows => rows?.map(s => s.id === id ? { ...s, is_blacklisted: active } : s) ?? null);
    }, []);

    // Reconcile expiries and other officers' actions without fetching private histories.
    useEffect(() => {
        if (activeTab !== "students" || discipline) return;
        let current = true;
        async function refresh() {
            if (document.hidden) return;
            try {
                const restricted = new Set<string>();
                for (let start = 0; ; start += 500) {
                    const { data, error } = await supabase.from("students").select("id")
                        .eq("is_blacklisted", true).order("id").range(start, start + 499);
                    if (!current) return;
                    if (error) throw error;
                    data.forEach(row => restricted.add(row.id));
                    if (data.length < 500) break;
                }
                setStudents(rows => rows?.map(s => ({ ...s, is_blacklisted: restricted.has(s.id) })) ?? null);
            } catch {
                if (current) setReviewNotice("Directory refresh failed. Open a student's history to check their current suspension.");
            }
        }
        void refresh();
        const timer = window.setInterval(refresh, 60000);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            current = false;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [activeTab, discipline]);

    const handlePlacementUpdate = async (studentId: string, isPlaced: boolean, tier: string | null) => {
        const finalTier = isPlaced ? tier : null;
        const { error } = await supabase.rpc("set_student_restriction", {
            p_student_id: studentId, p_blacklisted: null, p_placed: isPlaced, p_tier: finalTier,
        });
        if (error) notify("Failed to update placement status: " + error.message);
        else setStudents(prev => prev?.map(s => s.id === studentId ? { ...s, is_placed: isPlaced, current_offer_tier: finalTier } : s) ?? null);
    };

    const [now] = useDriveClock(jobs);
    if (fetching) return <DashboardLoading/>;

    const pendingRecruiters = recruiters.filter(r => !hasRecruiterApproval(r));
    const verifiedRecruiters = recruiters.filter(hasRecruiterApproval);
    const selectedDrive = activeTab === "jobs" ? jobs.find(job => job.id === driveId) : undefined;
    const rosterJob = key === "roster" ? selectedDrive : undefined;
    const monitor = key === "monitor" ? selectedDrive?.id : undefined;
    const branches = Array.from(new Set((students ?? []).map(s => s.branch?.trim() || s.department?.trim()).filter(Boolean))).sort();
    const search = studentSearch.trim().toLowerCase();
    const directory = students?.filter(s => (!suspendedOnly || s.is_blacklisted) &&
        [s.usn, s.full_name].some(value => value?.toLowerCase().includes(search)));
    const checks = students?.filter(s=>!s.academic_verified_at);
    const placed = students?.filter(s=>s.is_placed).length ?? 0;
    const pending = students?.filter(s=>!s.is_placed && s.has_pending_offer).length ?? 0;
    const open = jobs.filter(j=>driveState(j,now)==="Open");
    const tabs: Destination<Tab>[] = [
        {key:"home",name:"Overview",short:"Home",icon:House,group:"Workspace"},
        {key:"students",name:"Student Directory",short:"Students",icon:GraduationCap},
        {key:"jobs",name:"Campus Drives",short:"Drives",icon:BriefcaseBusiness},
        {key:"analytics",name:"Placement analytics",short:"Analytics",icon:BarChart3},
        {key:"recruiters",name:"Recruiters",icon:Building2,badge:pendingRecruiters.length},
        {key:"support",name:"Placement support",icon:HeartHandshake,group:"Student services"},
        {key:"alumni",name:"Alumni moderation",icon:Users},
        {key:"announcements",name:"Announcements",icon:Megaphone},
        {key:"rulebook",name:"Rulebook",icon:BookOpen},
        {key:"feedback",name:"Feedback",icon:MessagesSquare},
        {key:"reports",name:"Placement reports",icon:FileSpreadsheet,group:"Reporting"},
        {key:"ai-operations",name:"AI Operations",icon:Activity},
        {key:"accounts",name:"Accounts",icon:ShieldCheck,group:"Institution"},
    ];
    function navigate(key:Tab) {
        visit(key === "home" ? "" : key);
        if(key==="students"){setStudentSearch("");setSuspendedOnly(false);}
        window.scrollTo(0,0);
    }
    return <PortalFrame role="Placement Officer Portal" name="Placement Office" detail="TPO Admin"
        title={monitor ? "Live monitor" : rosterJob ? "Eligible students" : undefined}
        items={tabs} active={activeTab} select={navigate} logout={handleLogout}>
        <div className="rv-page" key={rosterJob?.id ?? activeTab}>
            {activeTab==="home" && <>
                <Welcome label="Training & Placement" title="Placement overview"
                    copy={checks?.length ? checks.length+" student "+(checks.length===1?"record needs":"records need")+" academic verification." :
                        "Review campus activity, follow up with students and track offers."}
                    action="Review students" onAction={()=>navigate("students")}/>
                <Metrics items={[
                    {icon:Users,label:"Students",value:students?.length??"—",action:()=>navigate("students")},
                    {icon:BriefcaseBusiness,label:"Open drives",value:jobsError?"—":open.length,action:()=>navigate("jobs")},
                    {icon:Building2,label:"Approved recruiters",value:verifiedRecruiters.length,action:()=>navigate("recruiters")},
                    {icon:Trophy,label:"Students placed",value:students?placed:"—",action:()=>navigate("analytics")},
                ]}/>
                <div className="rv-columns">
                    <section className="rv-panel">
                        <header><h2>Review queue</h2><ClipboardCheck size={20}/></header>
                        <button className="rv-drive" onClick={()=>navigate("recruiters")}>
                            <i className="rv-mono"><Building2 size={21}/></i><div><strong>Recruiter access</strong>
                            <small>{pendingRecruiters.length ? pendingRecruiters.length+" pending or revoked" : "No outstanding approvals"}</small></div><ChevronRight size={18}/>
                        </button>
                        {checks?.slice(0,4).map(s=><button key={s.id} className="rv-drive" onClick={()=>{
                            navigate("students");setStudentSearch(s.usn);
                        }}>
                            <i className="rv-mono rv-mono-1"><GraduationCap size={22}/></i>
                            <div><strong>{s.full_name}</strong><small>{s.usn} · {s.marks_review_id?"Correction requested":"Verification pending"}</small></div>
                            <ChevronRight size={17}/></button>)}
                        {checks?.length===0 && <Empty title="No student reviews pending">New academic records will appear here.</Empty>}
                        {!checks && <p role="alert">Student directory unavailable. Reload to try again.</p>}
                    </section>
                    <section className="rv-panel"><header><h2>Placement status</h2><BarChart3 size={19}/></header>
                        {students?.length ? <BreakdownChart unit="Students" items={[
                            {label:"Placed",count:placed},{label:"Pending",count:pending},{label:"No offer",count:students.length-placed-pending}
                        ]}/> : <Empty title={students?"No students yet":"Records unavailable"}>Placement totals need student records.</Empty>}
                        <button className="rv-guide" onClick={()=>navigate("analytics")}>Explore analytics <ChevronRight size={17}/></button>
                    </section>
                </div>
            </>}
                {activeTab === "support" && <TpoSupport directory={usn => {
                    setStudentSearch(usn || ""); setSuspendedOnly(false); visit("students");
                }} />}
                {activeTab === "ai-operations" && <AiOperations />}
                {activeTab === "alumni" && <AlumniNetwork staff/>}
                {activeTab === "analytics" && <TpoAnalytics />}
                {activeTab === "reports" && <TpoReports directory={() => visit("students")} />}
                {activeTab === "announcements" && <TpoAnnouncements branches={branches} drives={jobs} />}
                {activeTab === "feedback" && <TpoFeedback jobs={jobs} />}
                {activeTab === "rulebook" && <TpoRulebook />}
                {activeTab === "accounts" && <TpoAccounts onRevoke={id => setRecruiters(rows => rows.map(r => r.id === id ? { ...r, is_verified_by_tpo: false } : r))} />}

                {/* --- VIEW: RECRUITERS --- */}
                {activeTab === "recruiters" && (
                    <div className="space-y-8">
                        <div>
                            <h2 className="text-xl font-bold text-gray-900 mb-4">Pending Approvals</h2>
                            {pendingRecruiters.length === 0 ? (
                                <Empty title="All caught up">No pending HR approvals. New requests will appear here.</Empty>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    {pendingRecruiters.map(hr => (
                                        <div key={hr.id} className="bg-white p-6 rounded-xl border-l-4 border-amber-400 shadow-sm flex justify-between items-center">
                                            <div>
                                                <h3 className="font-bold text-gray-900 text-lg">{hr.company_name}</h3>
                                                <p className="text-sm text-gray-600 mt-1">{hr.full_name} • {hr.designation}</p>
                                            </div>
                                            <button disabled={savingRecruiter} onClick={() => reviewRecruiter(hr.id, true)} className="bg-green-600 hover:bg-green-700 text-white px-5 py-2.5 rounded-lg font-bold text-sm transition">
                                                Approve HR
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div>
                            <h2 className="text-xl font-bold text-gray-900 mb-4">Verified Recruiters</h2>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                {verifiedRecruiters.map(hr => (
                                    <div key={hr.id} className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm">
                                        <h3 className="font-bold text-gray-900">{hr.company_name}</h3>
                                        <p className="text-sm text-gray-600 mt-1">{hr.full_name}</p>
                                        <button disabled={savingRecruiter} onClick={() => reviewRecruiter(hr.id, false)} className="mt-3 rounded-md border px-3 py-1.5 text-sm font-semibold text-red-700">Revoke approval</button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {/* --- VIEW: STUDENTS --- */}
                {activeTab === "students" && (
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                        <div className="px-6 py-4">
                            <h2 className="font-bold text-gray-900">Academic verification</h2>
                            <p className="text-sm text-gray-600">Match the USN, branch, CGPA and active backlogs to the official college record before verifying.</p>
                            <p role="status" className="mt-1 text-sm font-medium text-indigo-700">{reviewNotice}</p>
                            <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-slate-800">
                                <input type="search" aria-label="Search students" placeholder="Search by name or USN"
                                    className="w-full rounded-lg border border-slate-300 px-3 py-2 sm:max-w-xs"
                                    value={studentSearch} onChange={e => setStudentSearch(e.target.value)} />
                                <label className="flex items-center gap-2">
                                    <input type="checkbox" checked={suspendedOnly} onChange={e => setSuspendedOnly(e.target.checked)} />
                                    Suspended only ({students?.filter(s => s.is_blacklisted).length ?? 0})
                                </label>
                                {students && <GraduationBatches students={students} saved={(ids, year) =>
                                    setStudents(rows => rows?.map(s => ids.has(s.id) ? { ...s, graduation_year: year } : s) ?? null)} />}
                            </div>
                            {directory?.length === 0 && <p className="mt-3 text-sm text-slate-600">No students match this view.</p>}
                        </div>
                        <div className="overflow-x-auto">
                            <table className="rv-directory min-w-full divide-y divide-gray-200">
                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase">Student</th>
                                        <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase">Academic record</th>
                                        <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase">Verification</th>
                                        <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase">Placement Status</th>
                                        <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase">Disciplinary</th>
                                    </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-gray-200">
                                    {directory?.map(student => (
                                        <tr key={student.id}>
                                            <td data-field="Student" className="px-6 py-4">
                                                <div className="font-bold text-gray-900">{student.full_name}</div>
                                                <div className="text-sm text-gray-500">{student.usn}</div>
                                                <div className="mt-1 text-xs font-semibold text-teal-800">{batchLabel(student.graduation_year ?? 0)}</div>
                                            </td>
                                            <td data-field="Academic record" className="px-6 py-4 text-sm text-gray-800">
                                                <div>{student.branch?.trim() || student.department?.trim() || "Branch missing"}</div>
                                                <div>CGPA: {student.cgpa}</div>
                                                <div>Active backlogs: {student.active_backlogs}</div>
                                                {academicFields.map(field => (
                                                    <DocumentDownload key={field} field={field} path={student[field]} />
                                                ))}
                                            </td>
                                            <td data-field="Verification" className="px-6 py-4 text-sm">
                                                <p className={student.academic_verified_at ? "font-semibold text-green-700" : "text-amber-800"}>
                                                    {student.academic_verified_at ? "Verified" : student.marks_review_id ? "Correction requested" : "Pending review"}
                                                </p>
                                                <button type="button" onClick={() => setReviewing(student)}
                                                    className="mt-2 rounded-md bg-indigo-600 px-3 py-1.5 font-semibold text-white">
                                                    Review marks cards
                                                </button>
                                            </td>
                                            <td data-field="Placement status" className="px-6 py-4">
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="checkbox"
                                                        checked={student.is_placed}
                                                        aria-label="Manually mark student as placed"
                                                        disabled={student.is_blacklisted || student.has_pending_offer || student.placement_offers.some(offer => offer.accepted_by_student)}
                                                        onChange={(e) => handlePlacementUpdate(student.id, e.target.checked, student.current_offer_tier || "Mass")}
                                                        className="h-4 w-4 text-indigo-600 rounded"
                                                    />
                                                    {student.is_placed && (
                                                        <select
                                                            aria-label={`Placement tier for ${student.usn}`}
                                                        value={student.current_offer_tier || ""}
                                                            disabled={student.is_blacklisted || student.placement_offers.some(offer => offer.accepted_by_student)}
                                                            onChange={(e) => handlePlacementUpdate(student.id, true, e.target.value)}
                                                            className="text-xs font-bold rounded border-gray-300 py-1"
                                                        >
                                                            <option value="Mass">Mass</option>
                                                            <option value="Core">Core</option>
                                                            <option value="Dream">Dream</option>
                                                            <option value="Super Dream">Super Dream</option>
                                                        </select>
                                                    )}
                                                    {!student.is_placed && <span className="text-sm text-gray-500">{student.has_pending_offer ? "Offer pending" : "Unplaced"}</span>}
                                                </div>
                                            </td>
                                            <td data-field="Disciplinary" className="px-6 py-4">
                                                <p className={"text-xs font-semibold " + (student.is_blacklisted ? "text-rose-700" : "text-slate-600")}>
                                                    {student.is_blacklisted ? "Suspended" : "No suspension"}
                                                </p>
                                                <button type="button" onClick={() => setDiscipline(student)}
                                                    aria-label={`Review suspension for ${student.full_name} ${student.usn}`}
                                                    className="mt-2 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700">
                                                    {student.is_blacklisted ? "Restore or review" : "Suspend or review"}
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {reviewing && <MarksReview student={reviewing} close={() => setReviewing(null)} refresh={finishReview} />}
                        {discipline && <PlacementDiscipline student={discipline} onStatus={updateSuspension} onClose={() => setDiscipline(null)} />}
                    </div>
                )}

                {/* --- VIEW: JOBS --- */}
                {rosterJob && (
                    <TpoEligibility key={rosterJob.id} jobId={rosterJob.id} onBack={() => returnTo("jobs")} />
                )}
                {activeTab === "jobs" && !rosterJob && (
                    <TpoDrives jobs={jobs} failed={jobsError} showRoster={id => visit("roster/" + id)}
                        monitor={monitor} showMonitor={id => id ? visit("monitor/" + id) : returnTo("jobs")}
                        branches={branches}
                        update={rows => { setJobs(rows ?? []); setJobsError(!rows); }} />
                )}
        </div>
    </PortalFrame>;
}
