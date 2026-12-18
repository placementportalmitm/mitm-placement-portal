import pdfMake from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";

pdfMake.addVirtualFileSystem(fonts);

export type LetterDetails = {
    company: string;
    recruiter: string;
    designation: string;
    candidate: string;
    usn: string;
    title: string;
    tier: string;
    ctc: number;
    location: string;
    joining: string;
    notes: string;
    deadline: string;
    prepared: string;
};

const ink = "#122444", muted = "#4A6078", accent = "#4338CA";
const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
const deadline = new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
});

export function offerDocument(letter: LetterDetails): TDocumentDefinitions {
    const terms = [
        ["Position", letter.title],
        ["Annual CTC", "INR " + letter.ctc.toFixed(2) + " lakh per annum"],
        ["Drive tier", letter.tier],
    ];
    if (letter.location.trim()) terms.push(["Work location", letter.location.trim()]);
    if (letter.joining) terms.push(["Joining date", date.format(new Date(letter.joining + "T00:00:00Z"))]);

    const content: Content[] = [
        { columns: [
            { text: letter.company, bold: true, fontSize: 19, width: "*" },
            { text: date.format(new Date(letter.prepared)), alignment: "right", width: 145, fontSize: 10, color: muted, marginTop: 6 },
        ], columnGap: 12 },
        { canvas: [{ type: "line", x1: 0, y1: 0, x2: 491, y2: 0, lineWidth: 2, lineColor: accent }], margin: [0, 13, 0, 25] },
        { text: "CAMPUS RECRUITMENT", color: accent, characterSpacing: 1.3, bold: true, fontSize: 9 },
        { text: "Offer of employment", bold: true, fontSize: 26, margin: [0, 4, 0, 19] },
        { text: "Dear " + letter.candidate + ",", bold: true, fontSize: 12 },
        { text: "We are pleased to offer you the position of " + letter.title + " at " + letter.company +
            " through the campus placement process.", margin: [0, 9, 0, 17] },
        {
            table: { widths: [127, "*"], dontBreakRows: true, body: terms.map(([key, value]) => [
                { text: key, color: muted, margin: [10, 6, 0, 6], fillColor: "#F1F5F9" },
                { text: value, bold: true, margin: [0, 6, 10, 6], fillColor: "#F1F5F9" },
            ]) },
            layout: "noBorders", marginBottom: 18,
        },
    ];
    if (letter.notes.trim()) content.push({ text: letter.notes.trim(), marginBottom: 16 });
    content.push(
        { stack: [
            { text: "Please respond before " + deadline.format(new Date(letter.deadline)) + " IST", color: accent, bold: true, fontSize: 12 },
            { text: "Sign in to Recruvia and choose Accept or Decline under Official Job Offers. If you do not respond by the deadline, this offer expires automatically.", marginTop: 6 },
        ], unbreakable: true, marginBottom: 21 },
        { stack: [
            { text: "Kind regards,", color: muted, marginBottom: 5 },
            { text: letter.recruiter, bold: true, fontSize: 12 },
            { text: [letter.designation, letter.company].filter(Boolean).join("  ·  "), color: muted, fontSize: 10 },
        ], unbreakable: true },
    );
    return {
        info: { title: "Offer of employment · " + letter.title, author: letter.company },
        pageSize: "A4", pageMargins: [52, 48, 52, 65], content,
        defaultStyle: { font: "Roboto", color: ink, fontSize: 11, lineHeight: 1.25 },
        footer: (page, total) => ({
            columns: [
                { text: "Recruvia   /   Private offer   /   " + letter.usn },
                { text: page + " of " + total, alignment: "right", width: 70 },
            ], margin: [52, 19, 52, 0], fontSize: 9, color: muted,
        }),
    };
}

export async function generateOfferLetter(letter: LetterDetails) {
    return pdfMake.createPdf(offerDocument(letter)).getBlob();
}
