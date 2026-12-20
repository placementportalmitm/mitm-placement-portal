export const institution = "Maharaja Institute of Technology Mysore";
export const allGroups = { year: null, branch: null, company: null };
export type Filters = { year: number | null; branch: string | null; company: string | null };
type Person = { name: string; usn: string; branch: string; year: number | null };
type Student = Person & {
    applications: number; result: "accepted" | "manual" | "unplaced" | "elsewhere" | "unattributed";
    company: string | null; title: string | null; ctc: number | null;
};
type Offer = Person & {
    company: string; title: string; ctc: number | null; issued_at: string;
    outcome: "accepted" | "declined" | "pending" | "expired";
};
type Snapshot = Filters & {
    checked_at: string; branches: string[]; companies: string[]; years: number[]; unassigned: number;
    student_count: number; offer_count: number; students: Student[]; offers: Offer[];
};

export function batchLabel(year: number | null) {
    if (year === null) return "All batches";
    if (year === 0) return "Unassigned batch";
    return "Batch " + (year >= 2000 && year <= 2099 ? String(year).slice(-2) : String(year));
}

export function graduationYear(input: string) {
    const value = input.trim();
    if (/^\d{2}$/.test(value)) return 2000 + Number(value);
    return /^20\d{2}$/.test(value) ? Number(value) : null;
}

const campusDate = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
const campusTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const outcomes = ["accepted", "declined", "pending", "expired"] as const;
const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

function totals() {
    return { issued: 0, accepted: 0, declined: 0, pending: 0, expired: 0 };
}

export type ReportTable = {
    name: string;
    columns: [string, number, ("lpa" | "integer" | "percent")?][];
    rows: (string | number | null)[][];
};

