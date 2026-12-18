import { useEffect, useEffectEvent, useState } from "react";
import { supabase } from "./supabase";

// Subscribe even when a drive has no applicants yet. A signal only requests a
// fresh, RLS-checked snapshot. Never accept applicant details from the socket.
export function useDriveUpdates(jobId: string | null, refresh: () => Promise<void>) {
    const [connectedJob, setConnectedJob] = useState<string | null>(null);
    const reload = useEffectEvent(refresh);

    useEffect(() => {
        if (!jobId) return;
        let active = true;
        let connected = false;
        let running = false;
        let pending = false;
        let timer: number | undefined;

        async function sync() {
            timer = undefined;
            if (!active || running) return;
            running = true;
            pending = false;
            try {
                await reload();
            } finally {
                running = false;
                if (pending) requestSync();
            }
        }

        function requestSync() {
            if (!active) return;
            pending = true;
            if (!running && timer === undefined) timer = window.setTimeout(sync, 120);
        }

        function connection(ready: boolean) {
            if (!active) return;
            connected = ready;
            setConnectedJob(ready ? jobId : null);
            // Recover changes committed before subscribing or while disconnected.
            if (ready) requestSync();
        }

        const channel = supabase.channel("drive-applicants-" + jobId + "-" + crypto.randomUUID())
            .on("postgres_changes", {
                event: "*", schema: "public", table: "recruitment_board_updates", filter: "job_id=eq." + jobId,
            }, requestSync)
            .on("system", {}, message => {
                if (message.extension === "postgres_changes") connection(message.status === "ok");
            })
            .subscribe(status => {
                if (status !== "SUBSCRIBED") connection(false);
            });

        const visible = () => { if (!document.hidden) requestSync(); };
        const fallback = window.setInterval(() => { if (!connected) visible(); }, 30000);
        window.addEventListener("online", requestSync);
        document.addEventListener("visibilitychange", visible);
        return () => {
            active = false;
            window.clearTimeout(timer);
            window.clearInterval(fallback);
            document.removeEventListener("visibilitychange", visible);
            window.removeEventListener("online", requestSync);
            void supabase.removeChannel(channel);
        };
    }, [jobId]);

    return !!jobId && jobId === connectedJob;
}
