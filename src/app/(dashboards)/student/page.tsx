"use client";

import { AiLanguageProvider } from "@/components/ai-language";
import { ProgrammeContext } from "@/components/programme-provider";
import { learningContext } from "@/lib/programme-learning";
import { PortalFrame, Empty } from "@/components/portal-frame";
import { useFeedback, OfferConfirmation } from "@/components/portal-feedback";
import { DashboardLoading, PanelLoading } from "@/components/panel-loading";
import dynamic from "next/dynamic";
import { programmeGroups, programmes, semesterCount } from "@/lib/programmes";
import { usePortalRoute, visit } from "@/components/portal-navigation";
import { studentNav, studentSection, StudentHome, AgentBar } from "@/components/student-home";
import { BriefcaseBusiness, PencilLine } from "lucide-react";
import { useState, useEffect, useCallback, useRef } from "react";
import { OfferCard } from "@/components/offer-history";
import { offerFields, type Offer } from "@/lib/placement-offers";
import { CampusDrives } from "@/components/campus-drives";
import { acceptsApplications, initialDriveFilters } from "@/lib/drive-search";
import type { Acceptance } from "@/lib/placement-rules";
import { MyApplications } from "@/components/my-applications";
import { StudentSupport } from "@/components/student-support";
import { feedbackFields, type DriveFeedback } from "@/lib/drive-feedback";
import { NotificationCentre } from "@/components/notification-centre";
import { disableAlerts } from "@/lib/browser-alerts";
import { formatStageTime, type StudentApplication } from "@/lib/application-history";
import type { Suspension } from "@/lib/placement-suspensions";
import { supabase } from "@/lib/supabase";
import { getDashboardPath } from "@/lib/portal-access";
import { matchingEmbedding } from "@/lib/matching-embedding";
import { DocumentDownload, DocumentInput } from "@/components/student-document";
import type { StudentDrive as Job } from "@/components/drive-details";
import { ResumeImport } from "@/components/resume-import";
import { ProfessionalFields, ProfessionalSummary } from "@/components/professional-profile";
import { professionalFromForm, type ProfessionalProfile } from "@/lib/professional-profile";
import { ResumeGenerator } from "@/components/resume-generator";
import { AiUsefulness } from "@/components/ai-usefulness";
import { CareerGuidance } from "@/components/career-guidance";
import { AskRecruvia } from "@/components/ask-recruvia";
import { discardUnusedUploads, documentFields, uploadStudentDocument, type DocumentField, type StudentDocuments } from "@/lib/student-documents";
import { useDriveClock } from "@/lib/use-drive-clock";
import { applicationBlockReason } from "@/lib/drive-eligibility";
import { batchLabel } from "@/lib/placement-report";
import { useRouter } from "next/navigation";

const PortfolioEditor = dynamic(() => import("@/components/portfolio-editor"), { loading: PanelLoading });
const AlumniNetwork = dynamic(() => import("@/components/alumni-network"), { loading: PanelLoading });

interface StudentProfile extends StudentDocuments {
    professional: ProfessionalProfile | null;
    skills_embedding: string | null;
    id: string;
    email: string;
    full_name: string;
    usn: string;
    department: string;
    branch: string;
    phone_number: string;
    current_semester: number;
    graduation_year: number | null;
    expected_graduation_year: number | null;
    cgpa: number;
    active_backlogs: number;
    tenth_percentage: number | null;
    twelfth_percentage: number | null;
    extracted_skills_text: string | null;
    is_placed: boolean;
    has_pending_offer: boolean;
    current_offer_tier: string | null;
    is_blacklisted: boolean;
    academic_verified_at: string | null;
    correctionNote?: string;
}

// ─── Validation helpers ────────────────────────────────────────────
const VALIDATION = {
    fullName: {
        pattern: /^[A-Za-z\s]+$/,
        filter: (v: string) => v.replace(/[^A-Za-z\s]/g, ""),
        test: (v: string) => v.trim().length >= 2 && /^[A-Za-z\s]+$/.test(v),
        hint: "Only letters and spaces, at least 2 characters",
    },
    phone: {
        pattern: /^\d{10}$/,
        filter: (v: string) => v.replace(/\D/g, "").slice(0, 10),
        test: (v: string) => /^\d{10}$/.test(v),
        hint: "Exactly 10 digits",
    },
    usn: {
        // VTU format: e.g. 1MJ21IS001 — digit, 2 letters, 2 digits, 2 letters, 3 digits
        pattern: /^\d[A-Z]{2}\d{2}[A-Z]{2}\d{3}$/,
        filter: (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10),
        test: (v: string) => /^\d[A-Z]{2}\d{2}[A-Z]{2}\d{3}$/.test(v.toUpperCase()),
        hint: "VTU format, e.g. 1MJ21IS001",
    },
    cgpa: {
        test: (v: string) => {
            const n = parseFloat(v);
            return !isNaN(n) && n >= 0 && n <= 10;
        },
        hint: "0.00 – 10.00",
    },
    backlogs: {
        filter: (v: string) => v.replace(/\D/g, "").slice(0, 2),
        test: (v: string) => {
            const n = parseInt(v);
            return !isNaN(n) && n >= 0 && n <= 20;
        },
        hint: "0 – 20",
    },
    percentage: {
        test: (v: string) => {
            if (v === "") return true; // Allow draft saves. Supabase requires both marks when applying.
            const n = parseFloat(v);
            return !isNaN(n) && n >= 0 && n <= 100;
        },
        hint: "0.00 – 100.00",
    },
};

