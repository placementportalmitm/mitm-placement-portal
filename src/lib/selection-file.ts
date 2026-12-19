import { unzipSync } from "fflate";
import { addSheetRow, parseCsv, selectionRows, type SheetRow } from "./selection-import";

const decoder = new TextDecoder("utf-8", { fatal: true });

function xml(bytes: Uint8Array) {
    if (!bytes) throw Error("Missing worksheet data.");
    const source = decoder.decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error("Unsupported XML in workbook.");
    const doc = new DOMParser().parseFromString(source, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw Error("Invalid worksheet XML.");
    return doc;
}

function elements(parent: Document | Element, name: string) {
    return Array.from(parent.getElementsByTagNameNS("*", name));
}

function textRuns(node: Element) {
    return elements(node, "t").filter(t => t.parentElement?.localName !== "rPh").map(t => t.textContent).join("");
}

function sheetRows(bytes: Uint8Array) {
    // Extract only local spreadsheet XML. No formula evaluation or external resources.
    const seen = new Set<string>();
    let expanded = 0;
    const files = unzipSync(bytes, { filter(entry) {
        if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name)) return false;
        expanded += entry.originalSize;
        if (seen.has(entry.name) || seen.size >= 16 || expanded > 12 * 1024 * 1024) throw Error("Workbook too large or ambiguous.");
        seen.add(entry.name);
        return true;
    } });
    const sheets = elements(xml(files["xl/workbook.xml"]), "sheet");
    if (sheets.length !== 1 || (sheets[0].getAttribute("state") ?? "visible") !== "visible") {
        throw Error("Save just the final list as one visible worksheet.");
    }
    const id = sheets[0].getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const link = elements(xml(files["xl/_rels/workbook.xml.rels"]), "Relationship").find(rel => id && rel.getAttribute("Id") === id);
    const target = link?.getAttribute("Target") ?? "";
    if (link?.getAttribute("TargetMode") === "External" || !/^(\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target)) {
        throw Error("Unsupported worksheet link.");
    }
    const sheet = xml(files[target.startsWith("/") ? target.slice(1) : "xl/" + target]);
    const strings = files["xl/sharedStrings.xml"] ? elements(xml(files["xl/sharedStrings.xml"]), "si").map(textRuns) : [];
    const rows: SheetRow[] = [];
    let number = 0;
    for (const row of elements(sheet, "row")) {
        const index = Number(row.getAttribute("r") ?? number + 1);
        if (!Number.isSafeInteger(index) || index <= number) throw Error("Invalid worksheet row numbers.");
        number = index;
        const cells: string[] = [];
        for (const cell of elements(row, "c")) {
            const ref = cell.getAttribute("r");
            let col = cells.length;
            if (ref) {
                const parts = /^([A-Z]{1,3})([0-9]+)$/.exec(ref);
                if (!parts || Number(parts[2]) !== number) throw Error("Invalid worksheet cell.");
                col = [...parts[1]].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
            }
            if (col >= 256 || cells[col] !== undefined) throw Error("Reduce the worksheet to the USN column.");
            const type = cell.getAttribute("t");
            const raw = elements(cell, "v")[0]?.textContent ?? "";
            if (elements(cell, "f").length) cells[col] = "[Formula]";
            else if (type === "inlineStr") cells[col] = textRuns(cell);
            else if (type === "s") {
                if (!/^\d+$/.test(raw) || strings[Number(raw)] === undefined) throw Error("Invalid shared string.");
                cells[col] = strings[Number(raw)];
            } else cells[col] = raw;
        }
        if (/^(true|1)$/.test(row.getAttribute("hidden") ?? "") && cells.some(cell => cell.trim())) {
            throw Error("Unhide rows or copy the visible selections into a new worksheet.");
        }
        addSheetRow(rows, { number, cells });
    }
    return rows;
}

export async function readSelectionFile(file: File) {
    if (!/\.(csv|xlsx)$/i.test(file.name)) throw Error("Choose a .csv or .xlsx file.");
    if (!file.size || file.size > 2 * 1024 * 1024) throw Error("Choose a non-empty file up to 2 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.csv$/i.test(file.name)) {
        let text: string;
        try { text = decoder.decode(bytes); } catch { throw Error("Save this file as UTF-8 CSV."); }
        return selectionRows(parseCsv(text));
    }
    let rows: SheetRow[];
    try { rows = sheetRows(bytes); }
    catch (error) {
        if (error instanceof Error && error.constructor === Error && !("code" in error)) throw error;
        throw Error("Unable to read the workbook. Save a fresh .xlsx or CSV file.");
    }
    return selectionRows(rows);
}
