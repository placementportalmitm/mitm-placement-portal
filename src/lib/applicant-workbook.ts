import writeExcelFile, { type CellObject, type Row } from "write-excel-file/universal-single-thread";

// This is the full allowlist of workbook data. No contact details, internal IDs,
// interview notes, embeddings, document paths or signed URLs belong here.
export type ApplicantRecord = {
    name: string;
    usn: string;
    stage: string;
    score: number | null;
    cgpa: number | null;
    backlogs: number | null;
    branch: string;
    matched: string;
    missing: string;
    skills: string;
    semester: number | null;
    tenth: number | null;
    twelfth: number | null;
    verified: boolean;
};

const columns = [
    ["Student name", 27], ["USN", 18], ["Recruitment status", 27], ["AI match", 20],
    ["CGPA", 12], ["Backlogs", 14], ["Branch", 34], ["Matched skills", 31],
    ["Required skills not listed", 32], ["Listed skills", 38], ["Semester", 14],
    ["Class 10", 15], ["Class 12", 15], ["Academic verification", 27],
] as const;

const campusTime = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
});

export function exportFilename(title: string, now: Date) {
    const label = title.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 70);
    const day = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
    return "Recruvia-" + (label || "Drive") + "-Applicants-" + day + ".xlsx";
}

function band(value: string, span: number, backgroundColor: string, textColor: string, fontSize = 11): Row {
    return [{
        value, type: String, columnSpan: span, height: 32, fontSize, fontWeight: "bold",
        backgroundColor, textColor, alignVertical: "center", indent: 1, wrap: true,
    }, ...Array(span - 1).fill(null)];
}

export function applicantSheet(records: ApplicantRecord[], title: string, total: number, now: Date): Row[] {
    const rows: Row[] = [
        [
            ...band("RECRUVIA    /    APPLICANTS", 2, "#172554", "#FFFFFF"),
            ...band(title, 4, "#172554", "#FFFFFF", 14),
            ...band(records.length + " of " + total + " applicants", 3, "#172554", "#CCFBF1"),
            ...band("Exported " + campusTime.format(now) + " IST     ·     Confidential", 5, "#172554", "#DBEAFE"),
        ],
        [
            ...band("Student", 2, "#E0E7FF", "#312E81"),
            ...band("Recruitment", 2, "#E0E7FF", "#312E81"),
            ...band("Academic standing", 3, "#E2E8F0", "#1E293B"),
            ...band("Skill comparison", 3, "#CCFBF1", "#115E59"),
            ...band("Academic record", 4, "#E2E8F0", "#1E293B"),
        ],
        columns.map(([value], i) => ({
            type: String, value, height: 28, alignVertical: "center", fontWeight: "bold", textColor: "#FFFFFF",
            backgroundColor: i < 4 ? "#3730A3" : i >= 7 && i < 10 ? "#0F766E" : "#334155",
        })),
    ];

    records.forEach((r, i) => {
        const style = { backgroundColor: i % 2 ? "#F1F5F9" : "#FFFFFF", alignVertical: "center" } as const;
        // Use literal string cells even when a profile field starts with '=' or '+'.
        const text = (value: string, textColor = "#1E293B"): CellObject => ({
            ...style, type: String, value: value || "—", wrap: true, textColor,
        });
        const number = (value: number | null, format = "0"): CellObject =>
            value == null ? text("—") : { ...style, type: Number, value, format, align: "center" };
        const percentage = (value: number | null) => number(value == null ? null : value / 100, "0.00%");
        const row: Row = [
            text(r.name), text(r.usn), text(r.stage, "#3730A3"),
            r.score == null ? text("Match unavailable", "#64748B") : percentage(r.score),
            number(r.cgpa, "0.00"), number(r.backlogs), text(r.branch), text(r.matched, "#0F766E"),
            text(r.missing), text(r.skills), number(r.semester), percentage(r.tenth), percentage(r.twelfth),
            text(r.verified ? "Verified" : "Pending"),
        ];
        const lines = Math.max(2, ...row.map((cell, index) => {
            if (!cell || typeof cell !== "object" || !("value" in cell) || typeof cell.value !== "string") return 1;
            return cell.value.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / (columns[index][1] * 0.8))), 0);
        }));
        row[0] = { ...text(r.name), height: Math.min(400, 16 * lines + 6), fontWeight: "bold" };
        rows.push(row);
    });
    return rows;
}

export async function applicantWorkbook(records: ApplicantRecord[], title: string, total: number, now: Date) {
    if (!records.length) throw new Error("No applicants to export.");
    const rows = applicantSheet(records, title, total, now);
    const blob = await writeExcelFile(rows, {
        sheet: "Applicants", columns: columns.map(([, width]) => ({ width })),
        stickyRowsCount: 3, stickyColumnsCount: 2, showGridLines: false, orientation: "landscape",
        autoFilter: { from: { row: 3, column: 1 }, to: { row: rows.length, column: columns.length } },
    }, { fontFamily: "Calibri", fontSize: 11 }).toBlob();
    return { blob, filename: exportFilename(title, now) };
}
