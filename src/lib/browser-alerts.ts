import { supabase } from "@/lib/supabase";

export function supportsAlerts() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function device(endpoint?: string, enabled?: boolean) {
    const { data, error } = await supabase.rpc("student_alert_device", {
        p_endpoint: endpoint ?? null, p_enabled: enabled ?? null,
    });
    if (error) throw error;
    return data as { publicKey: string | null; enabled: boolean };
}

async function subscription() {
    if (!supportsAlerts()) return null;
    const registration = await navigator.serviceWorker.getRegistration("/student");
    return registration?.pushManager.getSubscription() ?? null;
}

export async function hasAlerts() {
    const current = await subscription();
    return !!current && (await device(current.endpoint)).enabled;
}

export async function enableAlerts(signal: AbortSignal) {
    if (await Notification.requestPermission() !== "granted") return false;
    signal.throwIfAborted();
    const { publicKey } = await device();
    if (!publicKey) throw new Error("Alerts are still being configured.");
    const registration = await navigator.serviceWorker.register("/student-alerts.js", { scope: "/student" });
    if (!registration.active) {
        const worker = registration.installing ?? registration.waiting;
        if (!worker) throw new Error("No active worker");
        await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => reject(new Error("Worker activation timed out")), 10000);
            const activated = () => {
                if (worker.state !== "activated" && worker.state !== "redundant") return;
                clearTimeout(timer);
                worker.removeEventListener("statechange", activated);
                if (worker.state === "activated") resolve();
                else reject(new Error("Worker activation failed"));
            };
            worker.addEventListener("statechange", activated);
            activated();
        });
    }
    const current = await registration.pushManager.getSubscription();
    const sub = current ?? await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: publicKey,
    });
    signal.throwIfAborted();
    return (await device(sub.endpoint, true)).enabled;
}

export async function disableAlerts() {
    const sub = await subscription();
    if (!sub) return;
    try {
        await device(sub.endpoint, false);
    } finally {
        await sub.unsubscribe();
    }
}
