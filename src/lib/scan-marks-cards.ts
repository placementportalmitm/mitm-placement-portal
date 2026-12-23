import type { Worker as OcrWorker } from "tesseract.js";
import { cards, needsOcr, readMarks, titles, type Card, type PageReading, type Reading } from "./academic-ocr";
import { isDocumentPath, studentFiles, type StudentDocuments } from "./student-documents";

export type Scan = Reading & { previews: Blob[] };
const fallback = (detail: string, previews: Blob[] = []): Scan => ({ method: "manual", value: null, detail, previews });
const root = "/ocr/";
const pageLimit = 12;

export async function scanCards(student: Omit<StudentDocuments, "resume_url"> & { id: string }, signal: AbortSignal,
    progress: (message: string) => void, report: (kind: Card, scan: Scan) => void) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = root + "pdf.worker.min.mjs";
    let worker: OcrWorker | undefined;

    function release() {
        void worker?.terminate();
        worker = undefined;
    }

    async function recognize(canvas: HTMLCanvasElement): Promise<PageReading> {
        if (!worker) {
            const { createWorker, OEM } = await import("tesseract.js");
            signal.throwIfAborted();
            worker = await createWorker("eng", OEM.LSTM_ONLY, {
                workerPath: root + "worker.min.js", workerBlobURL: false,
                corePath: root, langPath: root, cacheMethod: "none",
                errorHandler: () => { /* Errors are reported as a manual check below. */ },
            });
        }
        signal.throwIfAborted();
        const { data } = await worker.recognize(canvas);
        return { method: "ocr", text: data.text, confidence: data.confidence };
    }

    async function scan(kind: Card): Promise<Scan> {
        const path = student[`${kind}_marks_url`];
        if (!path) return { ...fallback("Upload required."), method: "missing" };
        if (!isDocumentPath(path) || !path.startsWith(student.id + "/" + kind + "/")) return fallback("Check the file link.");
        const { data, error } = await studentFiles.download(path);
        signal.throwIfAborted();
        if (error || !data || data.size > 5242880 || await data.slice(0, 5).text() !== "%PDF-") {
            return fallback("PDF unavailable. Check the upload.");
        }
        const task = pdfjs.getDocument({
            data: new Uint8Array(await data.arrayBuffer()),
            maxImageSize: 20000000,
            wasmUrl: root + "wasm/", standardFontDataUrl: root + "standard_fonts/",
            cMapUrl: root + "cmaps/", cMapPacked: true,
        });
        const stop = () => { void task.destroy(); };
        signal.addEventListener("abort", stop, { once: true });
        const previews: Blob[] = [];
        const pages: PageReading[] = [];
        try {
            const doc = await task.promise;
            if (doc.numPages > pageLimit) return fallback("More than 12 pages. Review the original PDF.");
            for (let i = 1; i <= doc.numPages; i++) {
                signal.throwIfAborted();
                const info = titles[kind] + " · page " + i + " of " + doc.numPages;
                progress("Reading " + info);
                const page = await doc.getPage(i);
                const base = page.getViewport({ scale: 1 });
                const scale = Math.min(3, 2800 / Math.max(base.width, base.height), Math.sqrt(4000000 / (base.width * base.height)));
                const viewport = page.getViewport({ scale });
                const canvas = document.createElement("canvas");
                canvas.width = Math.ceil(viewport.width);
                canvas.height = Math.ceil(viewport.height);
                try {
                    await page.render({ viewport, canvas }).promise;
                    signal.throwIfAborted();
                    const preview = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", 0.86));
                    if (preview) previews.push(preview);
                    const content = await page.getTextContent();
                    const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
                    if (!needsOcr(kind, text)) {
                        pages.push({ method: "text", text });
                    } else {
                        progress("Recognizing " + info);
                        pages.push(await recognize(canvas));
                    }
                } finally {
                    canvas.width = canvas.height = 0;
                    page.cleanup();
                }
            }
            return { ...readMarks(kind, pages), previews };
        } catch {
            return fallback("Could not read every page. Check the original PDF.", previews);
        } finally {
            signal.removeEventListener("abort", stop);
            if (!signal.aborted) await task.destroy();
        }
    }

    signal.addEventListener("abort", release, { once: true });
    try {
        for (const kind of cards) {
            signal.throwIfAborted();
            progress("Loading " + titles[kind] + " marks card");
            const result = await scan(kind).catch(() => fallback("Scan unavailable. Check the original PDF."));
            signal.throwIfAborted();
            report(kind, result);
        }
    } finally {
        signal.removeEventListener("abort", release);
        release();
    }
}
