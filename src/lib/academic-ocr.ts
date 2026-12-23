export const cards = ["tenth", "twelfth", "degree"] as const;
export type Card = typeof cards[number];
export const titles = { tenth: "10th", twelfth: "12th", degree: "Degree" };
export type Method = "text" | "ocr" | "manual" | "missing";
export type Reading = { value: number | null; method: Method; page?: number; detail: string; noSummary?: boolean };
export type PageReading = { text: string; method: "ocr" | "text"; confidence?: number };

// Rasterize pages without an embedded result. Never discard evidence of a
// conflict, wrong class or invalid scale just because a second reading differs.
export function needsOcr(kind: Card, text: string) {
    return !!readMarks(kind, [{ method: "text", text }]).noSummary;
}

export function formatMark(kind: Card, mark: number | null) {
    return mark == null ? "—" : mark.toFixed(2) + (kind === "degree" ? " / 10" : "%");
}

export function comparison(report: Reading, declared: number | null) {
    if (report.method === "missing") return "Missing PDF";
    if (declared == null) return "Missing mark";
    if (report.value == null) return "Check manually";
    return Math.round(report.value * 100) === Math.round(declared * 100) ? "Matches" : "Mismatch";
}

function manual(detail: string): Reading {
    return { value: null, method: "manual", detail };
}

// Read explicitly labelled summaries only. Subject scores, percentile, SGPA and
// institutional percentage-to-CGPA conversions cannot establish these values.
export function readMarks(kind: Card, pages: PageReading[]): Reading {
    const found = new Map<number, Reading>();
    for (const [index, page] of pages.entries()) {
        const text = page.text.normalize("NFKC").toUpperCase()
            .replace(/[\t \u00a0]+/g, " ").replace(/\r/g, "\n");
        const tenth = /\b(?:SSLC|CLASS (?:10(?:TH)?|X)|10TH STANDARD)\b/.test(text);
        const twelfth = /\b(?:II PUC|2ND PUC|CLASS (?:12(?:TH)?|XII)|12TH STANDARD|HSC)\b/.test(text);
        if ((kind !== "tenth" && tenth) || (kind !== "twelfth" && twelfth)) {
            return manual("Check the class on this card.");
        }

        const valueFor = (value: number, detail: string) => {
            if (!Number.isFinite(value) || value < 0 || value > (kind === "degree" ? 10 : 100)) return false;
            const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
            found.set(rounded, { value: rounded, method: page.method, page: index + 1, detail });
            return true;
        };
        const previous = found.size;
        const lines = text.split("\n").map(row => row.trim());
        if (kind !== "degree") {
            const maximum = lines.map(line => line.match(/^(?:TOTAL )?MAX(?:IMUM|\.)? MARKS *(?:[:=]|-)? *(\d{3,4})$/)?.[1]).filter(Boolean);
            const obtained = lines.map(line => line.match(/^(?:TOTAL )?MARKS (?:OBTAINED|SECURED) *(?:[:=]|-)? *(\d{1,4})$/)?.[1]).filter(Boolean);
            if (maximum.length === 1 && obtained.length === 1) lines.push("TOTAL: " + obtained[0] + "/" + maximum[0]);
        }
        for (const line of lines) {
            if (kind === "degree") {
                for (const match of line.matchAll(/\b(?:C\.?G\.?P\.?A\.?|CUMULATIVE GRADE POINT AVERAGE)(?: \(CGPA\))?(?: \(OUT OF 10\))? *(?:[:=]|-)? *(\d{1,2}(?:\.\d{1,2})?)(?: *(?:\/|OUT OF) *(\d+(?:\.\d+)?))?(?=$| +[A-Z]|[;)])(?!(?: *OUT OF))/g)) {
                    if ((match[2] && Number(match[2]) !== 10) || !valueFor(Number(match[1]), "Cumulative GPA")) {
                        return manual("Check the GPA scale.");
                    }
                }
            } else {
                const label = /^(?:(?:OVERALL|TOTAL|FINAL|AGGREGATE|GRAND TOTAL) )?(?:PERCENTAGE(?: OF MARKS| SECURED| OBTAINED)?|PERCENT|AGGREGATE %|% OF MARKS)(?: \(%\))? *(?:[:=]|-)? *(\d{1,3}(?:\.\d{1,2})?) *%?(?:$| +(?:GRADE|RESULT|DIVISION|CLASS)\b)/;
                const percent = line.match(label) ?? line.match(/^(?:OVERALL|AGGREGATE|GRAND TOTAL) *(?:[:=]|-)? *(\d{1,3}(?:\.\d{1,2})?) *%$/);
                if (percent && !valueFor(Number(percent[1]), "Percentage")) return manual("Check the percentage.");
                const total = line.match(/^(?:(?:GRAND )?TOTAL(?: MARKS)?(?: (?:OBTAINED|SECURED))?|MARKS (?:OBTAINED|SECURED)) *(?:[:=]|-)? *(\d{1,4}) *(?:\/|OUT OF) *(\d{1,4})(?:$| +(?:PERCENTAGE|GRADE|RESULT)\b)/);
                if (total && !valueFor(Number(total[1]) * 100 / Number(total[2]), total[1] + " out of " + total[2])) {
                    return manual("Check the marks total.");
                }
            }
        }
        if (found.size > 1) return manual("Multiple results found. Check the latest overall mark.");
        if (found.size > previous && (page.confidence ?? 100) < 65) return manual("Scan quality is low.");
    }
    return found.values().next().value ?? {
        ...manual(kind === "degree" ? "No clear CGPA on a 10-point scale." : "No clear percentage or marks total."),
        noSummary: true,
    };
}
