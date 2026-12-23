// Keep the PDF worker, recognition engine and language model on Recruvia's origin.
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { basename } from "node:path";

const output = "public/ocr";
mkdirSync(output, { recursive: true });
for (const asset of [
    "pdfjs-dist/build/pdf.worker.min.mjs",
    "tesseract.js/dist/worker.min.js",
    "tesseract.js/dist/worker.min.js.LICENSE.txt",
    ...["", "-simd", "-relaxedsimd"].map(variant => `tesseract.js-core/tesseract-core${variant}-lstm.wasm.js`),
    "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
]) {
    copyFileSync("node_modules/" + asset, output + "/" + basename(asset));
}
for (const dir of ["wasm", "standard_fonts", "cmaps"]) {
    cpSync("node_modules/pdfjs-dist/" + dir, output + "/" + dir, { recursive: true });
}
for (const pkg of ["pdfjs-dist", "tesseract.js", "tesseract.js-core"]) {
    const file = pkg === "tesseract.js" ? "LICENSE.md" : "LICENSE";
    copyFileSync("node_modules/" + pkg + "/" + file, output + "/" + pkg + "-LICENSE.txt");
}
