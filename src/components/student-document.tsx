"use client";

import { useState } from "react";
import { documents, isDocumentPath, studentFiles, type DocumentField } from "@/lib/student-documents";

type Props = {
    field: DocumentField;
    path: string | null;
};

export function DocumentDownload({ field, path }: Props) {
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    if (!path || !isDocumentPath(path)) return null;

    async function download(key: string) {
        setLoading(true);
        setFailed(false);
        try {
            const { data, error } = await studentFiles.download(key);
            if (error || !data || await data.slice(0, 5).text() !== "%PDF-") {
                setFailed(true);
                return;
            }
            const url = URL.createObjectURL(data);
            const link = document.createElement("a");
            link.href = url;
            link.download = `${documents[field].folder}.pdf`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch {
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="mt-1">
            <button type="button" disabled={loading} onClick={() => download(path)}
                className="text-sm font-semibold text-indigo-700 hover:underline disabled:opacity-60">
                {loading ? "Downloading…" : `Download ${documents[field].label}`}
            </button>
            {failed && <p role="alert" className="text-xs text-red-700">PDF unavailable. Refresh and try again.</p>}
        </div>
    );
}

export function DocumentInput({ field, path, disabled }: Props & { disabled: boolean }) {
    return (
        <>
            <input type="file" name={field} aria-label={documents[field].label} accept=".pdf,application/pdf"
                disabled={disabled} className="w-full text-sm text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-100 file:px-3 file:py-2 file:font-medium file:text-indigo-800" />
            <DocumentDownload field={field} path={path} />
        </>
    );
}
