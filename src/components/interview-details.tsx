import { meetingLink, type Interview } from "@/lib/application-history";

const field = "mt-1 block min-w-0 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal";

export function InterviewFields({ current }: { current?: Interview }) {
    const legacy = meetingLink(current?.interview_location ?? null);
    return <>
        <label className="block">Interviewer or panel
            <input className={field} name="interviewer" required maxLength={100} placeholder="e.g. Priya Rao or Panel A"
                defaultValue={current?.interviewer_name ?? ""} />
        </label>
        <label className="block">Venue
            <input className={field} name="location" maxLength={500} placeholder="Room or building for an in-person interview"
                defaultValue={legacy || current?.interview_location === "Online" ? "" : current?.interview_location ?? ""} />
        </label>
        <label className="block">Meeting link
            <input className={field} name="url" type="url" maxLength={500} placeholder="https://" defaultValue={current?.interview_url ?? legacy ?? ""} />
            <span className="mt-1 block text-xs text-slate-600">Enter a venue, an HTTPS meeting link, or both.</span>
        </label>
        <label className="block">Instructions for the student (optional)
            <textarea className={field} rows={2} name="note" maxLength={1000} defaultValue={current?.interview_note ?? ""} />
        </label>
    </>;
}

export function readInterviewFields(fields: FormData) {
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const round = text("round"), interviewer = text("interviewer"), url = text("url"), location = text("location");
    if (!round || !interviewer) return "Enter the round and interviewer or panel.";
    if (!location && !url) return "Enter the venue or a meeting link.";
    if (url && !meetingLink(url)) return "Enter a valid HTTPS meeting link without embedded credentials.";
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(location)) return "Put the online address in the meeting link field.";
    return {
        interview_round: round, interviewer_name: interviewer, interview_url: url || null,
        interview_location: location || "Online", interview_note: text("note") || null,
    };
}

export function InterviewDetails({ interview }: { interview: Interview }) {
    const legacy = meetingLink(interview.interview_location);
    const url = meetingLink(interview.interview_url) ?? legacy;
    return <div className="space-y-1 [overflow-wrap:anywhere]">
        {interview.interviewer_name && <p>Interviewer · {interview.interviewer_name}</p>}
        {!legacy && interview.interview_location && <p>{interview.interview_location}</p>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex flex-wrap items-center gap-1 font-semibold text-indigo-700 underline">
            Join meeting ↗ <span className="text-xs font-normal">({new URL(url).hostname})</span>
        </a>}
    </div>;
}
