import { supabase } from "./supabase";

export const documents = {
    resume_url: { folder: "resume", label: "Résumé" },
    tenth_marks_url: { folder: "tenth", label: "10th marks card" },
    twelfth_marks_url: { folder: "twelfth", label: "12th marks card" },
    degree_marks_url: { folder: "degree", label: "Degree marks cards" },
} as const;

export type DocumentField = keyof typeof documents;
export type StudentDocuments = Record<DocumentField, string | null>;
export const documentFields = Object.keys(documents) as DocumentField[];
export const academicFields = documentFields.filter(field => field !== "resume_url");
export const studentFiles = supabase.storage.from("student-documents");

export function isDocumentPath(path: string): boolean {
    return /^[a-f0-9-]{36}\/(resume|tenth|twelfth|degree)\/[a-f0-9-]{36}\.pdf$/.test(path);
}

export async function uploadStudentDocument(userId: string, field: DocumentField, file: File) {
    const { folder, label } = documents[field];
    if (file.size > 5 * 1024 * 1024 || await file.slice(0, 5).text() !== "%PDF-") {
        throw new Error(`Choose a PDF up to 5 MB for ${label}.`);
    }
    const path = `${userId}/${folder}/${crypto.randomUUID()}.pdf`;
    const { error } = await studentFiles.upload(path, file, {
        contentType: "application/pdf", cacheControl: "0", upsert: false,
    });
    if (error) throw new Error(`Could not upload ${label}. Please try again.`);
    return path;
}

// Storage also checks the current profile link, including after an uncertain save response.
export async function discardUnusedUploads(paths: string[]) {
    const candidates = paths.filter(isDocumentPath);
    if (!candidates.length) return;
    const { error } = await studentFiles.remove(candidates);
    if (error) console.warn("Private document cleanup could not finish.");
}
