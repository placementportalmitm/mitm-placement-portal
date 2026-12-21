import { extractText, getDocumentProxy } from "unpdf";

export function ownResume(path: unknown, student: string): path is string {
    return typeof path === "string" && path.startsWith(student + "/resume/")
        && /^[a-f0-9-]{36}\/resume\/[a-f0-9-]{36}\.pdf$/.test(path);
}

export async function resumeText(file: Blob) {
    if (!file.size || file.size > 5 * 1024 * 1024 || await file.slice(0, 5).text() !== "%PDF-") return null;
    try {
        const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), { verbosity: 0 });
        try {
            if (pdf.numPages > 10) return null;
            const { text } = await extractText(pdf);
            // A scan with no text layer must not appear to be a zero match.
            const pages = text.map(page => page.normalize("NFKC").replace(/\u00ad/g, "").replace(/\s+/g, " ").trim());
            if (pages.some(page => !page) || pages.join(" ").length > 60000) return null;
            const content = pages.join("\n");
            if ((content.match(/\p{L}/gu) ?? []).length < 40) return null;
            return content;
        } finally {
            await pdf.loadingTask.destroy();
        }
    } catch {
        return null;
    }
}
