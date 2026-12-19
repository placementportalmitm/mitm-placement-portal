import { descriptionSections } from "@/lib/job-description";

export type StudentDrive = {
    id: string;
    company_name: string | null;
    company_website: string | null;
    title: string;
    description: string | null;
    location: string | null;
    ctc_lpa: number;
    tier: string;
    required_skills: string[] | null;
    min_cgpa: number;
    max_backlogs_allowed: number;
    allowed_departments: string[] | null;
    deadline: string;
    is_active: boolean;
    cancelled_at: string | null;
    cancellation_reason: string | null;
    application_status: string | null;
};

const deadlineFormat = new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata", timeZoneName: "short",
});

function websiteLink(value: string | null) {
    if (!value) return null;
    try {
        const url = new URL(value);
        if (url.username || url.password || !["https:", "http:"].includes(url.protocol)) return null;
        return url.href;
    } catch {
        return null;
    }
}

function cleanList(values: string[] | null) {
    return [...new Set((values ?? []).map(value => value?.trim()).filter(Boolean))];
}

export function DriveDetails({ job, closed, bookmark }: { job: StudentDrive; closed: boolean; bookmark: React.ReactNode }) {
    const website = websiteLink(job.company_website);
    const skills = cleanList(job.required_skills);
    const branches = cleanList(job.allowed_departments);
    const deadline = Date.parse(job.deadline);
    const company = job.company_name?.trim() || "Company not listed";
    const { overview, responsibilities } = descriptionSections(job.description?.trim() ?? "");
    const heading = "text-sm font-semibold text-slate-900";

    return (
        <div className="flex-1 space-y-5 text-sm text-slate-700 [overflow-wrap:anywhere]">
            <header>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    {website ? (
                        <a className="font-semibold text-indigo-700 hover:underline" href={website}
                            target="_blank" rel="noopener noreferrer">
                            {company} <span aria-hidden="true">↗</span><span className="sr-only"> (company website, opens in a new tab)</span>
                        </a>
                    ) : <p className="font-semibold text-indigo-700">{company}</p>}
                    <div className="flex items-center gap-2">
                        <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold uppercase text-indigo-700">{job.tier}</span>
                        {bookmark}
                    </div>
                </div>
                <h3 className="mt-2 text-xl font-bold text-slate-900">{job.title}</h3>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <p><span className="sr-only">Location </span>{job.location?.trim() || "Location not specified"}</p>
                    <p className="font-semibold text-slate-900">{job.ctc_lpa != null ? `₹${job.ctc_lpa} LPA` : "CTC not specified"}</p>
                </div>
                {job.cancelled_at ? <p className="mt-2 rounded-lg bg-rose-50 p-3 text-rose-900">
                    <strong>Drive cancelled</strong> · {job.cancellation_reason}
                </p> : !job.is_active ? <p className="mt-1 text-slate-600">Applications closed early</p> :
                <p className="mt-1 text-slate-600">
                    {closed ? "Deadline" : "Apply by"}{" "}
                    {Number.isFinite(deadline) ? <time dateTime={job.deadline}>{deadlineFormat.format(deadline)}</time> : "unavailable"}
                    {closed && job.application_status && <span className="font-medium"> · Applications closed</span>}
                </p>}
            </header>
            <section className="border-t border-slate-200 pt-4">
                <h4 className={heading}>Job description</h4>
                <p className="mt-1.5 whitespace-pre-wrap leading-6">{overview || "No description provided."}</p>
            </section>
            {!!responsibilities.length && <section>
                <h4 className={heading}>Responsibilities</h4>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 leading-6">
                    {responsibilities.map((line, index) => <li key={index}>{line}</li>)}
                </ul>
            </section>}
            <section>
                <h4 className={heading}>Required skills</h4>
                {skills.length ? (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                        {skills.map(skill => (
                            <li key={skill} className="max-w-full rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium">{skill}</li>
                        ))}
                    </ul>
                ) : <p className="mt-1">No skills listed.</p>}
            </section>
            <section className="rounded-xl bg-indigo-50/60 p-4">
                <h4 className={heading}>Eligibility criteria</h4>
                <dl className="mt-2 grid grid-cols-2 gap-3">
                    <div>
                        <dt className="text-xs text-slate-600">Minimum CGPA</dt>
                        <dd className="mt-0.5 font-semibold">{job.min_cgpa ?? "Not specified"}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-slate-600">Maximum active backlogs</dt>
                        <dd className="mt-0.5 font-semibold">{job.max_backlogs_allowed ?? "Not specified"}</dd>
                    </div>
                    <div className="col-span-2">
                        <dt className="text-xs text-slate-600">Eligible branches</dt>
                        <dd className="mt-1 leading-5">{branches.length ? branches.join(" · ") : "No eligible branches listed."}</dd>
                    </div>
                </dl>
            </section>
        </div>
    );
}
