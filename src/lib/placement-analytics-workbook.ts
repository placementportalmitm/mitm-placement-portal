import writeExcelFile, { type CellObject, type Row } from "write-excel-file/universal-single-thread";
import type { AnalyticsView } from "./placement-analytics";

type Column = [string, number, ("percent" | "lpa")?];
type Value = string | number | null;
const stamp = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});
const formats = { percent: "0.0%", lpa: "0.00" };

function band(value: string, span: number, dark: boolean): Row {
    return [{
        type: String, value, height: dark ? 34 : 40, columnSpan: span, indent: 1, wrap: true,
        alignVertical: "center", fontWeight: "bold", fontSize: dark ? 14 : 11,
        backgroundColor: dark ? "#172554" : "#E0E7FF", textColor: dark ? "#FFFFFF" : "#312E81",
    }, ...Array(span - 1).fill(null)];
}

export async function analyticsWorkbook(report: AnalyticsView) {
    const { summary: s, offers: o } = report;
    const when = new Date(report.checked_at);
    const createSheet = (sheet: string, description: string, columns: Column[], records: Value[][]) => {
        const data: Row[] = [
            band("RECRUVIA    /    " + sheet.toUpperCase() + "    ·    " + stamp.format(when) + " IST", columns.length, true),
            band(description, columns.length, false),
            columns.map(([value], i) => ({
                type: String, value, fontWeight: "bold", height: 30, alignVertical: "center",
                textColor: "#FFFFFF", backgroundColor: i === 0 ? "#3730A3" : "#0F766E",
            })),
        ];
        records.forEach((values, index) => {
            const height = Math.min(400, Math.max(28, ...values.map((v, i) =>
                typeof v === "string" ? 8 + 16 * v.split("\n").reduce((sum, line) =>
                    sum + Math.max(1, Math.ceil(line.length / (columns[i][1] * 0.78))), 0) : 0)));
            data.push(values.map((value, i): CellObject => {
                const style = {
                    backgroundColor: index % 2 ? "#F1F5F9" : "#FFFFFF", textColor: i === 0 ? "#312E81" : "#1E293B",
                    alignVertical: "center", height, fontWeight: i === 0 ? "bold" : undefined,
                } as const;
                // Treat every label, including company names beginning with '=', as text.
                if (typeof value !== "number") return { ...style, type: String, value: value ?? "—", wrap: true };
                const kind = sheet === "Summary" ? (values[2] === "%" ? "percent" : values[2] === "LPA" ? "lpa" : undefined) : columns[i][2];
                return { ...style, type: Number, value, format: kind ? formats[kind] : "#,##0", align: "center" };
            }));
        });
        if (!records.length) data.push(band("No records yet.", columns.length, false));
        return {
            sheet, data, columns: columns.map(([, width]) => ({ width })), showGridLines: false,
            orientation: "landscape" as const, stickyRowsCount: 3, stickyColumnsCount: 1,
            ...(records.length && sheet !== "Summary" ? {
                autoFilter: { from: { row: 3, column: 1 }, to: { row: data.length, column: columns.length } },
            } : {}),
        };
    };
    const resultColumns: Column[] = [
        ["Issued", 13], ["Accepted", 15], ["Declined", 15], ["Pending", 14], ["Expired", 14],
        ["Acceptance", 18, "percent"], ["Decline rate", 18, "percent"],
    ];
    const result = (r: AnalyticsView["offers"]) => [r.issued, r.accepted, r.declined, r.pending, r.expired, r.acceptance, r.decline];
    const sheets = [
        createSheet("Summary", "Placement office    /    All student profiles and drives    ·    Confidential    ·    A dash indicates unavailable data.",
            [["Metric", 32], ["Value", 18], ["Unit", 16], ["Definition", 68]], [
                ["Registered students", s.students, "Students", "All student profiles in the directory."],
                ["Placed", s.placed, "Students", "Students with an accepted offer or a manual placement, counted once."],
                ["Unplaced", s.unplaced, "Students", "Includes students with unanswered offers."],
                ["Placement rate", s.placement, "%", "Placed students divided by registered student profiles."],
                ["Manual placements", s.manual, "Students", "Placements recorded by TPOs without an accepted offer."],
                ["CTC records", s.salaries, "Offers", "Accepted offers with recorded CTC, in lakh rupees per annum."],
                ["Highest CTC", s.highest, "LPA", "Highest accepted package."],
                ["Average CTC", s.average, "LPA", "Mean of accepted packages."],
                ["Median CTC", s.median, "LPA", "Middle accepted package, averaging the two middle values for even counts."],
                ["Lowest CTC", s.lowest, "LPA", "Lowest accepted package."],
                ["Offers issued", o.issued, "Offers", "All offers across all drives."],
                ["Accepted", o.accepted, "Offers", "Offers accepted by students."],
                ["Declined", o.declined, "Offers", "Offers declined by students."],
                ["Pending", o.pending, "Offers", "Unanswered offers before the deadline."],
                ["Expired", o.expired, "Offers", "Unanswered offers past the response deadline."],
                ["Acceptance rate", o.acceptance, "%", "Accepted divided by accepted plus declined."],
                ["Decline rate", o.decline, "%", "Declined divided by accepted plus declined."],
            ]),
        createSheet("Branches", "Placement rate uses registered profiles in each branch. CTC statistics cover accepted offers only.",
            [["Branch", 45], ["Students", 15], ["Placed", 13], ["Unplaced", 15], ["Placement", 17, "percent"],
                ["Manual", 14], ["CTC records", 17], ["Highest LPA", 17, "lpa"], ["Average LPA", 17, "lpa"],
                ["Median LPA", 17, "lpa"], ["Lowest LPA", 17, "lpa"]],
            report.branches.map(b => [b.label, b.students, b.placed, b.unplaced, b.placement, b.manual, b.salaries, b.highest, b.average, b.median, b.lowest])),
        createSheet("Companies", "Current company names across all drives. Applicants are unique per company. Response rates exclude pending and expired offers.",
            [["Company", 38], ["Drives", 13], ["Applicants", 17], ["Applications", 18], ...resultColumns,
                ["Average LPA", 17, "lpa"], ["Highest LPA", 17, "lpa"]],
            report.companies.map(c => [c.label, c.drives, c.applicants, c.applications, ...result(c), c.average, c.highest])),
        createSheet("Monthly offers", "Grouped by issue month in IST with current outcomes. Response rates use student decisions only.",
            [["Month (IST)", 22], ...resultColumns], report.months.map(m => [m.month, ...result(m)])),
        createSheet("Offer tiers", "Offers grouped by tier at issue. Response rates use student decisions only.",
            [["Tier", 22], ...resultColumns], report.tiers.map(t => [t.label, ...result(t)])),
    ];
    const blob = await writeExcelFile(sheets, { fontFamily: "Calibri", fontSize: 11 }).toBlob();
    const day = new Date(when.getTime() + 330 * 60000).toISOString().slice(0, 10);
    return { blob, filename: "Recruvia-Placement-Analytics-" + day + ".xlsx" };
}
