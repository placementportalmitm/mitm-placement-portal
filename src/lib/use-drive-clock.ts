import { useEffect, useState } from "react";

export function useDriveClock(jobs: ReadonlyArray<{ deadline: string }>) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const refresh = () => setNow(Date.now());
        const nextDeadline = jobs.reduce((next, job) => {
            const deadline = Date.parse(job.deadline);
            return deadline > now && deadline < next ? deadline : next;
        }, Infinity);
        // Browsers cap a single timeout at a signed 32-bit millisecond delay.
        const timer = Number.isFinite(nextDeadline)
            ? window.setTimeout(refresh, Math.min(Math.max(0, nextDeadline - Date.now()), 2_147_483_647))
            : undefined;
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [jobs, now]);

    return [now, setNow] as const;
}
