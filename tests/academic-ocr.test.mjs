import test from "node:test";
import assert from "node:assert/strict";
import { comparison, formatMark, needsOcr, readMarks } from "../src/lib/academic-ocr.ts";

const pdf = text => ({ method: "text", text });
const scan = (text, confidence = 91) => ({ method: "ocr", text, confidence });

test("School totals are rounded to the displayed precision and preserve the source page", () => {
    const mark = readMarks("tenth", [pdf("SSLC"), scan("Grand total: 552 / 625")]);
    assert.deepEqual(mark, { value: 88.32, method: "ocr", detail: "552 out of 625", page: 2 });
    assert.equal(formatMark("tenth", mark.value), "88.32%");
    assert.equal(comparison(mark, 88.32), "Matches");
    assert.equal(comparison(mark, 88.33), "Mismatch");
    assert.equal(comparison(mark, null), "Missing mark");
    assert.equal(readMarks("twelfth", [pdf("II PUC\nMarks obtained: 565 out of 600")]).value, 94.17);
    assert.equal(readMarks("twelfth", [scan("Class XII\nOverall percentage: 89.50 %")]).value, 89.5);
    assert.equal(readMarks("tenth", [pdf("Percentage of marks: 0")]).value, 0);
    assert.equal(readMarks("tenth", [scan("SSLC\nMaximum marks: 625\nTotal marks obtained: 550")]).value, 88);
    assert.equal(needsOcr("degree", "SGPA 9.80"), true);
    assert.equal(needsOcr("twelfth", "Class X\nPercentage: 90"), false);
    assert.equal(needsOcr("degree", "CGPA 8.0 / 4"), false);
});

test("Only cumulative scores on a ten-point scale qualify as degree CGPA", () => {
    const mark = readMarks("degree", [scan("SGPA: 9.15   CGPA: 8.00 / 10")]);
    assert.equal(mark.value, 8);
    assert.equal(formatMark("degree", mark.value), "8.00 / 10");
    assert.equal(readMarks("degree", [pdf("Cumulative Grade Point Average (CGPA): 8.45")]).value, 8.45);
    for (const text of ["SGPA: 9.15", "Percentage: 83%", "CGPA 3.9/4", "CGPA: 11", "CGPA: 9.1%", "CGPA: 8.O5", "CGPA: 8.753"]) {
        assert.equal(readMarks("degree", [pdf(text)]).value, null, text);
    }
});

test("Conflicting pages, wrong class, low confidence and implausible totals require manual review", () => {
    for (const [kind, pages] of [
        ["degree", [pdf("CGPA: 8.21"), scan("CGPA: 8.65")]],
        ["twelfth", [pdf("Class X\nPercentage: 78")]],
        ["tenth", [scan("Percentage: 91%", 40)]],
        ["tenth", [pdf("Total: 399/500\nPercentage: 90%")]],
        ...["", "Percentage: 108%", "Maths: 90%", "Rank percentile: 99", "Total: 650/625", "Total marks: 400/0"].map(x => ["tenth", [pdf(x)]]),
    ]) {
        const mark = readMarks(kind, pages);
        assert.equal(mark.value, null);
        assert.equal(comparison(mark, 85), "Check manually");
    }
    assert.equal(comparison({ method: "missing", value: null }, 85), "Missing PDF");
});