// Small inline error text component
function FieldError({ show, msg }: { show: boolean; msg: string }) {
    if (!show) return null;
    return <p className="mt-1 text-xs text-red-500">{msg}</p>;
}

async function loadProfileGaps(): Promise<string[] | null> {
    const { data, error } = await supabase.rpc("student_application_gaps");
    return !error && Array.isArray(data) && data.every(item => typeof item === "string") ? data : null;
}

export default function StudentDashboard() {
    const notify = useFeedback();
    const router = useRouter();
    const [fetching, setFetching] = useState(true);
    const [profileLoadError, setProfileLoadError] = useState(false);
    const sessionUser = useRef<string | null>(null);
    const [profile, setProfile] = useState<StudentProfile | null>(null);
    const [suspension, setSuspension] = useState<Suspension | null>(null);
    const route = usePortalRoute(!!profile && !fetching);
    const isEditing = route === "edit-profile" || route === "professional-details";
    const section = studentSection(route);
    function finishEditing() {
        if (!isEditing || location.hash !== "#" + route) return;
        if (typeof history.state?.rvFrom === "string") history.back();
        else visit("profile", true);
    }
    const [jobs, setJobs] = useState<Job[]>([]);
    const [offers, setOffers] = useState<Offer[]>([]);
    const [now, setNow] = useDriveClock([...jobs, ...offers.map(o => ({ deadline: o.expires_at }))]);
    const [driveFilters, setDriveFilters] = useState(initialDriveFilters);
    const [driveLoadError, setDriveLoadError] = useState(false);
    const [profileGaps, setProfileGaps] = useState<string[] | null>(null);
    const [decision, setDecision] = useState<{ id: string; accept: boolean } | null>(null);
    const [responding, setResponding] = useState(false);
    const [offerLoadError, setOfferLoadError] = useState(false);


    // Form States
    const [fullName, setFullName] = useState("");
    const [usn, setUsn] = useState("");
    const [phoneNumber, setPhoneNumber] = useState("");
    const [branch, setBranch] = useState("");
    const [semester, setSemester] = useState("");
    const savedBranch = profile?.branch || profile?.department;
    const programme = programmes.find(p => p.value === branch);
    const semesters = semesterCount(branch);
    const [cgpa, setCgpa] = useState("");
    const [activeBacklogs, setActiveBacklogs] = useState("0");
    const [skillsText, setSkillsText] = useState("");
    const [imported, setImported] = useState<{version:number; details:ProfessionalProfile} | null>(null);
    const [tenthPercentage, setTenthPercentage] = useState("");
    const [twelfthPercentage, setTwelfthPercentage] = useState("");

    const [loading, setLoading] = useState(false);

    // Track which fields have been touched (for showing errors only after interaction)
    const [touched, setTouched] = useState<Record<string, boolean>>({});
    const markTouched = (field: string) => setTouched((prev) => ({ ...prev, [field]: true }));

    // ─── Derived validation state (live) ───────────────────────────
    const errors = {
        fullName: !VALIDATION.fullName.test(fullName),
        phone: !VALIDATION.phone.test(phoneNumber),
        usn: !VALIDATION.usn.test(usn),
        branch: !branch.trim(),
        semester: !semester || Number(semester) > semesters,
        cgpa: !VALIDATION.cgpa.test(cgpa),
        backlogs: !VALIDATION.backlogs.test(activeBacklogs),
        tenth: !VALIDATION.percentage.test(tenthPercentage),
        twelfth: !VALIDATION.percentage.test(twelfthPercentage),
    };
    const hasErrors = Object.values(errors).some(Boolean);

    const [applications, setApplications] = useState<StudentApplication[] | null>(null);
    const [feedback, setFeedback] = useState<DriveFeedback[] | null>(null);
    const activityRequest = useRef(0);
    const refreshActivity = useCallback(async (studentId: string) => {
        const request = ++activityRequest.current;
        const [history, drives, offerResult, placement, reviews, hold] = await Promise.all([
            supabase.from("applications")
                .select(`id, job_id, status, applied_at, rules_version, accepted_rules, rules_accepted_at, interview_at, interview_end_at, interview_round, interview_location, interview_note, interviewer_name, interview_url,
                    application_events(id, kind, status, recorded_at, interview_at, interview_end_at, interview_round, interview_location, interview_note, interviewer_name)`)
                .eq("student_id", studentId).order("applied_at", { ascending: false }),
            supabase.rpc("student_campus_drives"),
            supabase.from("placement_offers")
                .select(offerFields)
                .eq("student_id", studentId).order("issued_at", { ascending: false }),
            supabase.from("students").select("is_placed, has_pending_offer, current_offer_tier, is_blacklisted").eq("id", studentId).single(),
            supabase.from("post_drive_feedback").select(feedbackFields),
            supabase.rpc("my_placement_suspension"),
        ]);
        if (activityRequest.current !== request || sessionUser.current !== studentId) return;
        setApplications(history.error ? null : history.data as StudentApplication[]);
        setFeedback(reviews.error ? null : reviews.data as DriveFeedback[]);
        setDriveLoadError(Boolean(drives.error));
        setJobs(drives.error ? [] : (drives.data ?? []) as Job[]);
        setOfferLoadError(Boolean(offerResult.error));
        setOffers((offerResult.data ?? []) as unknown as Offer[]);
        const current: Suspension | null = hold.error ? null : hold.data;
        setSuspension(current);
        // The status RPC can close an expired suspension during this same refresh.
        setProfile(prev => prev?.id === studentId ? {
            ...prev, ...placement.data,
            is_blacklisted: hold.error ? placement.data?.is_blacklisted ?? prev.is_blacklisted : Boolean(current),
        } : prev);
    }, []);

    useEffect(() => {
        if (!profile?.id || !suspension?.expires_at) return;
        const id = profile.id;
        const expiry = Date.parse(suspension.expires_at);
        // A browser clock running ahead cannot lift a server-side suspension.
        let timer: number;
        const check = () => {
            const delay = expiry - Date.now();
            if (delay <= 0) void refreshActivity(id);
            timer = window.setTimeout(check, delay <= 0 ? 30000 : Math.min(delay + 100, 2147483647));
        };
        check();
        return () => window.clearTimeout(timer);
    }, [suspension?.expires_at, profile?.id, refreshActivity]);

    // Release a due offer even between scheduled sweeps. Supabase checks its own clock.
    const overdue = offers.find(o => o.accepted_by_student === null && !o.expired_at && Date.parse(o.expires_at) <= now);
    useEffect(() => {
        const studentId = profile?.id;
        if (!studentId || !overdue?.id) return;
        let current = true;
        void supabase.rpc("refresh_my_offer_deadline").then(({ error }) => {
            if (!error && current && sessionUser.current === studentId) void refreshActivity(studentId);
        });
        return () => { current = false; };
    }, [overdue?.id, profile?.id, refreshActivity, now]);

    const resetForm = useCallback((studentData: StudentProfile | null) => {
        setFullName(studentData?.full_name || "");
        setUsn(studentData?.usn || "");
        setPhoneNumber(studentData?.phone_number || "");
        setBranch(studentData?.branch || studentData?.department || "");
        setSemester(studentData?.current_semester?.toString() || "");
        setCgpa(studentData?.cgpa?.toString() || "");
        setActiveBacklogs(studentData?.active_backlogs?.toString() || "0");
        setSkillsText(studentData?.extracted_skills_text || "");
        setImported(null);
        setTenthPercentage(studentData?.tenth_percentage?.toString() || "");
        setTwelfthPercentage(studentData?.twelfth_percentage?.toString() || "");
        setTouched({});
    }, []);

    const fetchStudentData = useCallback(async () => {
        activityRequest.current++;
        setFetching(true);
        const { data: authData } = await supabase.auth.getUser();

        if (!authData.user) {
            router.replace("/login");
            return;
        }

        const destination = await getDashboardPath(authData.user.id).catch(() => "/login");
        if (destination !== "/student") {
            router.replace(destination);
            return;
        }

        const { data: studentData, error: studentError } = await supabase.from("students")
            .select("*, professional:student_professional_profiles(projects, internships, certifications, achievements, languages, github_url, linkedin_url, portfolio_url)")
            .eq("id", authData.user.id).maybeSingle();

        setProfileLoadError(!!studentError);
        if (studentError) {
            setFetching(false);
            return;
        }

        const correction = studentData?.marks_review_id && !studentData.academic_verified_at
            ? await supabase.rpc("current_marks_review", { p_student_id: authData.user.id }) : null;
        if (sessionUser.current !== authData.user.id) return;
        setProfile(studentData ? { ...studentData, email: authData.user.email ?? "",
            correctionNote: correction?.error ? "Reload to see the TPO’s note." : correction?.data?.note } : null);
        resetForm(studentData);

        if (studentData) {
            const [gaps] = await Promise.all([loadProfileGaps(), refreshActivity(authData.user.id)]);
            setProfileGaps(gaps);
        }
        setFetching(false);
    }, [resetForm, router, refreshActivity]);

    useEffect(() => {
        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            (event, session) => {
                if (!session) {
                    sessionUser.current = null;
                    setSuspension(null);
                    setProfile(null);
                    router.replace("/login");
                    return;
                }
                if (event === "SIGNED_IN" && sessionUser.current === session.user.id) return;
                if (sessionUser.current !== session.user.id) {
                    setSuspension(null);
                    setProfile(null);
                    setFetching(true);
                    setDecision(null);
                    setTouched({});
                }
                sessionUser.current = session.user.id;
                if (event !== "TOKEN_REFRESHED") void fetchStudentData();
            }
        );
        return () => { subscription.unsubscribe(); };
    }, [router, fetchStudentData]);

    const handleLogout = async () => {
        await disableAlerts().catch(() => undefined);
        await supabase.auth.signOut();
        router.replace("/login");
    };

    const handleSaveProfile = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();

        // Mark all fields touched so any remaining errors become visible
        setTouched({ fullName: true, phone: true, usn: true, branch: true, semester: true, cgpa: true, backlogs: true, tenth: true, twelfth: true });

        if (hasErrors) {
            notify("Please fix the highlighted errors before saving.");
            return;
        }

        if (loading) return;
        const form = new FormData(e.currentTarget);
        const expected = String(form.get("expected_graduation_year") ?? "").trim();
        if (!profile?.graduation_year && !/^20\d{2}$/.test(expected)) {
            notify("Enter the four-digit year you expect to graduate, for example 2027.");
            return;
        }
        const uploaded: Partial<Record<DocumentField, string>> = {};
        const replaced: string[] = [];
        setLoading(true);
        try {
            const professional = professionalFromForm(form);
            const { data: authData } = await supabase.auth.getUser();
            if (!authData.user || (profile && profile.id !== authData.user.id)) {
                throw new Error("Your session changed. Sign in again before saving.");
            }
            for (const field of documentFields) {
                const file = form.get(field);
                if (!(file instanceof File) || !file.name) continue;
                uploaded[field] = await uploadStudentDocument(authData.user.id, field, file);
                const previous = profile?.[field];
                if (previous) replaced.push(previous);
            }
            const skills = skillsText.trim() || null;
            const rematch = skills !== (profile?.extracted_skills_text ?? null) || (skills && !profile?.skills_embedding);
            const embedding = rematch && skills ? await matchingEmbedding(skills) : null;

            const { error: upsertError } = await supabase.rpc("save_student_profile", {
                p_profile: {
                    id: authData.user.id,
                    full_name: fullName.trim(),
                    usn: usn.toUpperCase(),
                    department: branch,
                    branch,
                    phone_number: phoneNumber,
                    current_semester: parseInt(semester),
                    ...(!profile?.graduation_year ? { expected_graduation_year: Number(expected) } : {}),
                    cgpa: parseFloat(cgpa),
                    active_backlogs: parseInt(activeBacklogs),
                    tenth_percentage: tenthPercentage ? parseFloat(tenthPercentage) : null,
                    twelfth_percentage: twelfthPercentage ? parseFloat(twelfthPercentage) : null,
                    extracted_skills_text: skills,
                    ...(rematch ? { skills_embedding: embedding } : {}),
                    ...uploaded,
                },
                p_professional: professional,
            });

            if (upsertError) throw new Error(upsertError.message);
            await discardUnusedUploads(replaced);
            await fetchStudentData();
            finishEditing();
            window.scrollTo(0, 0);
            setTouched({});
            notify("Your profile has been saved.", "success");
        } catch (error) {
            await discardUnusedUploads(Object.values(uploaded));
            notify(error instanceof Error ? error.message : "Profile save failed. Please retry.");
            return;
        } finally {
            setLoading(false);
        }
    };

    const handleApply = async (job: Job, acceptance: Acceptance): Promise<"review" | void> => {
        if (!profile) return;
        const clickedAt = Date.now();
        if (!acceptsApplications(job, clickedAt)) {
            setNow(clickedAt);
            return notify("Applications closed");
        }
        const blockReason = applicationBlockReason(profile, job, profileGaps);
        if (blockReason) return notify(blockReason);

        const { data: applyData, error: applyError } = await supabase.from("applications").insert({
            job_id: job.id,
            student_id: profile.id,
            ...acceptance,
        }).select("id, match_score").single();

        if (applyError?.code === "PRA01" || applyError?.code === "PRA02") return "review";
        if (applyError?.code === "23505") {
            await refreshActivity(profile.id);
            notify("You have already applied to this drive.");
        } else if (applyError?.code === "PJD01") {
            setJobs(current => current.map(drive => drive.id === job.id ? { ...drive, is_active: false } : drive));
            notify("Applications closed");
        } else if (applyError?.code === "PLO01" || applyError?.code === "PSU01") {
            await fetchStudentData();
            notify(applyError.message);
        } else if (applyError?.code === "PPC01") {
            await fetchStudentData();
            notify("Your profile changed. Review the missing items before applying.");
        } else if (applyError?.code === "PJV01") {
            await fetchStudentData();
            notify("Your academic details need TPO verification before you can apply.");
        } else if (applyError?.code === "PJE01") {
            await fetchStudentData();
            notify("Your saved profile does not meet this drive’s current requirements. The dashboard has been refreshed.");
        } else if (applyError) {
            notify("Failed to apply: " + applyError.message);
        } else if (applyData) {
            setJobs(current => current.map(drive => drive.id === job.id ? { ...drive, application_status: "applied" } : drive));
            void refreshActivity(profile.id);
            notify(applyData.match_score == null ? "Applied successfully. Match unavailable." : "Applied successfully!", "success");
        }
    };

    const handleOfferResponse = async (offerId: string, accept: boolean) => {
        if (responding) return;
        setDecision(null);
        setResponding(true);
        try {
            const { error } = await supabase.rpc("respond_to_placement_offer", {
                p_offer_id: offerId, p_accept: accept,
            });
            await fetchStudentData();
            if (error) return notify(error.message);
            notify(accept ? "Offer accepted. Your placement is confirmed." : "Offer declined. The offer lock has been released.", "success");
        } catch {
            notify("Could not confirm the decision. Refresh your offers to check the result.");
        } finally {
            setResponding(false);
        }
    };

    // ─── Shared input styling ──────────────────────────────────────
    const inputBase = "mt-1 block w-full rounded-md px-3 py-2 text-gray-900 border";
    const inputOk = `${inputBase} border-gray-300 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500`;
    const inputErr = `${inputBase} border-red-400 bg-red-50 focus:border-red-500 focus:ring-1 focus:ring-red-500`;

    if (fetching) return <DashboardLoading/>;

    if (profileLoadError) return (
        <div role="alert" className="mx-auto my-16 max-w-md rounded-xl border bg-white p-6 text-slate-900">
            Couldn’t load your saved profile. <button className="font-semibold text-indigo-700 underline" onClick={fetchStudentData}>Retry</button>
        </div>
    );

    // --- VIEW 1: ACTIVE DASHBOARD ---
    if (profile && !isEditing) {
        const edit = () => visit("edit-profile");
        const drives = (id?: string, eligible=false) => {
            setDriveFilters({...initialDriveFilters,status:eligible?"eligible":"all"});
            visit(id ? "drive-"+id : "campus-drives");
        };
        return <AiLanguageProvider key={profile.id} studentId={profile.id}>
        <ProgrammeContext.Provider value={learningContext(programmes, profile.branch, profile.department)}>
        <PortalFrame agentDock role="Student Portal" name={profile.full_name} detail={profile.usn}
            active={section} items={studentNav} select={key => visit(key === "overview" ? "" : key)} logout={handleLogout}
            actions={<>
                <AskRecruvia key={"ask-" + profile.id} student={profile} jobs={jobs} gaps={profileGaps} now={now}
                    applications={applications} offers={offerLoadError ? null : offers} driveError={driveLoadError}
                    drives={drives} refresh={refreshActivity} />
                <NotificationCentre key={profile.id} studentId={profile.id} jobs={jobs} refresh={refreshActivity}
                    onRevealDrive={() => setDriveFilters(initialDriveFilters)} />
            </>}>
            <div className="rv-page rv-student">
                {decision && <OfferConfirmation accept={decision.accept}
                    cancel={() => setDecision(null)}
                    confirm={() => void handleOfferResponse(decision.id, decision.accept)} />}
                {section==="overview" && <StudentHome profile={profile} jobs={jobs} now={now} gaps={profileGaps} failure={driveLoadError}
                    applications={applications} offerCount={offerLoadError?null:offers.length} edit={edit} drives={drives}/>}
                    {profile.is_blacklisted && <section aria-label="Placement suspension" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
                        <h2 className="text-lg font-bold">Placement eligibility suspended</h2>
                        {suspension && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{suspension.reason}</p>}
                        <p>New applications and offers are paused. Existing applications, interviews and issued offers remain in place.</p>
                        <p className="font-semibold">{!suspension ? "Check your notifications or contact the placement office." :
                            suspension.expires_at ? "Scheduled end · " + formatStageTime(suspension.expires_at) :
                                "Only the placement office can lift this suspension."}</p>
                    </section>}
                    {offerLoadError && (
                        <p role="alert" className="text-red-700">Offers could not load. <button className="underline" onClick={fetchStudentData}>Retry</button></p>
                    )}
                    {profile.has_pending_offer && (
                        <p className="rounded-lg bg-amber-50 p-4 text-amber-950">New applications are paused while your offer is pending. Declining or letting the deadline pass releases the lock. Accepting closes all further applications, including higher tiers.</p>
                    )}
                {(section==="my-applications"||section==="overview") && <>
                    {offers.length > 0 && (
                        <section id="official-offers" aria-label="Offer history" className="space-y-4">
                            <h2 className="text-xl font-bold text-gray-900">Official job offers</h2>
                            {offers.map(offer => <OfferCard key={offer.id} offer={offer} now={now}
                                responding={responding} onRespond={(id, accept) => setDecision({ id, accept })} />)}
                        </section>
                    )}
                </>}
                {section==="overview" && <AiUsefulness key={profile.id}/>}
                {section==="portfolio" && <PortfolioEditor profile={profile} key={profile.id}/>}
                {section==="alumni" && <AlumniNetwork key={profile.id}/>}
                {section==="profile" && <>
                    <div className="rv-page-title"><div><h2>My profile</h2><p>{profile.full_name} · {profile.usn}</p></div>
                    <button type="button" className="rv-primary" onClick={edit}><PencilLine size={16}/> Edit Profile</button></div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between">
                            <div>
                                <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Contact & Identity</h3>
                                <p className="text-lg font-bold text-gray-900">{profile.phone_number || "No phone number"}</p>
                                <p className="text-sm font-medium text-gray-500 mt-1">{profile.usn}</p>
                                <span className="inline-block mt-3 bg-indigo-50 text-indigo-700 text-xs px-2.5 py-1 rounded-md font-semibold">{profile.branch || profile.department}</span>
                            </div>
                            {profile.extracted_skills_text && (
                                <div className="mt-4 pt-3 border-t border-gray-100">
                                    <p className="text-xs font-bold text-slate-600 uppercase mb-1">Skills</p>
                                    <p className="text-xs text-gray-700 line-clamp-2">{profile.extracted_skills_text}</p>
                                </div>
                            )}
                        </div>

                        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
                            <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Academic Standing</h3>
                            <p className="text-lg font-bold text-gray-900">CGPA: {profile.cgpa}</p>
                            <p className="mt-1 text-sm font-medium text-slate-700">
                                {profile.graduation_year ? batchLabel(profile.graduation_year) + " · Graduating in " + profile.graduation_year
                                    : profile.expected_graduation_year ? "Expected " + batchLabel(profile.expected_graduation_year) + " · Awaiting TPO confirmation"
                                    : "Graduation batch awaiting TPO assignment"}
                            </p>
                            <p className={`text-sm font-semibold mt-1 ${profile.active_backlogs > 0 ? "text-red-600" : "text-green-600"}`}>Active Backlogs: {profile.active_backlogs}</p>
                            <p className="mt-3 text-sm font-semibold">{profile.academic_verified_at ? "Academics verified by TPO" : "Awaiting TPO verification"}</p>
                            {profile.correctionNote && <div className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                                <p className="font-bold">Correction requested by TPO</p>
                                <p className="break-words">{profile.correctionNote}</p>
                                <p className="mt-1">Edit your profile and save the corrected marks or PDF for review.</p>
                            </div>}
                            {!profile.academic_verified_at && (
                                <button type="button" onClick={fetchStudentData} className="mt-1 text-sm font-semibold text-indigo-700 underline">Check verification status</button>
                            )}
                        </div>

                        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between">
                            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4">Private documents</h3>
                            <ResumeGenerator key={profile.id} profile={profile} onSaved={async path => {
                                setProfile(current => current?.id === profile.id ? { ...current, resume_url: path } : current);
                                setProfileGaps(await loadProfileGaps());
                            }} />
                            <div className="mt-4 pt-3 border-t border-gray-100 space-y-2">
                                {documentFields.map(field => <DocumentDownload key={field} field={field} path={profile[field]} />)}
                                {!documentFields.some(field => profile[field]) && (
                                    <p className="text-sm text-gray-500">Add PDFs in Edit Profile.</p>
                                )}
                            </div>
                        </div>
                    </div>
                    <ProfessionalSummary value={profile.professional} onEdit={() => visit("professional-details")} />
                    <button type="button" className="rv-link justify-self-start font-semibold text-indigo-700" onClick={()=>visit("portfolio")}>Manage portfolio and recruiter access →</button>
                </>}
                {section==="placement-support" && (
                    <StudentSupport key={"support-" + profile.id} studentId={profile.id} jobs={jobs}
                        profileSkills={profile.extracted_skills_text ?? ""} edit={edit}
                        reveal={() => setDriveFilters(initialDriveFilters)} />
                )}
                {section==="career" && (
                    <CareerGuidance key={"career-" + profile.id} studentId={profile.id} editProfile={edit} />
                )}
                {(section==="profile"||section==="campus-drives"|| (section==="overview" && (profileGaps===null || profileGaps.length>0 || !profile.academic_verified_at))) && <>
                    {profileGaps === null ? (
                        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
                            We couldn’t check your profile. Applications are paused.{" "}
                            <button type="button" className="font-semibold underline" onClick={fetchStudentData}>Retry profile check</button>
                        </p>
                    ) : profileGaps.length > 0 ? (
                        <section aria-labelledby="application-checklist" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h2 id="application-checklist" className="text-lg font-bold">Complete your profile to apply</h2>
                                <button type="button" onClick={edit}
                                    className="rounded-lg bg-amber-950 px-4 py-2 text-sm font-semibold text-white">Update profile</button>
                            </div>
                            <p className="mt-1 text-sm">Add or correct these items. You can still browse drives and track existing applications.</p>
                            <ul className="mt-3 grid list-inside list-disc gap-x-4 gap-y-1 text-sm font-medium sm:grid-cols-2 lg:grid-cols-3">
                                {profileGaps.map(item => <li key={item}>{item}</li>)}
                            </ul>
                            {profileGaps.includes("Résumé") && (
                                <p className="mt-3 text-sm">For your résumé, upload a PDF or choose <strong>Generate résumé</strong> under Private documents and save it for applications.</p>
                            )}
                        </section>
                    ) : (section === "profile" || !profile.academic_verified_at) && (
                        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-900">
                            Academic details and all four PDFs are on file. {profile.academic_verified_at
                                ? "Check the eligibility criteria under Campus Drives."
                                : "TPO verification is still required before you can apply."}
                        </p>
                    )}
                </>}
                <div hidden={section!=="my-applications"} className="rv-apps">
                    <MyApplications key={profile.id} studentId={profile.id} applications={applications} feedback={feedback}
                        jobs={jobs} refresh={refreshActivity} />
                </div>
                {section==="campus-drives" && <>
                    {driveLoadError ? (
                        <p role="alert" className="rounded-xl border border-red-200 bg-white p-5 text-red-700">
                            Campus drives could not load. <button className="font-semibold underline" onClick={fetchStudentData}>Retry</button>
                        </p>
                    ) : jobs.length === 0 ? (
                    <Empty icon={BriefcaseBusiness} title="No campus drives yet">New drives will appear here when the placement office publishes them.</Empty>
                    ) : (
                        <CampusDrives key={"drives-" + profile.id} jobs={jobs} profile={profile} gaps={profileGaps} now={now}
                            filters={driveFilters} onChange={setDriveFilters} onApply={handleApply} onEditProfile={edit} />
                    )}
                </>}
            </div>
            <AgentBar key={profile.id} profile={profile} jobs={jobs} applications={applications} edit={edit}/>
        </PortalFrame>
        </ProgrammeContext.Provider>
        </AiLanguageProvider>;
    }

    // --- VIEW 2: PROFILE FORM (with validation) ---
    return (
        <main id="workspace" tabIndex={-1} className="rv-setup min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mx-auto bg-white rounded-2xl shadow-xl p-4 sm:p-8 border border-gray-100">
                <div className="text-center mb-8 flex justify-between items-center pb-4 border-b">
                    <div>
                        <h2 className="text-2xl font-bold text-gray-900">{profile ? "Update Your Profile" : "Complete Your Profile"}</h2>
                        <p className="text-gray-500 mt-1 text-left text-sm">Your TPO verifies your CGPA, active backlogs and branch against your college record. Changing these details or your USN requires a new review.</p>
                    </div>
                    {profile && <button disabled={loading} onClick={() => { resetForm(profile); finishEditing(); }} className="text-sm font-medium text-gray-500 hover:text-gray-900 bg-gray-100 px-4 py-2 rounded-md">Cancel</button>}
                </div>

                <ResumeImport owner={profile?.id} path={profile?.resume_url} saving={loading} apply={draft => {
                    setFullName(draft.fullName);
                    setPhoneNumber(draft.phone);
                    setSkillsText(draft.skills);
                    setImported(prev => ({ version: (prev?.version ?? 0) + 1, details: draft.professional }));
                }}/>
                <form id="student-edit" onSubmit={handleSaveProfile} className="space-y-8" noValidate>

                    {/* ── Section 1: Personal & Contact ── */}
                    <div>
                        <h3 className="text-lg font-semibold text-gray-900 mb-4">1. Personal & Contact Info</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">

                            {/* Full Name */}
                            <div>
                                <label className="block text-sm font-medium text-gray-700">Full Name</label>
                                <input
                                    type="text"
                                    required
                                    name="fullName" value={fullName}
                                    onChange={(e) => setFullName(VALIDATION.fullName.filter(e.target.value))}
                                    onBlur={() => markTouched("fullName")}
                                    placeholder="e.g. Pranav Kumar"
                                    className={touched.fullName && errors.fullName ? inputErr : inputOk}
                                />
                                <FieldError show={!!touched.fullName && errors.fullName} msg={VALIDATION.fullName.hint} />
                            </div>

                            {/* Phone Number */}
                            <div>
                                <label className="block text-sm font-medium text-gray-700">Phone Number</label>
                                <input
                                    type="tel"
                                    required
                                    name="phone" value={phoneNumber}
                                    onChange={(e) => setPhoneNumber(VALIDATION.phone.filter(e.target.value))}
                                    onBlur={() => markTouched("phone")}
                                    placeholder="e.g. 9876543210"
                                    maxLength={10}
                                    className={touched.phone && errors.phone ? inputErr : inputOk}
                                />
                                <p className="mt-1 text-xs text-gray-400">{phoneNumber.length}/10 digits</p>
                                <FieldError show={!!touched.phone && errors.phone} msg={VALIDATION.phone.hint} />
                            </div>
                        </div>
                    </div>

                    {/* ── Section 2: Academic Standing & Skills ── */}
                    <div>
                        <h3 className="text-lg font-semibold text-gray-900 mb-4">2. Academic Standing & Skills</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">

                            {/* USN */}
                            <div>
                                <label className="block text-sm font-medium text-gray-700">USN</label>
                                <input
                                    type="text"
                                    required
                                    value={usn}
                                    onChange={(e) => setUsn(VALIDATION.usn.filter(e.target.value))}
                                    onBlur={() => markTouched("usn")}
                                    placeholder="e.g. 1MJ21IS001"
                                    maxLength={10}
                                    className={touched.usn && errors.usn ? inputErr : inputOk}
                                />
                                <FieldError show={!!touched.usn && errors.usn} msg={VALIDATION.usn.hint} />
                            </div>

                            <div className="min-w-0">
                                <label htmlFor="student-branch" className="block text-sm font-medium text-gray-700">Branch / Department</label>
                                <select id="student-branch" required value={branch}
                                    aria-describedby={programme ? "programme-name" : undefined}
                                    onBlur={() => markTouched("branch")}
                                    onChange={e => {
                                        const next = e.target.value;
                                        setBranch(next);
                                        if (Number(semester) > semesterCount(next)) {
                                            setSemester("");
                                            markTouched("semester");
                                        }
                                    }} className={touched.branch && errors.branch ? inputErr : inputOk}>
                                    <option value="" disabled>Select a programme</option>
                                    {savedBranch && !programmes.some(p => p.value === savedBranch) &&
                                        <option value={savedBranch}>Saved · {savedBranch}</option>}
                                    {programmeGroups.map(group => <optgroup key={group.name} label={group.name}>
                                        {group.programmes.map(p => <option key={p.value} value={p.value} title={p.label ?? p.value}>
                                            {p.short}
                                        </option>)}
                                    </optgroup>)}
                                </select>
                                {programme && <p id="programme-name" className="mt-1 text-xs leading-5 text-slate-600">
                                    {programme.label ?? programme.value}
                                </p>}
                                <FieldError show={!!touched.branch && errors.branch} msg="Choose your programme." />
                            </div>

                            <div className="min-w-0">
                                <label htmlFor="student-semester" className="block text-sm font-medium text-gray-700">Current Semester</label>
                                <select id="student-semester" required value={errors.semester ? "" : semester}
                                    onBlur={() => markTouched("semester")} onChange={e => setSemester(e.target.value)}
                                    className={touched.semester && errors.semester ? inputErr : inputOk}>
                                    <option value="" disabled>Select a semester</option>
                                    {["1st","2nd","3rd","4th","5th","6th","7th","8th"].slice(0, semesters).map((label, index) =>
                                        <option key={label} value={index + 1}>{label} Semester</option>)}
                                </select>
                                <FieldError show={!!touched.semester && errors.semester} msg="Choose a semester for this programme." />
                            </div>

                            <div>
                                {profile?.graduation_year ? <>
                                    <p className="text-sm font-medium text-gray-700">Graduating batch</p>
                                    <p className="mt-2 font-semibold text-indigo-800">{batchLabel(profile.graduation_year)} · {profile.graduation_year}</p>
                                    <p className="mt-1 text-xs text-gray-600">Assigned by the TPO. Contact the placement office for corrections.</p>
                                </> : <>
                                    <label htmlFor="expected-year" className="block text-sm font-medium text-gray-700">Expected graduation year</label>
                                    <input id="expected-year" required name="expected_graduation_year" inputMode="numeric" maxLength={4}
                                        defaultValue={profile?.expected_graduation_year ?? ""} placeholder="e.g. 2027" className={inputOk} />
                                    <p className="mt-1 text-xs text-gray-600">Enter the year you expect to graduate. Your TPO confirms the official batch.</p>
                                </>}
                            </div>

                            {/* CGPA */}
                            <div>
                                <label className="block text-sm font-medium text-gray-700">Current CGPA</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    max="10"
                                    required
                                    value={cgpa}
                                    onChange={(e) => setCgpa(e.target.value)}
                                    onBlur={() => markTouched("cgpa")}
                                    placeholder="e.g. 8.45"
                                    className={touched.cgpa && errors.cgpa ? inputErr : inputOk}
                                />
                                <FieldError show={!!touched.cgpa && errors.cgpa} msg={VALIDATION.cgpa.hint} />
                            </div>

                            {/* Active Backlogs */}
                            <div>
                                <label className="block text-sm font-medium text-gray-700">Active Backlogs</label>
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    required
                                    value={activeBacklogs}
                                    onChange={(e) => setActiveBacklogs(VALIDATION.backlogs.filter(e.target.value))}
                                    onBlur={() => markTouched("backlogs")}
                                    placeholder="e.g. 0"
                                    maxLength={2}
                                    className={touched.backlogs && errors.backlogs ? inputErr : inputOk}
                                />
                                <FieldError show={!!touched.backlogs && errors.backlogs} msg={VALIDATION.backlogs.hint} />
                            </div>
                        </div>

                        {/* Skills */}
                        <div className="mt-5 bg-indigo-50 p-4 rounded-xl border border-indigo-100">
                            <label className="block text-sm font-bold text-indigo-900 mb-1">Skills for placement matching</label>
                            <p className="text-xs text-indigo-600 mb-3">Separate skills with commas. Recruiters can search these skills when you apply.</p>
                            <input
                                type="text"
                                placeholder="e.g. Excel, AutoCAD, sales forecasting, Python"
                                name="skills" value={skillsText}
                                onChange={(e) => setSkillsText(e.target.value)}
                                className="block w-full rounded-md border border-indigo-300 px-3 py-2 text-gray-900 shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                            />
                        </div>
                    </div>

                    {/* ── Section 3: Documents ── */}
                    <div>
                        <h3 className="text-lg font-semibold text-gray-900 mb-2">3. Historical Academics & Documents</h3>
                        <p className="mb-2 text-sm font-medium text-indigo-800">
                            To apply, enter both school percentages and save your résumé above plus the three academic PDFs below. You can save your progress and return later.
                        </p>
                        <p className="mb-4 text-sm text-gray-600">Each PDF can be up to 5 MB. Combine your degree marks cards into one PDF. You can also generate a résumé after saving your profile. Approved recruiters for your applications can view your résumé. Approved TPOs can scan and review your marks cards. Changing school percentages or replacing a marks card requires a new review.</p>
                        <div className="space-y-4">

                            {/* 10th */}
                            <div className="bg-gray-50 p-5 rounded-xl border border-gray-200">
                                <div className="flex justify-between items-end mb-3">
                                    <label className="block text-sm font-bold text-gray-700">10th Marks Card</label>
                                    <div>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            max="100"
                                            aria-label="Class 10 percentage"
                                            value={tenthPercentage}
                                            onChange={(e) => setTenthPercentage(e.target.value)}
                                            onBlur={() => markTouched("tenth")}
                                            placeholder="%"
                                            className={`w-24 rounded-md px-2 py-1 text-sm text-gray-900 border ${touched.tenth && errors.tenth ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                                        />
                                        <FieldError show={!!touched.tenth && errors.tenth} msg={VALIDATION.percentage.hint} />
                                    </div>
                                </div>
                                <DocumentInput field="tenth_marks_url" path={profile?.tenth_marks_url ?? null} disabled={loading} />
                            </div>

                            {/* 12th */}
                            <div className="bg-gray-50 p-5 rounded-xl border border-gray-200">
                                <div className="flex justify-between items-end mb-3">
                                    <label className="block text-sm font-bold text-gray-700">12th Marks Card</label>
                                    <div>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            max="100"
                                            aria-label="Class 12 percentage"
                                            value={twelfthPercentage}
                                            onChange={(e) => setTwelfthPercentage(e.target.value)}
                                            onBlur={() => markTouched("twelfth")}
                                            placeholder="%"
                                            className={`w-24 rounded-md px-2 py-1 text-sm text-gray-900 border ${touched.twelfth && errors.twelfth ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                                        />
                                        <FieldError show={!!touched.twelfth && errors.twelfth} msg={VALIDATION.percentage.hint} />
                                    </div>
                                </div>
                                <DocumentInput field="twelfth_marks_url" path={profile?.twelfth_marks_url ?? null} disabled={loading} />
                            </div>

                            {/* Degree */}
                            <div className="bg-gray-50 p-5 rounded-xl border border-gray-200">
                                <label className="block text-sm font-bold text-gray-700 mb-3">Degree Marks Cards</label>
                                <DocumentInput field="degree_marks_url" path={profile?.degree_marks_url ?? null} disabled={loading} />
                            </div>

                        </div>
                    </div>

                    <ProfessionalFields key={imported?.version ?? 0} value={imported?.details ?? profile?.professional} />

                    {/* Submit */}
                    <button
                        type="submit"
                        disabled={loading}
                        className={`w-full font-bold py-3.5 px-4 rounded-lg transition ${
                            hasErrors
                                ? "bg-gray-300 text-gray-500 cursor-not-allowed"
                                : "bg-indigo-600 hover:bg-indigo-700 text-white disabled:bg-indigo-400"
                        }`}
                    >
                        {loading ? "Saving profile…" : "Save profile"}
                    </button>
                </form>
            </div>
        </main>
    );
}
