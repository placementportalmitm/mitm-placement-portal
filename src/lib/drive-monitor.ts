import type { ReportTable } from "./placement-report";

export const attendanceRounds = [
    ["checkin", "Drive check-in"], ["aptitude", "Aptitude"], ["technical", "Technical"], ["hr", "HR round"],
] as const;
export const marks = { unmarked: "Unmarked", present: "Present", absent: "Absent" };
export type Round = typeof attendanceRounds[number][0];
export type Mark = keyof typeof marks;
type Attendance = { mark: Mark; revision: number; recorded_at: string };
export type MonitoredStudent = {
    id: string; name: string; usn: string; branch: string; year: number | null;
    stage: string; events: string[]; attendance: Partial<Record<Round,Attendance>>;
    interview_at: string | null; interview_end_at: string | null;
    interview_round: string | null; interview_location: string | null;
};
type Snapshot = {
    job_id: string; checked_at: string; title: string; company: string; cancelled: boolean; open: boolean;
    eligible: number | null; eligible_applied: number | null; total: number; students: MonitoredStudent[];
};
type Labels = {
    stages: ReadonlyArray<readonly [string,string]>;
    names: Record<string,string>;
    batch: (year: number | null) => string;
    time: (iso: string) => string;
    institution: string;
};

export const markOf = (p: MonitoredStudent, round: Round) => p.attendance[round]?.mark ?? "unmarked";
export const percent = (value: number | null) => value == null ? "—" : (100 * value).toFixed(1) + "%";
const ratio = (part: number, base: number) => base ? part / base : null;

