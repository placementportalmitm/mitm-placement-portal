import writeExcelFile, { type CellObject, type Row } from "write-excel-file/universal-single-thread";
import type { Roster, RosterStudent } from "./tpo-eligibility";

const columns = [
    ["Student", 29], ["USN", 17], ["Branch", 36], ["CGPA", 11], ["Backlogs", 13],
    ["Eligibility", 16], ["Applied", 13], ["Recruitment stage", 27], ["Reasons for ineligibility", 55],
] as const;

const formatTime = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});

function band(value: string, span: number, backgroundColor: string, textColor: string, height = 30): Row {
    return [{
        value, type: String, columnSpan: span, height, fontWeight: "bold", backgroundColor, textColor,
        alignVertical: "center", indent: 1, wrap: true,
    }, ...Array(span - 1).fill(null)];
}

export async function eligibilityWorkbook(
    roster: Roster, rows: RosterStudent[], scope: string, stages: Record<string, string>,
) {
    if (!rows.length) throw Error("No students to export.");
    const { drive, counts, checked_at } = roster;
    const heading = drive.company + " · " + drive.title;
    const summary = counts.eligible + " eligible  /  " + counts.ineligible + " ineligible  /  " + counts.applied +
        " applied  /  " + counts.outstanding + " eligible without an application";
    const sheet: Row[] = [
        [
            ...band("RECRUVIA    /    TPO ELIGIBILITY", 2, "#172554", "#FFFFFF", 42),
            ...band(heading, 5, "#172554", "#FFFFFF", Math.max(42, 18 * Math.ceil(heading.length / 65))),
            ...band("Confidential    ·    " + formatTime.format(new Date(checked_at)) + " IST", 2, "#172554", "#DBEAFE", 42),
        ],
        [
            ...band(scope + "  ·  " + rows.length + " of " + counts.total + " students", 2, "#E0E7FF", "#312E81", 40),
            ...band("Drive totals    /    " + summary, 6, "#E2E8F0", "#1E293B", 40),
            ...band(drive.state + "  ·  Deadline " + formatTime.format(new Date(drive.deadline)) + " IST", 1, "#CCFBF1", "#115E59", 40),
        ],
        columns.map(([value], i) => ({
            value, type: String, height: 28, fontWeight: "bold", textColor: "#FFFFFF",
            alignVertical: "center", backgroundColor: i < 5 ? "#3730A3" : "#0F766E",
        })),
    ];
    rows.forEach((student, index) => {
        const style = { backgroundColor: index % 2 ? "#F1F5F9" : "#FFFFFF", alignVertical: "center" } as const;
        // Never use formula or link cells for student-provided text.
        const text = (value: string | null, textColor = "#1E293B"): CellObject => ({
            ...style, type: String, value: value || "—", textColor, wrap: true,
        });
        const number = (value: number | null, format: string): CellObject =>
            value == null ? text(null) : { ...style, type: Number, value, format, align: "center" };
        const { reasons, application_status: status } = student;
        const row: Row = [
            text(student.full_name), text(student.usn), text(student.branch), number(student.cgpa, "0.00"),
            number(student.active_backlogs, "0"), reasons.length ? text("Ineligible", "#9A3412") : text("Eligible", "#047857"),
            text(status ? "Yes" : "No"), text(status ? stages[status] ?? status : null), text(reasons.join("\n")),
        ];
        const lines = Math.max(2, ...row.map((cell, i) => {
            if (!cell || typeof cell !== "object" || !("value" in cell) || typeof cell.value !== "string") return 1;
            return cell.value.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / (columns[i][1] * 0.8))), 0);
        }));
        row[0] = { ...text(student.full_name), fontWeight: "bold", height: Math.min(400, 16 * lines + 6) };
        sheet.push(row);
    });
    const blob = await writeExcelFile(sheet, {
        sheet: "Eligibility", columns: columns.map(([, width]) => ({ width })),
        stickyRowsCount: 3, stickyColumnsCount: 2, showGridLines: false, orientation: "landscape",
        autoFilter: { from: { row: 3, column: 1 }, to: { row: sheet.length, column: columns.length } },
    }, { fontFamily: "Calibri", fontSize: 11 }).toBlob();
    const label = heading.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 72);
    const day = new Date(Date.parse(checked_at) + 330 * 60000).toISOString().slice(0, 10);
    return { blob, filename: "Recruvia-" + (label || "Drive") + "-Eligibility-" + day + ".xlsx" };
}
