"use client";

import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { DocumentDownload } from "@/components/student-document";
import { TpoFeedback } from "@/components/tpo-feedback";
import { TpoAnalytics } from "@/components/tpo-analytics";
import { academicFields, type StudentDocuments } from "@/lib/student-documents";
import { hasRecruiterApproval } from "@/lib/recruiter-approval";
import { TpoEligibility } from "@/components/tpo-eligibility";
import { driveState } from "@/lib/drive-management";
import { useDriveClock } from "@/lib/use-drive-clock";
import { getDashboardPath } from "@/lib/portal-access";
import { useRouter } from "next/navigation";

interface Recruiter {
    id: string;
    full_name: string;
    company_name: string;
    company_website: string | null;
    designation: string;
    is_verified_by_tpo: boolean;
    approval_reviewed_at: string | null;
}

interface Student extends Omit<StudentDocuments, "resume_url"> {
    id: string;
    full_name: string;
    usn: string;
    branch: string | null;
    department: string;
    cgpa: number;
    active_backlogs: number;
    academic_verified_at: string | null;
    is_placed: boolean;
    has_pending_offer: boolean;
    placement_offers: { accepted_by_student: boolean | null }[];
    current_offer_tier: string | null;
    is_blacklisted: boolean;
}

interface Job {
    id: string;
    title: string;
    ctc_lpa: number;
    tier: string;
    is_active: boolean;
    deadline: string;
    cancelled_at: string | null;
    recruiters?: { company_name: string } | null;
}

const studentColumns = "id,full_name,usn,branch,department,cgpa,active_backlogs,academic_verified_at,tenth_marks_url,twelfth_marks_url,degree_marks_url,is_placed,has_pending_offer,current_offer_tier,is_blacklisted,placement_offers(accepted_by_student)";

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

