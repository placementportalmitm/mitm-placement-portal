"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { InterviewEditor } from "@/components/interview-editor";
import { formatStageTime, type Interview } from "@/lib/application-history";
import { getDashboardPath } from "@/lib/portal-access";
import { DocumentDownload } from "@/components/student-document";
import { matchingEmbedding } from "@/lib/matching-embedding";
import { compareSkills, parseSkills } from "@/lib/skill-matching";
import { hasRecruiterApproval } from "@/lib/recruiter-approval";
import { useDriveClock } from "@/lib/use-drive-clock";
import { useRouter } from "next/navigation";

function isFutureDeadline(deadline: Date) {
    return deadline.getTime() > Date.now();
}

interface RecruiterProfile {
    id: string;
    full_name: string;
    company_name: string;
    company_website: string | null;
    designation: string;
    is_verified_by_tpo: boolean;
    approval_reviewed_at: string | null;
}

interface Job {
    id: string;
    title: string;
    ctc_lpa: number;
    tier: string;
    deadline: string;
    is_active: boolean;
    required_skills: string[];
}

interface Application extends Interview {
    rules_version: number | null;
    rules_accepted_at: string | null;
    updated_at: string;
    id: string;
    status: string;
    match_score: number | null;
    student: {
        id: string;
        full_name: string;
        usn: string;
        branch: string;
        cgpa: number;
        active_backlogs: number;
        resume_url: string | null;
        is_placed: boolean;
        has_pending_offer: boolean;
        is_blacklisted: boolean;
        academic_verified_at: string | null;
        extracted_skills_text: string | null;
    } | null;
}

const BRANCHES = [
    "Information Science and Engineering",
    "Computer Science and Engineering",
    "Electronics and Communication",
    "Mechanical Engineering"
];

function ApplicantSkills({ required, listed }: { required: string[]; listed?: string | null }) {
    if (!required.length) return <span>Required skills unavailable</span>;
    if (!listed?.trim()) return <span>No skills listed</span>;
    const { matched, missing } = compareSkills(required, listed);
    return (
        <div className="min-w-56 max-w-sm space-y-1">
            <p className="font-semibold text-gray-900">{matched.length} of {required.length} matched</p>
            {matched.length > 0 && <p className="text-emerald-800">Matched: {matched.join(", ")}</p>}
            {missing.length > 0 && <p>Not listed: {missing.join(", ")}</p>}
        </div>
    );
}

