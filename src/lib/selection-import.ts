export type SheetRow = { number: number; cells: string[] };
export type SelectionRow = { number: number; usn: string; error: string };
export type ApplicantMatch = {
    application_id: string;
    student_id: string;
    usn: string;
    full_name: string;
    status: string;
    updated_at: string;
    problem: string | null;
};
export const batchLimit = 100;
const rowLimit = 1000;

export function addSheetRow(rows: SheetRow[], row: SheetRow) {
    if (row.cells.length > 256) throw Error("Keep the USN column and remove extra columns.");
    if (row.cells.some(cell => cell.trim())) rows.push(row);
    if (rows.length > rowLimit + 3) throw Error("Import up to 1,000 data rows per file.");
}

// Treat all CSV cells as literal text, including formulas. Keep record numbers even
// across empty records, quoted commas, escaped quotes and embedded newlines.
export function parseCsv(text: string) {
    const rows: SheetRow[] = [];
    const input = text.replace(/^\uFEFF/, "");
    if (input.includes("\0")) throw Error("Save this file as UTF-8 CSV.");
    let cells: string[] = [];
    let value = "", number = 1, quoted = false, closed = false;
    for (let i = 0; i <= input.length; i++) {
        const ch = input[i];
        if (quoted) {
            if (ch === undefined) throw Error("Unclosed quote in CSV row " + number + ".");
            if (ch !== '"') value += ch;
            else if (input[i + 1] === '"') { value += '"'; i++; }
            else { quoted = false; closed = true; }
        } else if (ch === "," || ch === "\r" || ch === "\n" || ch === undefined) {
            cells.push(value);
            if (cells.length > 256) throw Error("Import at most 256 columns.");
            value = "";
            closed = false;
            if (ch !== ",") {
                addSheetRow(rows, { number: number++, cells });
                cells = [];
                if (ch === "\r" && input[i + 1] === "\n") i++;
            }
        } else if (ch === '"' && !value && !closed) quoted = true;
        else if (closed || ch === '"') throw Error("Invalid quoting in CSV row " + number + ".");
        else value += ch;
    }
    return rows;
}

export function selectionRows(rows: SheetRow[]): SelectionRow[] {
    // Recruvia's own Excel export has two title rows before its column labels.
    const header = /^RECRUVIA\s+\/\s+APPLICANTS$/i.test(rows[0]?.cells[0]?.trim() ?? "") ? 2 : 0;
    const columns: number[] = [];
    rows[header]?.cells.forEach((value, index) => {
        if (value.trim().toUpperCase() === "USN") columns.push(index);
    });
    if (columns.length !== 1) throw Error("Use exactly one column headed USN in the first row.");
    const data = rows.slice(header + 1);
    if (!data.length) throw Error("Add at least one USN below the header.");
    if (data.length > rowLimit) throw Error("Import up to 1,000 data rows per file.");

    const seen = new Set<string>();
    const duplicates = new Set<string>();
    const parsed = data.map(({ number, cells }) => {
        const raw = (cells[columns[0]] ?? "").trim();
        const usn = raw.toUpperCase();
        const valid = /^\d[A-Za-z]{2}\d{2}[A-Za-z]{2}\d{3}$/.test(raw);
        if (valid) {
            if (seen.has(usn)) duplicates.add(usn);
            else seen.add(usn);
        }
        return { number, usn: usn.slice(0, 32), error: valid ? "" : raw ? "Invalid USN" : "Missing USN" };
    });
    for (const row of parsed) {
        if (duplicates.has(row.usn)) row.error = "Duplicate USN";
    }
    return parsed;
}

export function matchSelections(rows: SelectionRow[], matches: ApplicantMatch[]) {
    const byUsn = new Map(matches.map(entry => [entry.usn, entry]));
    return rows.map(row => {
        const match = row.error ? undefined : byUsn.get(row.usn);
        const problem = row.error || (match ? match.problem : "No application for this drive");
        return { ...row, match, problem };
    });
}
