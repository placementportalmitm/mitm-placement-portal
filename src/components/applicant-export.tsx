import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { branchOf, type Application, type ApplicantFilters } from "@/lib/applicant-search";
import { stageNames } from "@/lib/application-history";
import { compareSkills, parseSkills } from "@/lib/skill-matching";
import type { ApplicantRecord } from "@/lib/applicant-workbook";

type Props = {
    job: { id: string; title: string; required_skills: string[] };
    rows: Application[];
    total: number;
    filters: ApplicantFilters;
    disabled: boolean;
};

class ExportError extends Error {}

const changed = "The list changed or you no longer have access. Refresh applicants before exporting again.";

async function readRecords(job: Props["job"], rows: Application[], signal: AbortSignal) {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) throw new ExportError("Please sign in again to export applicants.");

    const records: ApplicantRecord[] = [];
    // Limit URL length. Re-read only the matching IDs under the current session's
    // application and student policies, with an explicit drive ownership check.
    const chunk = 75;
    for (let i = 0; i < rows.length; i += chunk) {
        signal.throwIfAborted();
        const subset = rows.slice(i, i + chunk);
        const { data, error } = await supabase.from("applications")
            .select(`id, status, updated_at, match_score, drive:jobs!inner(recruiter_id),
                student:students(id,full_name,usn,branch,department,cgpa,active_backlogs,current_semester,
                    tenth_percentage,twelfth_percentage,academic_verified_at,extracted_skills_text)`)
            .eq("job_id", job.id).eq("drive.recruiter_id", user.id)
            .in("id", subset.map(row => row.id)).abortSignal(signal);
        if (error) throw error;
        const current = new Map(data.map(item => [item.id, item]));
        // Preserve the dashboard's ranking, even if Postgres returns a different order.
        for (const previous of subset) {
            const latest = current.get(previous.id);
            const student = latest?.student as unknown as (NonNullable<Application["student"]> & {
                current_semester: number | null; tenth_percentage: number | null; twelfth_percentage: number | null;
            }) | null;
            const before = previous.student;
            if (!latest || !student || !before || student.id !== before.id ||
                latest.status !== previous.status || latest.updated_at !== previous.updated_at ||
                latest.match_score !== previous.match_score || student.full_name !== before.full_name ||
                student.usn !== before.usn || student.cgpa !== before.cgpa || student.branch !== before.branch ||
                student.department !== before.department || student.extracted_skills_text !== before.extracted_skills_text) {
                throw new ExportError(changed);
            }
            const listed = student.extracted_skills_text ?? "";
            const { matched, missing } = compareSkills(job.required_skills ?? [], listed);
            records.push({
                name: student.full_name, usn: student.usn, branch: branchOf(previous),
                stage: latest.status === "rejected" ? "Rejected" : stageNames[latest.status] ?? latest.status,
                score: latest.match_score, cgpa: student.cgpa, backlogs: student.active_backlogs,
                semester: student.current_semester, tenth: student.tenth_percentage, twelfth: student.twelfth_percentage,
                verified: Boolean(student.academic_verified_at), matched: matched.join(", "),
                missing: missing.join(", "), skills: parseSkills(listed).join(", "),
            });
        }
    }
    return records;
}

export function ApplicantExport({ job, rows, total, filters, disabled }: Props) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const request = useRef<AbortController | null>(null);

    useEffect(() => {
        return () => request.current?.abort();
    }, [job.id, filters]);

    async function download() {
        if (disabled || !rows.length || request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setMessage("");
        try {
            const [{ applicantWorkbook }, records] = await Promise.all([
                import("@/lib/applicant-workbook"), readRecords(job, rows, controller.signal),
            ]);
            controller.signal.throwIfAborted();
            const { blob, filename } = await applicantWorkbook(records, job.title, total, new Date());
            controller.signal.throwIfAborted();
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) {
            if (!controller.signal.aborted) {
                setMessage(error instanceof ExportError ? error.message : "Could not export applicants. Check your connection and try again.");
            }
        } finally {
            request.current = null;
            setBusy(false);
        }
    }

    return (
        <div className="space-y-1">
            <button type="button" disabled={disabled || !rows.length || busy} onClick={download}
                aria-describedby="excel-scope" aria-busy={busy}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50">
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
                </svg>
                {busy ? "Preparing Excel…" : "Export Excel (" + rows.length + ")"}
            </button>
            <p id="excel-scope" className="text-xs text-slate-600">Includes all filtered applicants across pages.</p>
            {message && <p role="alert" className="max-w-sm text-xs text-red-800">{message}</p>}
        </div>
    );
}
