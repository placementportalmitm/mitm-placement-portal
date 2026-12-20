import pdfMake from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";
import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PlacementReport, ReportTable } from "./placement-report";
import type { Monitor } from "./drive-monitor";

pdfMake.addVirtualFileSystem(fonts);

const navy = "#132F4C", sea = "#006B67", muted = "#485D71", pale = "#EAF4F3", gold = "#E9B64B";
const dateWidth = 210;
const dash = "—";
const amount = (n: number | null) => n === null ? dash : n.toFixed(2);

function metrics(title: string, pairs: [string,string | number][], dark = false): Content {
    const color = dark ? "#FFFFFF" : navy;
    return { unbreakable: true, margin: [0,12,0,0], stack: [
        { text: title, bold: true, color: sea, fontSize: 10, marginBottom: 5 },
        { table: { widths: pairs.map(() => "*"), body: [pairs.map(([key,value]) => ({
            stack: [{ text: key, fontSize: 9, color: dark ? "#CDE5EE" : muted },
                { text: String(value), fontSize: 18, bold: true, color, marginTop: 2 }],
            fillColor: dark ? navy : pale, margin: [10,6,8,6],
        }))] }, layout: "noBorders" },
    ] };
}

function section(table: ReportTable): Content {
    const width = table.columns.reduce((total,c) => total + c[1], 0);
    const row: TableCell[] = table.columns.map(([text]) => ({ text, bold: true, color: "#FFFFFF", fillColor: sea, margin: [3,4,3,4] }));
    const body: TableCell[][] = [
        [{ text: table.name + "   /   " + table.rows.length, colSpan: row.length, bold: true, color: navy,
            fontSize: 13, margin: [0,8,0,4] }, ...Array(row.length - 1).fill("")],
        row,
    ];
    table.rows.forEach((values,index) => body.push(values.map((v,i) => ({
        text: v === null ? dash : typeof v === "number" && table.columns[i][2] === "percent" ? (v*100).toFixed(1) + "%"
            : typeof v === "number" && table.columns[i][2] === "lpa" ? amount(v) : String(v),
        bold: !i, margin: [3,4,3,4], fillColor: index % 2 ? "#EFF4F8" : "#FAFBFC",
        alignment: typeof v === "number" ? "right" : "left",
    }))));
    if (!table.rows.length) body.push([{ text: "No matching records.", colSpan: row.length,
        margin: [4,6,4,6], color: muted }, ...Array(row.length - 1).fill("")]);
    return {
        table: { headerRows: 2, keepWithHeaderRows: 1, dontBreakRows: true, body,
            widths: table.columns.map(c => (756 - row.length * 8) * c[1] / width) },
        layout: "noBorders", fontSize: 9, marginBottom: 8,
    };
}

function indicators(report: PlacementReport | Monitor): Content[] {
    if ("headline" in report) {
        const { headline: h, attendance: [checkin] } = report;
        return [
            metrics("Current eligibility", [["Eligible now",report.eligible ?? dash],["Eligible and applied",report.eligible_applied ?? dash],
                ["Application rate",report.applicationRate === null ? dash : (100*report.applicationRate).toFixed(1)+"%"]]),
            metrics("Round progression", [["Applied",h.applied],["Shortlisted",h.shortlisted],["Offers issued",h.offered],["Accepted",h.accepted]],true),
            metrics("Drive check-in", [["Present",checkin.present],["Absent",checkin.absent],["Unmarked",checkin.unmarked],
                ["Attendance",checkin.rate == null ? dash : (100*checkin.rate).toFixed(1) + "%"]]),
            metrics("Current outcomes", report.statuses.filter(row => ["offered","declined","offer_expired","rejected","absent","drive_cancelled"].includes(row.key))
                .map(row => [row.name,row.total])),
        ];
    }
    const { summary: s, stats: o } = report;
    const rate = s.rate == null ? dash : (s.rate * 100).toFixed(1) + "%";
    return [
        metrics("Placement outcomes", [["Students",s.students],["Placed",s.placed],["Unplaced",s.unplaced],
            [report.filters.company ? "Other placements" : "Manual (included)", report.filters.company ? s.other : s.manual],
            ["Placement rate",rate]],true),
        metrics("Accepted CTC  /  LPA", [["Packages",s.salaries],["Highest",amount(s.highest)],["Average",amount(s.average)],
            ["Median",amount(s.median)],["Lowest",amount(s.lowest)]]),
        metrics("Offer outcomes", [["Issued",o.issued],["Accepted",o.accepted],["Declined",o.declined],["Pending",o.pending],["Expired",o.expired]]),
    ];
}

export function reportDocument(report: PlacementReport | Monitor): TDocumentDefinitions {
    const title = "headline" in report ? "Campus drive report" : "Campus placement report";
    return {
        info: { title: "MITM · " + title, author: report.institution },
        pageSize: "A4", pageOrientation: "landscape", pageMargins: [40,79,40,46],
        defaultStyle: { font: "Roboto", fontSize: 10, color: navy, lineHeight: 1.13 },
        header: () => ({ margin: [40,22,40,0], stack: [
            { columns: [
                { width: 80, table: { widths: [61], body: [[{ text: "MITM", alignment: "center", bold: true, fontSize: 15,
                    color: "#FFFFFF", fillColor: navy, margin: [0,5,0,5] }]] }, layout: "noBorders" },
                { width: "*", stack: [
                    { text: report.institution, fontSize: 15, bold: true },
                    { text: "TRAINING AND PLACEMENT OFFICE", fontSize: 8, characterSpacing: 1.1, color: sea, marginTop: 2 },
                ] },
                { text: report.checked, color: muted, alignment: "right", width: dateWidth, marginTop: 8 },
            ] },
            { canvas: [{ type: "line", x1: 0, x2: 761, y1: 0, y2: 0, lineColor: gold, lineWidth: 1.6 }], marginTop: 10 },
        ] }),
        footer: (page, count) => ({
            margin: [40,12,40,0], color: muted, fontSize: 8,
            columns: [{ text: "RECRUVIA     /     CONFIDENTIAL     /     PLACEMENT OFFICE USE ONLY", characterSpacing: 0.6 },
                { text: "Page " + page + " of " + count, alignment: "right" }],
        }),
        content: [
            { text: title, fontSize: 23, bold: true },
            { text: report.scope, fontSize: 12, color: sea, marginTop: 3 },
            ...indicators(report),
            { text: "How to read this report", fontSize: 10, bold: true, margin: [0,17,0,3] },
            ...report.notes.map(text => ({ text, fontSize: 9, color: muted, marginBottom: 3 })),
            { text: report.scope, pageBreak: "before", fontSize: 11, bold: true, color: sea },
            ...report.tables.map(section),
        ],
    };
}

export async function placementPdf(report: PlacementReport | Monitor) {
    return pdfMake.createPdf(reportDocument(report)).getBlob();
}