export function monitorSnapshot(data: Snapshot, driveId: string, labels: Labels) {
    if (data?.job_id !== driveId || !Number.isFinite(Date.parse(data.checked_at)) ||
        !Array.isArray(data.students) || data.total !== data.students.length ||
        new Set(data.students.map(s => s.id)).size !== data.total ||
        (data.eligible !== null && (data.eligible_applied === null || data.eligible_applied > Math.min(data.eligible,data.total)))) {
        throw Error("Incomplete drive snapshot.");
    }
    const people = data.students.map(person => {
        if (!Object.hasOwn(labels.names,person.stage) || !Array.isArray(person.events) ||
            Object.values(person.attendance).some(a => !Object.hasOwn(marks,a.mark) || !Number.isInteger(a.revision))) {
            throw Error("Invalid applicant history.");
        }
        // Submission is guaranteed by the application itself. Never reconstruct skipped stages.
        const history = ["applied", ...person.events, person.stage];
        return { ...person, history, batch: person.year ? labels.batch(person.year) : "Unassigned" };
    });
    const rounds = labels.stages.map(([key,name], index) => {
        const previous = labels.stages[index-1];
        const reached = people.filter(s => s.history.includes(key)).length;
        const base = previous ? people.filter(s => s.history.includes(previous[0])).length : null;
        const converted = previous ? people.filter(s => {
            const prior = s.history.indexOf(previous[0]);
            return prior >= 0 && prior < s.history.lastIndexOf(key);
        }).length : null;
        return { key, name, reached, base, converted, previous: previous?.[1],
            conversion: base && converted !== null ? converted / base : null,
            share: ratio(reached, data.total), current: people.filter(s => s.stage === key).length };
    });
    const statuses = Object.entries(labels.names).map(([key,name]) => ({
        key, name: key === "absent" ? "HR status · Absent" : name, total: people.filter(s => s.stage === key).length,
    }));
    const attendance = attendanceRounds.map(([key,name]) => {
        const present = people.filter(s => markOf(s,key) === "present").length;
        const absent = people.filter(s => markOf(s,key) === "absent").length;
        return { key,name,present,absent,unmarked: data.total - present - absent, rate: ratio(present, present + absent) };
    });
    const groups = new Map<string,{ name: string; total: number; present: number; absent: number; accepted: number }>();
    for (const p of people) {
        const key = p.branch.toLowerCase();
        const branch = groups.get(key) ?? { name: p.branch, total: 0, present: 0, absent: 0, accepted: 0 };
        branch.total++;
        if (markOf(p,"checkin")==="present") branch.present++;
        if (markOf(p,"checkin")==="absent") branch.absent++;
        if (p.stage==="accepted") branch.accepted++;
        groups.set(key, branch);
    }
    const branches=Array.from(groups.values()).sort((a,b)=>a.name.localeCompare(b.name));
    const state = data.cancelled ? "Cancelled" : data.open ? "Applications open" : "Applications closed";
    const applicationRate = data.eligible === null || data.eligible_applied === null ? null : ratio(data.eligible_applied, data.eligible);
    const interviews = people.filter(p => p.interview_at).sort((a,b) => Date.parse(a.interview_at!) - Date.parse(b.interview_at!));
    const scope = [data.company,data.title,state].join("   /   ");
    const checked = labels.time(data.checked_at);
    const notes = [
        "Reached counts each student once per observed stage. Current counts show where applicants are now.",
        "Conversion counts students who reached the preceding stage and then this stage, divided by everyone who reached the preceding stage.",
        "Attendance rate = present / (present + absent). Unmarked students are excluded. Only HR can change the separate Absent recruitment status.",
    ];
    const summary: ReportTable = {
        name: "Drive summary", columns: [["Metric",32],["Value",16],["Definition",80]], rows: [
            ["Applications",data.total,"All students who applied for this drive."],
            ...(data.eligible === null ? [] : [
                ["Currently eligible",data.eligible,"Current profile and offer checks. Eligibility can change after applying."],
                ["Eligible and applied",data.eligible_applied,"Applicants still eligible today."],
                ["Application rate",percent(applicationRate),"Currently eligible applicants divided by all currently eligible students."],
            ]),
            ...statuses.map(s => [s.name,s.total,"Current recruitment status"]),
        ],
    };
    const tables: ReportTable[] = [
        { name: "Round progression", columns: [["Stage",30],["Current",13],["Reached",13],["Of applied",16,"percent"],
            ["Prior stage",28],["Prior count",15],["Converted",15],["Conversion",16,"percent"]],
            rows: rounds.map(r => [r.name,r.current,r.reached,r.share,r.previous ?? null,r.base,r.converted,r.conversion]) },
        { name: "Attendance", columns: [["Round",30],["Present",15],["Absent",15],["Unmarked",16],["Attendance rate",24,"percent"]],
            rows: attendance.map(r => [r.name,r.present,r.absent,r.unmarked,r.rate]) },
        { name: "Branch summary", columns: [["Branch",42],["Applied",14],["Checked in",16],["Absent",14],["Unmarked",16],["Accepted",14]],
            rows: branches.map(b => [b.name,b.total,b.present,b.absent,b.total-b.present-b.absent,b.accepted]) },
        { name: "Student register", columns: [["USN",18],["Student",26],["Batch",14],["Branch",27],["Current status",20],
            ["Check-in",15],["Aptitude",15],["Technical",15],["HR round",15]],
            rows: people.map(p => [p.usn,p.name,p.batch,p.branch,labels.names[p.stage],...attendanceRounds.map(([key])=>marks[markOf(p,key)])]) },
        { name: "Stage history", columns: [["USN",18],["Student",25],["Current status",24],["Stages reached",74]],
            rows: people.map(p => [p.usn,p.name,labels.names[p.stage],Array.from(new Set(p.history)).map(k=>labels.names[k] ?? k).join(" · ")]) },
        { name: "Interview schedule", columns: [["USN",18],["Student",24],["Round",22],["Start (IST)",29],["End (IST)",29],["Location",25]],
            rows: interviews.map(p => [p.usn,p.name,p.interview_round,p.interview_at ? labels.time(p.interview_at) : null,p.interview_end_at ? labels.time(p.interview_end_at) : null,p.interview_location]) },
    ];
    const headline = {
        applied: data.total, shortlisted: rounds.find(r=>r.key==="shortlisted")?.reached ?? 0,
        offered: rounds.find(r=>r.key==="offered")?.reached ?? 0, accepted: people.filter(p=>p.stage==="accepted").length,
    };
    return { ...data, students: people, rounds, statuses, attendance, branches, headline, state, scope, checked, notes, applicationRate,
        institution: labels.institution, summary, tables, filename: "MITM-Drive-" + data.job_id.slice(0,8) + "-" +
            new Date(Date.parse(data.checked_at)+330*60000).toISOString().slice(0,10) };
}
export type Monitor = ReturnType<typeof monitorSnapshot>;