export default function HRDashboard() {
    const router = useRouter();
    const [fetching, setFetching] = useState(true);
    const [profile, setProfile] = useState<RecruiterProfile | null>(null);
    const [jobs, setJobs] = useState<Job[]>([]);
    const [now] = useDriveClock(jobs);

    const [selectedJob, setSelectedJob] = useState<Job | null>(null);
    const [applicants, setApplicants] = useState<Application[]>([]);
    const [loadingApplicants, setLoadingApplicants] = useState(false);
    const [applicantsError, setApplicantsError] = useState(false);
    const applicantRequest = useRef(0);

    const [offerModalApp, setOfferModalApp] = useState<Application | null>(null);
    const [offerCtc, setOfferCtc] = useState("");
    const [offerFile, setOfferFile] = useState<File | null>(null);
    const [issuingOffer, setIssuingOffer] = useState(false);

    const [fullName, setFullName] = useState("");
    const [companyName, setCompanyName] = useState("");
    const [companyWebsite, setCompanyWebsite] = useState("");
    const [designation, setDesignation] = useState("");
    const [showNewJobForm, setShowNewJobForm] = useState(false);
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
        setFetching(true);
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

            const { data: jobsData } = await supabase
                .from("jobs")
                .select("id, title, ctc_lpa, tier, deadline, is_active, required_skills")
                .eq("recruiter_id", authData.user.id)
                .order("created_at", { ascending: false });

            if (jobsData) setJobs(jobsData);
        }
        setFetching(false);
    }, [router]);

    useEffect(() => {
        // Listen for auth state changes to handle session restoration on refresh
        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            (event, session) => {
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
        router.push("/login");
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
        if (!authData.user || !profile || !hasRecruiterApproval(profile)) {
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
            if (!skills.length || !jobDesc.trim()) {
                setError("Enter a job description and at least one required skill.");
                setLoading(false);
                return;
            }
            const embedding = await matchingEmbedding(jobDesc);

            const { error: insertError } = await supabase.from("jobs").insert({
                recruiter_id: authData.user.id,
                title: jobTitle,
                description: jobDesc,
                required_skills: skills,
                location: location,
                ctc_lpa: parseFloat(ctc),
                tier: tier,
                min_cgpa: parseFloat(minCgpa),
                max_backlogs_allowed: parseInt(maxBacklogs),
                allowed_departments: allowedDepartments,
                deadline: new Date(deadline).toISOString(),
                is_active: true,
                requirement_embedding: embedding
            });

            if (insertError) {
                setError(insertError.message);
                if (insertError.code === "PHR01") {
                    setShowNewJobForm(false);
                    await fetchHRData();
                }
            }
            else {
                setRequiredSkills("");
                setJobDesc("");
                setShowNewJobForm(false);
                await fetchHRData();
            }
        } catch (err) {
            setError("Failed to post job: " + (err instanceof Error ? err.message : "Please try again."));
        }

        setLoading(false);
    };

    const reopenDrive = async (event: React.FormEvent<HTMLFormElement>, job: Job) => {
        event.preventDefault();
        const newDeadline = new Date(String(new FormData(event.currentTarget).get("deadline")));
        if (!isFutureDeadline(newDeadline)) {
            setError("Choose a future application deadline.");
            return;
        }
        if (!profile || !hasRecruiterApproval(profile)) return;
        setLoading(true);
        setError(null);
        try {
            const { data, error } = await supabase.from("jobs")
                .update({ deadline: newDeadline.toISOString(), is_active: true })
                .eq("id", job.id).eq("recruiter_id", profile.id)
                .eq("deadline", job.deadline).eq("is_active", job.is_active).select("id").maybeSingle();
            if (error || !data) setError(error?.message ?? "The drive changed. Check its latest deadline.");
            await fetchHRData();
        } finally {
            setLoading(false);
        }
    };

    const fetchApplicants = async (job: Job) => {
        const request = ++applicantRequest.current;
        setSelectedJob(job);
        setApplicants([]);
        setApplicantsError(false);
        setLoadingApplicants(true);
        const { data, error } = await supabase
            .from("applications")
            .select(`id, status, match_score, rules_version, rules_accepted_at, updated_at, interview_at, interview_end_at, interview_round, interview_location, interview_note, student:students ( id, full_name, usn, branch, cgpa, active_backlogs, resume_url, extracted_skills_text, is_placed, has_pending_offer, is_blacklisted, academic_verified_at )`)
            .eq("job_id", job.id)
            .order("match_score", { ascending: false, nullsFirst: false })
            .order("applied_at")
            .order("id");

        if (request !== applicantRequest.current) return;
        setApplicantsError(Boolean(error));
        if (data) setApplicants(data as unknown as Application[]);
        setLoadingApplicants(false);
    };

    const updateApplication = async (app: Application, change: { status: string } | Interview): Promise<"conflict" | void> => {
        const request = applicantRequest.current;
        const { data, error } = await supabase.from("applications").update(change)
            .eq("id", app.id).eq("updated_at", app.updated_at)
            .select("id, status, updated_at, interview_at, interview_end_at, interview_round, interview_location, interview_note").single();
        if (request !== applicantRequest.current) return;
        if (error) {
            if (error.code === "23P01" && "interview_at" in change) return "conflict";
            if (error.code === "PGRST116" && selectedJob) {
                alert("This application changed or is no longer available. Review the refreshed list.");
                void fetchApplicants(selectedJob);
            } else {
                alert("Could not update application. " + error.message);
            }
            return;
        }
        setApplicants(prev => prev.map(item => item.id === app.id ? { ...item, ...data } : item));
    };

    const handleStatusChange = async (app: Application, newStatus: string) => {
        if (newStatus === "offered") {
            if (app && app.student) {
                setOfferCtc(selectedJob?.ctc_lpa.toString() || "");
                setOfferFile(null);
                setOfferModalApp(app);
            }
            return;
        }

        await updateApplication(app, { status: newStatus });
    };

    const handleIssueOffer = async (e: React.FormEvent) => {
        e.preventDefault();
        if (issuingOffer || !offerFile || !offerModalApp || !selectedJob) return;
        setIssuingOffer(true);
        try {
            if (offerFile.size > 5 * 1024 * 1024 || await offerFile.slice(0, 5).text() !== "%PDF-") {
                return alert("Select a PDF of up to 5 MB.");
            }
            const pdf = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(",")[1]);
                reader.onerror = () => reject(new Error("Could not read the PDF."));
                reader.readAsDataURL(offerFile);
            });
            const { error } = await supabase.rpc("issue_placement_offer", {
                p_application_id: offerModalApp.id,
                p_ctc: Number(offerCtc),
                p_pdf: pdf,
            });
            if (error) throw new Error(error.message);
            setOfferModalApp(null);
            setOfferFile(null);
            await fetchApplicants(selectedJob);
            alert("Offer issued. New applications are locked until the student declines.");
        } catch (error) {
            alert(error instanceof Error ? error.message : "Could not issue the offer.");
        } finally {
            setIssuingOffer(false);
        }
    };

    if (fetching) return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading HR Portal...</div>;

    if (profile) {
        return (
            <div className="min-h-screen bg-gray-50 p-6 md:p-10 relative">
                <div className="max-w-6xl mx-auto space-y-8">

                    <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <h1 className="text-3xl font-bold text-gray-900">Recruiter Portal</h1>
                            <p className="text-sm text-gray-500 mt-1">{profile.company_name} • {profile.designation}</p>
                        </div>
                        <div className="flex items-center gap-4">
                            {hasRecruiterApproval(profile) ? (
                                <span className="bg-green-100 text-green-800 px-4 py-2 rounded-lg font-bold text-sm">✓ Verified by TPO</span>
                            ) : (
                                <span className="bg-amber-100 text-amber-800 px-4 py-2 rounded-lg font-bold text-sm">{profile.approval_reviewed_at ? "Approval revoked" : "Pending TPO verification"}</span>
                            )}
                            <button onClick={handleLogout} className="px-4 py-2 bg-gray-100 hover:bg-red-50 text-red-600 text-sm font-bold rounded-lg transition">Logout</button>
                        </div>
                    </div>

                    {selectedJob ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                                <div>
                                    <button onClick={() => setSelectedJob(null)} className="text-indigo-600 hover:text-indigo-800 text-sm font-bold mb-2 flex items-center gap-1">← Back to Drives</button>
                                    <h2 className="text-xl font-bold text-gray-900">Applicants for {selectedJob.title}</h2>
                                </div>
                                <span className="bg-white border border-gray-200 text-gray-800 px-4 py-2 rounded-lg font-bold text-sm">Total Applicants: {applicants.length}</span>
                            </div>

                            {loadingApplicants ? (
                                <div className="p-12 text-center text-gray-500">Loading applicants...</div>
                            ) : applicantsError ? (
                                <div role="alert" className="p-12 text-center text-red-700">Could not load applicants. Please try again.</div>
                            ) : applicants.length === 0 ? (
                                <div className="p-12 text-center text-gray-500">No students have applied to this drive yet.</div>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="min-w-full divide-y divide-gray-200">
                                        <thead className="bg-gray-50">
                                            <tr>
                                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Student Name</th>
                                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">AI similarity</th>
                                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Required skills</th>
                                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Metrics</th>
                                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Application Status</th>
                                            </tr>
                                        </thead>
                                        <tbody className="bg-white divide-y divide-gray-200">
                                            {applicants.map((app) => (
                                                <tr key={app.id} className="hover:bg-gray-50">
                                                    <td className="px-6 py-4 whitespace-nowrap">
                                                        <div className="font-bold text-gray-900">{app.student?.full_name || "Profile Hidden/Deleted"}</div>
                                                        <div className="text-sm text-gray-500">{app.student?.usn || "N/A"} • {app.student?.branch || "N/A"}</div>
                                                        {app.rules_accepted_at && (
                                                            <p className="mt-1 text-xs text-slate-600">
                                                                Rules v{app.rules_version} accepted · <time dateTime={app.rules_accepted_at}>{formatStageTime(app.rules_accepted_at)}</time>
                                                            </p>
                                                        )}
                                                        {profile && hasRecruiterApproval(profile) && (
                                                            <DocumentDownload field="resume_url" path={app.student?.resume_url ?? null} />
                                                        )}
                                                    </td>
                                                    <td className="px-6 py-4 whitespace-nowrap">
                                                        {Number.isFinite(app.match_score) ? (
                                                            <span className="text-sm font-bold text-indigo-800">{app.match_score}%</span>
                                                        ) : (
                                                            <span className="text-sm text-gray-600">Match unavailable</span>
                                                        )}
                                                    </td>
                                                    <td className="px-6 py-4 text-sm text-gray-600">
                                                        <ApplicantSkills required={selectedJob.required_skills} listed={app.student?.extracted_skills_text} />
                                                    </td>
                                                    <td className="px-6 py-4 whitespace-nowrap">
                                                        <div className="text-sm font-bold text-gray-900">CGPA: {app.student?.cgpa || "N/A"}</div>
                                                        <div className={`text-xs font-semibold ${(app.student?.active_backlogs || 0) > 0 ? 'text-red-600' : 'text-green-600'}`}>Backlogs: {app.student?.active_backlogs || 0}</div>
                                                    </td>
                                                    <td className="px-6 py-4 whitespace-nowrap">
                                                        <select
                                                            value={app.status}
                                                            aria-label="Recruitment stage"
                                                            onChange={(e) => handleStatusChange(app, e.target.value)}
                                                            disabled={!hasRecruiterApproval(profile) || ["offered", "accepted", "declined"].includes(app.status)}
                                                            className={`text-sm font-bold rounded-md px-3 py-1.5 border-0 cursor-pointer ${app.status === 'applied' ? 'bg-gray-100 text-gray-700' :
                                                                    app.status === 'shortlisted' ? 'bg-blue-100 text-blue-800' :
                                                                        app.status === 'interviewing' ? 'bg-purple-100 text-purple-800' :
                                                            ['offered', 'accepted'].includes(app.status) ? 'bg-green-100 text-green-800' :
                                                            ['rejected', 'absent', 'declined'].includes(app.status) ? 'bg-red-100 text-red-800' : 'bg-indigo-50 text-indigo-800'
                                                                }`}
                                                        >
                                                            <option value="applied">Applied</option>
                                                            <option value="shortlisted">Shortlisted</option>
                                                            <option value="aptitude_cleared">Aptitude cleared</option>
                                                            <option value="interviewing">Interviewing</option>
                                                            <option value="technical_cleared">Technical round cleared</option>
                                                            <option value="hr_cleared">HR round cleared</option>
                                                            <option value="offered" disabled={!app.student || app.student.is_placed ||
                                                                app.student.has_pending_offer || app.student.is_blacklisted ||
                                                                !app.student.academic_verified_at || ["rejected", "absent"].includes(app.status)}>
                                                                {app.status === "offered" ? "Offer pending" : "Issue offer"}
                                                            </option>
                                                            {app.status === "accepted" && <option value="accepted">Accepted</option>}
                                                            {app.status === "declined" && <option value="declined">Declined</option>}
                                                            <option value="rejected">Rejected</option>
                                                            <option value="absent">Absent</option>
                                                        </select>
                                                        {hasRecruiterApproval(profile) && !["offered", "accepted", "declined", "rejected", "absent"].includes(app.status) && (
                                                            <InterviewEditor key={app.updated_at} interview={app} name={app.student?.full_name}
                                                                onSave={details => updateApplication(app, { ...details, status: "interviewing" })} />
                                                        )}
                                                        {app.student && !["offered", "accepted", "declined"].includes(app.status) &&
                                                            (app.student.is_placed || app.student.has_pending_offer) && (
                                                                <p className="mt-1 text-xs text-gray-600">
                                                                    {app.student.is_placed ? "Already placed" : "Another offer is pending"}
                                                                </p>
                                                            )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                    ) : !showNewJobForm ? (

                        <div className="space-y-6">
                            <div className="flex justify-between items-center">
                                <h2 className="text-xl font-bold text-gray-900">Your Campus Drives</h2>
                                <button
                                    onClick={() => setShowNewJobForm(true)}
                                    disabled={!hasRecruiterApproval(profile)}
                                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-lg font-medium text-sm shadow-sm disabled:bg-indigo-400 transition"
                                >
                                    + Post New Drive
                                </button>
                            </div>

                            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                            {jobs.length === 0 ? (
                                <div className="bg-white rounded-xl p-12 text-center text-gray-500 border border-gray-200 border-dashed">
                                    You haven’t posted any campus drives yet.
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                    {jobs.map((job) => {
                                        const open = job.is_active && Date.parse(job.deadline) > now;
                                        return (
                                        <div key={job.id} className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col justify-between">
                                            <div>
                                                <div className="flex justify-between items-start mb-2">
                                                    <h3 className="font-bold text-gray-900">{job.title}</h3>
                                                    <span className={`text-xs px-2 py-1 rounded-md font-bold uppercase ${open ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                                                        {open ? 'Active' : 'Closed'}
                                                    </span>
                                                </div>
                                                <p className="text-sm text-gray-600 font-medium">💰 {job.ctc_lpa} LPA ({job.tier})</p>
                                                <p className="text-xs text-gray-500 mt-2">Closes: {new Date(job.deadline).toLocaleDateString()}</p>
                                            </div>
                                            {!open && hasRecruiterApproval(profile) && (
                                                <form onSubmit={event => reopenDrive(event, job)} className="mt-4 space-y-2">
                                                    <label className="block text-sm text-gray-700">New application deadline
                                                        <input name="deadline" type="datetime-local" required className="mt-1 block w-full rounded border p-2" />
                                                    </label>
                                                    <button disabled={loading} className="text-sm font-semibold text-indigo-700">Reopen drive</button>
                                                </form>
                                            )}
                                            <button onClick={() => fetchApplicants(job)} className="mt-5 w-full bg-gray-50 hover:bg-indigo-50 hover:text-indigo-700 text-gray-700 py-2.5 rounded-md text-sm font-bold border border-gray-200 transition">
                                                View Applicants →
                                            </button>
                                        </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                    ) : (

                        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100">
                            <div className="flex justify-between items-center mb-6">
                                <h2 className="text-2xl font-bold text-gray-900">Post a Campus Drive</h2>
                                <button onClick={() => setShowNewJobForm(false)} className="text-sm text-gray-500 hover:text-gray-900 font-medium">Cancel</button>
                            </div>

                            <form onSubmit={handlePostJob} className="space-y-6">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Role / Job Title</label>
                                        <input type="text" required value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" placeholder="e.g. Software Development Engineer" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">Location</label>
                                        <input type="text" required value={location} onChange={(e) => setLocation(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" placeholder="e.g. Bangalore, Remote" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700">CTC (in LPA)</label>
                                        <input type="number" step="0.1" required value={ctc} onChange={(e) => setCtc(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" placeholder="e.g. 12.5" />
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

                                <div className="bg-indigo-50 p-4 rounded-xl border border-indigo-100">
                                    <label className="block text-sm font-bold text-indigo-900 mb-1">Job Description & Tech Stack (For AI Matching)</label>
                                    <p className="text-xs text-indigo-700 mb-3">Gemini compares the description with each applicant’s listed skills to rank applicants.</p>
                                    <textarea required rows={5} value={jobDesc} onChange={(e) => setJobDesc(e.target.value)} className="block w-full rounded-md border border-indigo-300 px-3 py-2 text-gray-900 shadow-sm" placeholder="e.g. We are looking for a developer with expertise in React, Next.js, Node.js, and PostgreSQL..."></textarea>
                                </div>

                                <div>
                                    <label htmlFor="required-skills" className="block text-sm font-medium text-gray-700">Required skills</label>
                                    <input id="required-skills" required type="text" value={requiredSkills} onChange={e => setRequiredSkills(e.target.value)}
                                        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 shadow-sm"
                                        placeholder="React, Next.js, Node.js, PostgreSQL" aria-describedby="required-skills-help" />
                                    <p id="required-skills-help" className="mt-1 text-xs text-gray-600">Separate skills with commas to see which ones each applicant listed.</p>
                                </div>

                                <div>
                                    <label className="block text-sm font-medium text-gray-700">Application Deadline</label>
                                    <input type="datetime-local" required value={deadline} onChange={(e) => setDeadline(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" />
                                </div>

                                {error && <div className="text-sm text-red-600 font-medium p-3 bg-red-50 rounded-md">{error}</div>}

                                <button type="submit" disabled={loading} className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-4 rounded-md transition disabled:bg-indigo-400">
                                    {loading ? "Generating AI Embeddings & Posting Drive..." : "Publish Campus Drive"}
                                </button>
                            </form>
                        </div>
                    )}
                </div>

                {offerModalApp && (
                    <div className="fixed inset-0 bg-gray-900 bg-opacity-75 flex items-center justify-center p-4 z-50">
                        <div className="bg-white rounded-2xl p-8 max-w-md w-full shadow-2xl">
                            <h2 className="text-2xl font-bold text-gray-900 mb-2">Issue Job Offer</h2>
                            <p className="text-sm text-gray-600 mb-6">Upload the official offer letter for <span className="font-bold text-gray-900">{offerModalApp.student?.full_name}</span>.</p>

                            <form onSubmit={handleIssueOffer} className="space-y-4">
                                <div>
                                    <label className="block text-sm font-medium text-gray-700">Final Offered CTC (LPA)</label>
                                    <input type="number" min="0.01" max="999.99" step="0.01" required value={offerCtc} onChange={(e) => setOfferCtc(e.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900" />
                                </div>
                                <p className="text-sm text-gray-700">Drive tier: <strong>{selectedJob?.tier}</strong>. Issuing the offer immediately blocks other offers and new applications. Only a decline releases the lock.</p>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700">Offer Letter (PDF, up to 5 MB)</label>
                                    <input type="file" accept=".pdf" required onChange={(e) => setOfferFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-indigo-50 file:text-indigo-700" />
                                </div>

                                <div className="mt-6 flex gap-3">
                                    <button type="button" disabled={issuingOffer} onClick={() => setOfferModalApp(null)} className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold py-2.5 rounded-lg transition">Cancel</button>
                                    <button type="submit" disabled={issuingOffer} className="flex-1 bg-green-600 hover:bg-green-700 text-white font-bold py-2.5 rounded-lg transition disabled:bg-green-400">
                                        {issuingOffer ? "Sending..." : "Send Offer"}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // --- VIEW 3: HR ONBOARDING FORM ---
    return (
        <div className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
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
