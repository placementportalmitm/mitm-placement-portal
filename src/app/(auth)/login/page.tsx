"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { AccessDenied, getDashboardPath } from "@/lib/portal-access";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Credentials } from "@/components/credentials";

export default function Login() {
    const form = useRef<HTMLFormElement>(null);
    const [active, setActive] = useState(false);
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(false);
    const [checkingSession, setCheckingSession] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    const clearCredentials = useCallback(() => {
        // Clear the DOM synchronously before a history snapshot. Remounting also
        // resets the password visibility toggle when returning from the cache.
        form.current?.reset();
        setActive(false);
        setRevision(n => n + 1);
    }, []);

    useEffect(() => {
        const restore = (event: PageTransitionEvent) => {
            if (event.persisted) clearCredentials();
        };
        window.addEventListener("pagehide", clearCredentials);
        window.addEventListener("pageshow", restore);
        return () => {
            window.removeEventListener("pagehide", clearCredentials);
            window.removeEventListener("pageshow", restore);
        };
    }, [clearCredentials]);

    useEffect(() => {
        let cancelled = false;
        const checkActiveSession = async () => {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (session) {
                    const path = await getDashboardPath(session.user.id);
                    if (!cancelled) router.replace(path);
                    return;
                }
            } catch (err) {
                if (!cancelled && err instanceof AccessDenied) await supabase.auth.signOut({ scope: "local" });
                if (!cancelled) setError(err instanceof Error ? err.message : "Unable to verify portal access.");
            }
            if (!cancelled) setCheckingSession(false);
        };
        void checkActiveSession();
        return () => { cancelled = true; };
    }, [router]);

    const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!active || loading) return;
        const fields = new FormData(e.currentTarget);
        clearCredentials();
        setLoading(true);
        setError(null);

        try {
            const { data, error: authError } = await supabase.auth.signInWithPassword({
                email: String(fields.get("email")).trim(),
                password: String(fields.get("password")),
            });
            if (authError) throw authError;
            router.replace(await getDashboardPath(data.user.id));
        } catch (err) {
            if (err instanceof AccessDenied) await supabase.auth.signOut({ scope: "local" });
            setError(err instanceof Error ? err.message : "Unable to verify portal access.");
            setLoading(false);
        }
    };

    // Don't show login form while checking for existing session to prevent flash
    if (checkingSession) {
        return (
            <div role="status">
                <p className="rv-auth-load"><span className="rv-spinner"/>Checking your session…</p>
            </div>
        );
    }

    return (
        <main className="w-full max-w-sm text-slate-950">
            <div className="w-full">
                <div className="mb-7">
                    <h1 className="text-3xl font-bold tracking-tight">Welcome back</h1>
                    <p className="text-sm text-gray-500 mt-2">Log in to your Recruvia account.</p>
                </div>

                <form ref={form} autoComplete="off" method="post" aria-busy={loading} onSubmit={handleLogin}
                    onInput={event => { if (!active) event.currentTarget.reset(); }} className="space-y-5">
                    <Credentials key={revision} active={active} activate={() => {
                        if (loading) return;
                        form.current?.reset();
                        setActive(true);
                    }}/>

                    <div className="text-right text-sm">
                        <Link href="/forgot-password" className="font-medium text-indigo-700 hover:underline">Forgot password?</Link>
                    </div>
                    {error && <div role="alert" className="text-sm text-red-600 font-medium">{error}</div>}

                    <button type="submit" disabled={loading || !active} className="w-full rounded-lg bg-indigo-700 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60">
                        {loading ? <><span className="rv-spinner"/>Logging in...</> : <>Log in <ArrowRight size={18}/></>}
                    </button>
                </form>

                <div className="mt-6 text-center text-sm">
                    <span className="text-gray-600">Need an account? </span>
                    <Link href="/register" className="text-indigo-600 hover:text-indigo-500 font-medium">Register here</Link>
                </div>
            </div>
        </main>
    );
}
