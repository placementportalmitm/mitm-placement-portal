"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

export function useDriveBookmarks(studentId: string) {
    const [saved, setSaved] = useState<Set<string>>(new Set());
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const [pending, setPending] = useState<Set<string>>(new Set());
    const writes = useRef(new Set<string>());
    const revision = useRef(0);

    const reload = useCallback(async () => {
        if (writes.current.size) return;
        const request = ++revision.current;
        const result = await supabase.from("drive_bookmarks").select("job_id").eq("student_id", studentId);
        if (request !== revision.current) return;
        if (result.error) {
            setError("Couldn’t refresh saved drives. You can still browse campus drives.");
            return;
        }
        setSaved(new Set(result.data.map(row => row.job_id)));
        setReady(true);
        setError("");
    }, [studentId]);

    useEffect(() => {
        let active = true;
        const refresh = () => { if (active && !document.hidden) void reload(); };
        queueMicrotask(refresh);
        document.addEventListener("visibilitychange", refresh);
        window.addEventListener("online", refresh);
        return () => {
            active = false;
            document.removeEventListener("visibilitychange", refresh);
            window.removeEventListener("online", refresh);
        };
    }, [reload]);

    async function toggle(jobId: string) {
        if (!ready || writes.current.has(jobId)) return;
        const removing = saved.has(jobId);
        // An older read must never undo a save that has just completed.
        revision.current++;
        writes.current.add(jobId);
        setPending(new Set(writes.current));
        setError("");
        try {
            const result = removing
                ? await supabase.from("drive_bookmarks").delete().eq("student_id", studentId).eq("job_id", jobId)
                : await supabase.from("drive_bookmarks").insert({ job_id: jobId });
            // Another tab may already have saved this drive.
            if (result.error && (removing || result.error.code !== "23505")) throw result.error;
            setSaved(previous => {
                const next = new Set(previous);
                if (removing) next.delete(jobId);
                else next.add(jobId);
                return next;
            });
        } catch {
            setError("Couldn’t confirm the bookmark change. Refresh saved drives and try again.");
        } finally {
            writes.current.delete(jobId);
            setPending(new Set(writes.current));
        }
    }

    return { saved, ready, error, pending, reload, toggle };
}