export function buildPlacementReport(data: Snapshot, filters: Filters) {
    const when = new Date(data.checked_at);
    if (!Number.isFinite(when.getTime()) || data.year !== filters.year || data.branch !== filters.branch ||
        data.company !== filters.company || !Array.isArray(data.students) || !Array.isArray(data.offers) ||
        data.student_count !== data.students.length || data.offer_count !== data.offers.length ||
        ![data.years, data.branches, data.companies].every(Array.isArray)) {
        throw Error("The report is incomplete or its filters changed. Refresh and try again.");
    }
    const placed: Student[] = [], unplaced: Student[] = [], other: Student[] = [];
    const byCompany = new Map<string, ReturnType<typeof totals> & { company: string }>();
    const stats = totals();
    const salaries: number[] = [];
    const placements = new Map<string, number>();
    const key = (person: Person, ctc: number | null) => JSON.stringify([person.usn, person.name, person.year, person.branch, ctc]);
    const inGroup = (person: Person) => (filters.year === null || (person.year ?? 0) === filters.year) &&
        (!filters.branch || person.branch.toLowerCase() === filters.branch.toLowerCase());
    const consistent = "Student and offer totals do not reconcile. Refresh before exporting.";
    for (const offer of data.offers) {
        if (!inGroup(offer) || !outcomes.includes(offer.outcome) || !Number.isFinite(Date.parse(offer.issued_at)) ||
            (filters.company && offer.company.toLowerCase() !== filters.company.toLowerCase()) ||
            (offer.ctc !== null && (!Number.isFinite(offer.ctc) || offer.ctc < 0))) throw Error(consistent);
        const company = offer.company.toLowerCase();
        const group = byCompany.get(company) ?? { company: offer.company, ...totals() };
        for (const row of [stats, group]) { row.issued++; row[offer.outcome]++; }
        byCompany.set(company, group);
        if (offer.outcome === "accepted") {
            const id = key(offer, offer.ctc);
            placements.set(id, (placements.get(id) ?? 0) + 1);
            if (offer.ctc !== null) salaries.push(offer.ctc);
        }
    }
    for (const student of data.students) {
        if (!inGroup(student) || !Number.isSafeInteger(student.applications) || student.applications < 0) throw Error(consistent);
        if (student.result === "accepted") {
            const id = key(student, student.ctc);
            const count = placements.get(id) ?? 0;
            if (!count) throw Error(consistent);
            placements.set(id, count - 1);
            placed.push(student);
        } else if (student.result === "manual" && !filters.company) placed.push(student);
        else if (student.result === "unplaced") unplaced.push(student);
        else if (filters.company && (student.result === "elsewhere" || student.result === "unattributed")) other.push(student);
        else throw Error(consistent);
    }
    if ([...placements.values()].some(n => n !== 0)) throw Error(consistent);
    salaries.sort((a,b) => a - b);
    const n = salaries.length;
    const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
    const summary = {
        students: data.student_count, placed: placed.length, unplaced: unplaced.length, other: other.length,
        manual: placed.length - stats.accepted, rate: data.student_count ? placed.length / data.student_count : null,
        salaries: n, lowest: salaries[0] ?? null, highest: salaries[n - 1] ?? null,
        average: n ? money(salaries.reduce((sum, x) => sum + x, 0) / n) : null,
        median: n ? money((salaries[Math.floor((n-1)/2)] + salaries[Math.floor(n/2)]) / 2) : null,
    };
    const identity: ReportTable["columns"] = [["USN", 17], ["Student", 27], ["Branch", 30], ["Batch", 14]];
    const person = (row: Person) => [row.usn, row.name, row.branch, row.year ? batchLabel(row.year) : "Unassigned"];
    const groups = Array.from(byCompany.values()).sort((a,b) => b.accepted - a.accepted || a.company.localeCompare(b.company));
    const tables: ReportTable[] = [
        { name: "Company summary", columns: [["Company", 37], ["Issued", 14], ["Accepted", 16], ["Declined", 15], ["Pending", 14], ["Expired", 14]],
            rows: groups.map(c => [c.company, c.issued, c.accepted, c.declined, c.pending, c.expired]) },
        { name: "Placed students", columns: [...identity, ["Company", 24], ["Position", 24], ["CTC (LPA)", 14, "lpa"]],
            rows: placed.map(s => [...person(s), s.result === "manual" ? "Manual placement" : s.company, s.title, s.ctc]) },
        { name: "Unplaced students", columns: [...identity, ["Applications", 18]],
            rows: unplaced.map(s => [...person(s), s.applications]) },
    ];
    if (other.length) tables.push({ name: "Other placements", columns: [...identity, ["Placement", 29]],
        rows: other.map(s => [...person(s), s.result === "elsewhere" ? "Another company" : "Manual placement"]) });
    tables.push({ name: "Offer register", columns: [["USN",17], ["Student",24], ["Batch",14], ["Company",24], ["Position",24],
        ["Issued (IST)",18], ["Outcome",14], ["CTC (LPA)",14,"lpa"]],
        rows: data.offers.map(o => [o.usn, o.name, o.year ? batchLabel(o.year) : "Unassigned", o.company, o.title,
            campusDate.format(new Date(o.issued_at)), label(o.outcome), o.ctc]) });
    const notes = [
        data.company ? "Rate = placements at this company / its applicants and offer recipients. Other placements are shown separately."
            : "Rate = placed students / student profiles. Manual placements count once. Pending offers do not count as placements.",
        "Batch numbers refer to the year of graduation assigned by the placement office. Offers are included across all dates.",
        "CTC uses accepted offers with a recorded package, in lakh rupees per annum. A dash indicates unavailable data.",
    ];
    const day = new Date(when.getTime() + 330 * 60000).toISOString().slice(0, 10);
    return {
        institution, summary, stats, tables, notes, filters,
        options: { years: data.years, companies: data.companies, branches: data.branches, unassigned: data.unassigned },
        scope: [batchLabel(filters.year), filters.branch ?? "All branches", filters.company ?? "All companies"].join("   /   "),
        checked: campusDate.format(when) + " · " + campusTime.format(when) + " IST",
        filename: "MITM-Placement-" + batchLabel(filters.year).replaceAll(" ", "-") + "-" + day,
    };
}
export type PlacementReport = ReturnType<typeof buildPlacementReport>;
