import writeExcelFile, { type CellObject, type Row } from "write-excel-file/universal-single-thread";
import type { PlacementReport, ReportTable } from "./placement-report";
import type { Monitor } from "./drive-monitor";

const navy = "#132F4C", teal = "#006B67", pale = "#EAF4F3";

function band(value: string, width: number, shade: string, size = 11): Row {
    return [{
        type: String, value, columnSpan: width, backgroundColor: shade, fontSize: size, fontWeight: "bold",
        textColor: shade === pale ? navy : "#FFFFFF", alignVertical: "center", wrap: true, indent: 1,
        height: Math.max(size === 14 ? 36 : 29, 16 * Math.ceil(value.length / 86) + 10),
    }, ...Array(width - 1).fill(null)];
}

function overview({ summary: s, stats: o, notes }: PlacementReport): ReportTable {
    return {
        name: "Overview", columns: [["Metric",33],["Value",17],["Unit",16],["Definition",74]],
        rows: [
            ["Students",s.students,"Students",notes[0]],
            ["Placed",s.placed,"Students","Accepted offers and applicable manual placements."],
            ["Unplaced",s.unplaced,"Students","No recorded placement, including unanswered offers."],
            ["Other placements",s.other,"Students","Applicants placed elsewhere or without a recorded employer in a company report."],
            ["Manual placements",s.manual,"Students","Included in placed for reports across all companies."],
            ["Placement rate",s.rate,"%",notes[0]],
            ["Accepted packages",s.salaries,"Offers",notes[2]],
            ["Highest CTC",s.highest,"LPA","Maximum recorded package."],
            ["Average CTC",s.average,"LPA","Mean of recorded packages."],
            ["Median CTC",s.median,"LPA","Middle package or average of the two middle packages."],
            ["Lowest CTC",s.lowest,"LPA","Minimum recorded package."],
            ["Offers issued",o.issued,"Offers",notes[1]],
            ["Accepted",o.accepted,"Offers","Accepted by students."],
            ["Declined",o.declined,"Offers","Declined by students."],
            ["Pending",o.pending,"Offers","Awaiting a response before the deadline."],
            ["Expired",o.expired,"Offers","Expired without a response."],
        ],
    };
}

export async function placementExcel(report: PlacementReport | Monitor) {
    const first = "headline" in report ? { ...report.summary, rows: [
        ...report.summary.rows, ...report.notes.map(note => ["Report method",null,note]),
    ] } : overview(report);
    const sheets = [first, ...report.tables].map(({ name, columns, rows }) => {
        const count = columns.length;
        const data: Row[] = [
            band("MITM     /     " + report.institution, count, navy, 14),
            band("Training and Placement Office     /     " + name + "     /     " + report.checked + "     /     Confidential", count, teal),
            band(report.scope, count, pale),
            columns.map(([value]) => ({ type: String, value, height: 26, backgroundColor: navy, textColor: "#FFFFFF",
                fontWeight: "bold", alignVertical: "center" })),
        ];
        rows.forEach((row,index) => {
            const height = Math.min(400, Math.max(26, ...row.map((v,i) =>
                typeof v === "string" ? 10 + 16 * Math.ceil(v.length / (columns[i][1] * 0.75)) : 0)));
            data.push(row.map((value,i): CellObject => {
                const style = { height, backgroundColor: index % 2 ? "#F1F5F9" : "#FFFFFF",
                    alignVertical: "center", textColor: i === 0 ? teal : navy, fontWeight: !i ? "bold" : undefined } as const;
                // Explicit text cells preserve USNs and prevent spreadsheet formula execution.
                if (typeof value !== "number") return { ...style, type: String, value: value ?? "—", wrap: true };
                const unit = name === "Overview" ? row[2] : columns[i][2];
                return { ...style, type: Number, value, align: "right",
                    format: unit === "%" || unit === "percent" ? "0.0%" : unit === "LPA" || unit === "lpa" ? "0.00" : "#,##0" };
            }));
        });
        if (!rows.length) data.push(band("No matching records.", count, pale));
        return {
            sheet: name, data, columns: columns.map(([,width]) => ({ width })),
            stickyRowsCount: 4, stickyColumnsCount: 1, showGridLines: false, orientation: "landscape" as const,
            ...(name !== "Overview" && rows.length ? {
                autoFilter: { from: { row: 4, column: 1 }, to: { row: data.length, column: count } },
            } : {}),
        };
    });
    return writeExcelFile(sheets, { fontFamily: "Calibri", fontSize: 11 }).toBlob();
}
