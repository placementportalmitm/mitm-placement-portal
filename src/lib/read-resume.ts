import type { Worker } from "tesseract.js";
import { extractResume } from "./resume-import";

const root = "/ocr/";
export async function readResume(file: Blob, signal: AbortSignal, progress: (message: string) => void) {
    const pdf = await import("pdfjs-dist");
    signal.throwIfAborted();
    pdf.GlobalWorkerOptions.workerSrc = root + "pdf.worker.min.mjs";
    const task = pdf.getDocument({
        data: new Uint8Array(await file.arrayBuffer()),
        maxImageSize: 20000000, wasmUrl: root + "wasm/", standardFontDataUrl: root + "standard_fonts/",
        cMapUrl: root + "cmaps/", cMapPacked: true,
    });
    let worker: Worker | undefined;
    let destroyed = false;
    const stop = () => {
        if (!destroyed) void task.destroy();
        destroyed = true;
        void worker?.terminate();
        worker = undefined;
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
        signal.throwIfAborted();
        const doc = await task.promise;
        if (doc.numPages > 10) throw new RangeError("Choose a résumé of 10 pages or fewer.");
        const pages: string[] = [];
        let scanned = false;
        for (let i = 1; i <= doc.numPages; i++) {
            signal.throwIfAborted();
            const position = "page " + i + " of " + doc.numPages;
            progress("Reading " + position);
            const page = await doc.getPage(i);
            try {
                const { items } = await page.getTextContent();
                let text = items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join("");
                if (text.replace(/\s/g, "").length < 20) {
                    scanned = true;
                    progress("Recognising text on " + position);
                    if (!worker) {
                        const { createWorker, OEM } = await import("tesseract.js");
                        signal.throwIfAborted();
                        worker = await createWorker("eng", OEM.LSTM_ONLY, {
                            workerPath: root + "worker.min.js", workerBlobURL: false,
                            corePath: root, langPath: root, cacheMethod: "none",
                            errorHandler: () => { /* The review screen handles unreadable scans. */ },
                        });
                    }
                    signal.throwIfAborted();
                    const base = page.getViewport({scale: 1});
                    const scale = Math.min(3, 2500 / Math.max(base.width, base.height), Math.sqrt(3500000 / (base.width * base.height)));
                    const viewport = page.getViewport({scale});
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.ceil(viewport.width);
                    canvas.height = Math.ceil(viewport.height);
                    try {
                        await page.render({canvas, viewport}).promise;
                        signal.throwIfAborted();
                        text = (await worker.recognize(canvas)).data.text;
                    } finally {
                        canvas.width = canvas.height = 0;
                    }
                }
                pages.push(text);
                if (pages.join("").length > 60000) throw new RangeError("Choose a shorter résumé with less than 60,000 characters.");
            } finally {
                page.cleanup();
            }
        }
        signal.throwIfAborted();
        return { items: extractResume(pages), scanned };
    } finally {
        signal.removeEventListener("abort", stop);
        stop();
    }
}