export default function TPODashboard() {
    const router = useRouter();
    const [fetching, setFetching] = useState(true);
    const [activeTab, setActiveTab] = useState<"recruiters" | "students" | "jobs" | "feedback" | "analytics">("recruiters");

    const [recruiters, setRecruiters] = useState<Recruiter[]>([]);
    const [savingRecruiter, setSavingRecruiter] = useState(false);
    const [students, setStudents] = useState<Student[] | null>(null);
    const [reviewingId, setReviewingId] = useState<string | null>(null);
    const [reviewNotice, setReviewNotice] = useState("");
    const [jobs, setJobs] = useState<Job[]>([]);
    const [jobsError, setJobsError] = useState(false);
    const [rosterJobId, setRosterJobId] = useState<string | null>(null);
    const [now] = useDriveClock(jobs);

    useEffect(() => {
        let latestRequest = 0;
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
                    supabase.from("jobs").select("id, title, ctc_lpa, tier, is_active, deadline, cancelled_at, recruiters(company_name)").order("created_at", { ascending: false })
                ]);
                if (request !== latestRequest) return;
                setRecruiters(recruiterRes.data ?? []);
                setStudents(studentRes);
                setReviewNotice(studentRes ? "" : "Could not load the student directory. Reload the page to try again.");
                setJobs((jobRes.data ?? []) as unknown as Job[]);
                setJobsError(Boolean(jobRes.error));
                setFetching(false);
            } catch {
                if (request === latestRequest) router.replace("/login");
            }
        };
        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            (_event, session) => {
                const request = ++latestRequest;
                setFetching(true);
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
        router.push("/login");
    };

    const reviewRecruiter = async (id: string, approved: boolean) => {
        setSavingRecruiter(true);
        try {
            const { data, error } = await supabase.rpc("review_recruiter", { p_recruiter_id: id, p_approved: approved });
            if (error) return alert(error.message);
            setRecruiters(prev => prev.map(r => r.id === id ? { ...r, is_verified_by_tpo: approved, approval_reviewed_at: data } : r));
        } finally {
            setSavingRecruiter(false);
        }
    };

    const handleVerifyAcademics = async (student: Student) => {
        setReviewingId(student.id);
        setReviewNotice("");
        try {
            const { data, error } = await supabase.rpc("verify_student_academics", {
                p_student_id: student.id, p_usn: student.usn, p_cgpa: student.cgpa,
                p_backlogs: student.active_backlogs, p_branch: student.branch?.trim() || student.department.trim(),
            });
            if (error) {
                if (error.code === "PJV03") setStudents(await readStudentDirectory());
                setReviewNotice(error.message);
                return;
            }
            setStudents(prev => prev?.map(s => s.id === student.id ? { ...s, academic_verified_at: data } : s) ?? null);
            setReviewNotice(`Academic record verified for ${student.full_name}.`);
        } catch {
            setReviewNotice("Could not refresh the review. Reload the directory to see the current record.");
        } finally {
            setReviewingId(null);
        }
    };

    const handleToggleBlacklist = async (studentId: string, currentStatus: boolean) => {
        const newStatus = !currentStatus;
        const { error } = await supabase.rpc("set_student_restriction", {
            p_student_id: studentId, p_blacklisted: newStatus, p_placed: null, p_tier: null,
        });
        if (error) alert("Failed to update blacklist status: " + error.message);
        else setStudents(prev => prev?.map(s => s.id === studentId ? { ...s, is_blacklisted: newStatus } : s) ?? null);
    };

    const handlePlacementUpdate = async (studentId: string, isPlaced: boolean, tier: string | null) => {
        const finalTier = isPlaced ? tier : null;
        const { error } = await supabase.rpc("set_student_restriction", {
            p_student_id: studentId, p_blacklisted: null, p_placed: isPlaced, p_tier: finalTier,
        });
        if (error) alert("Failed to update placement status: " + error.message);
        else setStudents(prev => prev?.map(s => s.id === studentId ? { ...s, is_placed: isPlaced, current_offer_tier: finalTier } : s) ?? null);
    };

    if (fetching) return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading TPO Master Portal...</div>;

    const pendingRecruiters = recruiters.filter(r => !hasRecruiterApproval(r));
    const verifiedRecruiters = recruiters.filter(hasRecruiterApproval);
    const rosterJob = activeTab === "jobs" ? jobs.find(job => job.id === rosterJobId) : undefined;

    return (
        <div className="min-h-screen bg-gray-50 p-6 md:p-10">
            <div className="max-w-7xl mx-auto space-y-6">

                {/* Header */}
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 flex flex-wrap gap-3 justify-between items-center">
                    <div>
                        <h1 className="text-3xl font-bold text-gray-900">Placement Officer Portal</h1>
                        <p className="text-sm text-gray-500 mt-1">Master administration dashboard</p>
                    </div>
                    <div className="flex items-center gap-4">
                        <span className="bg-purple-100 text-purple-800 px-4 py-2 rounded-lg font-bold text-sm">TPO Admin</span>
                        <button onClick={handleLogout} className="px-4 py-2 bg-gray-100 hover:bg-red-50 text-red-600 text-sm font-bold rounded-lg transition">Logout</button>
                    </div>
                </div>

                {/* Tab Navigation */}
                <div className="flex flex-wrap gap-4 border-b border-gray-200">
                    <button onClick={() => setActiveTab("recruiters")} className={`pb-3 px-2 font-bold text-sm border-b-2 transition ${activeTab === "recruiters" ? "border-indigo-600 text-indigo-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}>
                        Recruiters ({pendingRecruiters.length} Pending)
                    </button>
                    <button onClick={() => setActiveTab("students")} className={`pb-3 px-2 font-bold text-sm border-b-2 transition ${activeTab === "students" ? "border-indigo-600 text-indigo-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}>
                        Student Directory
                    </button>
                    <button onClick={() => { setRosterJobId(null); setActiveTab("jobs"); }} className={`pb-3 px-2 font-bold text-sm border-b-2 transition ${activeTab === "jobs" ? "border-indigo-600 text-indigo-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}>
                        Campus Drives
                    </button>
                    <button onClick={() => setActiveTab("analytics")} className={`pb-3 px-2 font-bold text-sm border-b-2 transition ${activeTab === "analytics" ? "border-indigo-600 text-indigo-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}>
                        Placement analytics
                    </button>
                    <button onClick={() => setActiveTab("feedback")} className={`pb-3 px-2 font-bold text-sm border-b-2 transition ${activeTab === "feedback" ? "border-indigo-600 text-indigo-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}>
                        Feedback
                    </button>
                </div>

                {activeTab === "analytics" && <TpoAnalytics />}
                {activeTab === "feedback" && <TpoFeedback jobs={jobs} />}

                {/* --- VIEW: RECRUITERS --- */}
                {activeTab === "recruiters" && (
                    <div className="space-y-8">
                        <div>
                            <h2 className="text-xl font-bold text-gray-900 mb-4">Pending Approvals</h2>
                            {pendingRecruiters.length === 0 ? (
                                <div className="bg-white rounded-xl p-8 text-center text-gray-500 border border-gray-200 border-dashed">No pending HR approvals.</div>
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
                        </div>
                        <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200">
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
                                    {students?.map(student => (
                                        <tr key={student.id}>
                                            <td className="px-6 py-4">
                                                <div className="font-bold text-gray-900">{student.full_name}</div>
                                                <div className="text-sm text-gray-500">{student.usn}</div>
                                            </td>
                                            <td className="px-6 py-4 text-sm text-gray-800">
                                                <div>{student.branch?.trim() || student.department?.trim() || "Branch missing"}</div>
                                                <div>CGPA: {student.cgpa}</div>
                                                <div>Active backlogs: {student.active_backlogs}</div>
                                                {academicFields.map(field => (
                                                    <DocumentDownload key={field} field={field} path={student[field]} />
                                                ))}
                                            </td>
                                            <td className="px-6 py-4 text-sm">
                                                {student.academic_verified_at ? (
                                                    <span className="font-semibold text-green-700">Verified</span>
                                                ) : (
                                                    <>
                                                        <p className="mb-1 text-amber-800">Pending review</p>
                                                        <button type="button" onClick={() => handleVerifyAcademics(student)}
                                                            disabled={reviewingId !== null || !(student.branch?.trim() || student.department?.trim()) || !student.usn.trim()}
                                                            aria-label={`Verify academics for ${student.full_name}`}
                                                            className="rounded-md bg-indigo-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                                                            {reviewingId === student.id ? "Verifying…" : "Verify academics"}
                                                        </button>
                                                    </>
                                                )}
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="checkbox"
                                                        checked={student.is_placed}
                                                        aria-label="Manually mark student as placed"
                                                        disabled={student.has_pending_offer || student.placement_offers.some(offer => offer.accepted_by_student)}
                                                        onChange={(e) => handlePlacementUpdate(student.id, e.target.checked, student.current_offer_tier || "Mass")}
                                                        className="h-4 w-4 text-indigo-600 rounded"
                                                    />
                                                    {student.is_placed && (
                                                        <select
                                                            value={student.current_offer_tier || ""}
                                                            disabled={student.placement_offers.some(offer => offer.accepted_by_student)}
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
                                            <td className="px-6 py-4">
                                                <button
                                                    onClick={() => handleToggleBlacklist(student.id, student.is_blacklisted)}
                                                    className={`text-xs font-bold px-3 py-1.5 rounded-md ${student.is_blacklisted ? "bg-red-100 text-red-700 hover:bg-red-200" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                                                >
                                                    {student.is_blacklisted ? "Blacklisted (Unlock)" : "Blacklist"}
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* --- VIEW: JOBS --- */}
                {rosterJob && (
                    <TpoEligibility key={rosterJob.id} jobId={rosterJob.id} onBack={() => setRosterJobId(null)} />
                )}
                {activeTab === "jobs" && !rosterJob && (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {jobsError && <p role="alert">Could not load campus drives. Reload the page to try again.</p>}
                        {!jobsError && jobs.length === 0 && <p>No campus drives have been posted.</p>}
                        {jobs.map(job => {
                            const open = driveState(job, now) === "Open";
                            return (
                            <div key={job.id} className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col justify-between">
                                <div>
                                    <div className="flex justify-between items-start mb-2">
                                        <h3 className="font-bold text-gray-900">{job.title}</h3>
                                        <span className={`text-xs px-2 py-1 rounded-md font-bold uppercase ${open ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
                                            {driveState(job, now)}
                                        </span>
                                    </div>
                                    <p className="text-sm font-semibold text-indigo-600">{job.recruiters?.company_name}</p>
                                    <p className="text-sm text-gray-600 font-medium mt-3">💰 {job.ctc_lpa} LPA ({job.tier})</p>
                                </div>
                                <button onClick={() => setRosterJobId(job.id)} className="mt-5 w-full rounded-lg bg-indigo-50 px-3 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">View eligible students</button>
                            </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
