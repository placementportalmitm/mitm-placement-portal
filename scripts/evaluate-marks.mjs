// Rasterize clean, fictional summaries locally. No files or network required
// after installing the locked dependencies and running prepare-ocr.mjs.
import sharp from "sharp";
import { resolve } from "node:path";
import { createWorker, OEM } from "tesseract.js";
import { comparison, readMarks } from "../src/lib/academic-ocr.ts";

const cases = [
    ["tenth", "Class 10", "Percentage: 87%", 87, 90],
    ["tenth", "SSLC", "Total marks: 552 / 600", 92, 92],
    ["twelfth", "Class 12", "Percentage: 82.5%", 82.5, 82.5],
    ["twelfth", "II PUC", "Marks obtained: 510 out of 600", 85, 80],
    ["degree", "Final semester", "CGPA: 8.20 / 10", 8.2, 8.2],
    ["degree", "Degree", "Cumulative Grade Point Average: 7.5", 7.5, 8],
    ["tenth", "Class 12", "Percentage: 91%", null, 91],
    ["degree", "Semester result", "SGPA: 9.6", null, 9.6],
    ["degree", "Degree", "CGPA: 3.6 / 4", null, 3.6],
    ["twelfth", "Class 12", "Physics: 84%", null, 84],
];
const worker = await createWorker("eng",OEM.LSTM_ONLY,{langPath:resolve("public/ocr"),cacheMethod:"none"});
const results = [];
try {
    for (const [card,title,summary,expected,declared] of cases) {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="340">' +
            '<rect width="100%" height="100%" fill="white"/>' +
            '<g font-family="Arial" font-size="52" fill="black">' +
            '<text x="60" y="110">' + title + '</text><text x="60" y="230">' + summary + '</text></g></svg>';
        const png = await sharp(Buffer.from(svg)).png().toBuffer();
        const {data} = await worker.recognize(png);
        const reading = readMarks(card,[{method:"ocr", text:data.text, confidence:data.confidence}]);
        const status = comparison(reading,declared);
        const intended = expected === null ? "Check manually" : expected === declared ? "Matches" : "Mismatch";
        results.push({card,summary,expected,actual:reading.value,status,pass:reading.value===expected && status===intended});
    }
} finally { await worker.terminate(); }
console.table(results);
console.log("Expected outcomes",results.filter(r=>r.pass).length,"of",results.length);
if (results.some(r=>!r.pass)) process.exitCode=1;
