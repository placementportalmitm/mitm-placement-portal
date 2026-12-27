"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { AccessDenied, getDashboardPath } from "@/lib/portal-access";

// RLS is authoritative on every operation. Clear a previously rendered page
// on return to the tab or at the next visible refresh, even with an old JWT.
export function AccessMonitor() {
    useEffect(() => {
        let running = false, disposed = false;
        async function check() {
            if (running || disposed || document.hidden) return;
            running = true;
            try {
                const session = (await supabase.auth.getSession()).data.session;
                if (!session || disposed) return;
                try {
                    const path = await getDashboardPath(session.user.id);
                    if (!disposed && path !== location.pathname) location.replace(path);
                } catch (error) {
                    if (disposed || !(error instanceof AccessDenied)) return;
                    const current = (await supabase.auth.getSession()).data.session;
                    if (disposed || current?.user.id !== session.user.id) return;
                    await supabase.auth.signOut({ scope: "local" });
                    if (!disposed) location.replace("/login");
                }
            } catch {
                // A network interruption is not an account decision.
            } finally { running = false; }
        }
        const interval = window.setInterval(check, 45000);
        document.addEventListener("visibilitychange", check);
        window.addEventListener("focus", check);
        return () => {
            disposed = true;
            clearInterval(interval);
            document.removeEventListener("visibilitychange", check);
            window.removeEventListener("focus", check);
        };
    }, []);
    return null;
}
