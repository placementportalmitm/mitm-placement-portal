"use client";

import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { getDashboardPath } from "@/lib/portal-access";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function Login() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [checkingSession, setCheckingSession] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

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
                if (!cancelled) setError(err instanceof Error ? err.message : "Unable to verify portal access.");
            }
            if (!cancelled) setCheckingSession(false);
        };
        void checkActiveSession();
        return () => { cancelled = true; };
    }, [router]);

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);

        const { data, error: authError } = await supabase.auth.signInWithPassword({
            email,
            password,
        });

        if (authError) {
            setError(authError.message);
            setLoading(false);
            return;
        }

        try {
            router.replace(await getDashboardPath(data.user.id));
        } catch (err) {
            setError(err instanceof Error ? err.message : "Unable to verify portal access.");
            setLoading(false);
        }
    };

    // Don't show login form while checking for existing session to prevent flash
    if (checkingSession) {
        return (
            <div role="status">
                <p className="text-gray-500">Loading...</p>
            </div>
        );
    }

    return (
        <main className="w-full max-w-sm text-slate-950">
            <div className="w-full">
                <div className="mb-7">
                    <h1 className="text-3xl font-bold tracking-tight">Welcome back</h1>
                    <p className="text-sm text-gray-500 mt-2">Log in to your placement dashboard.</p>
                </div>

                <form onSubmit={handleLogin} className="space-y-5">
                    <div>
                        <label className="mb-2 block text-sm font-semibold" htmlFor="email">Email address</label>
                        <input id="email" name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="username" className="block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-950 placeholder-slate-500 focus:border-indigo-600" />
                    </div>
                    <div>
                        <label className="mb-2 block text-sm font-semibold" htmlFor="password">Password</label>
                        <input id="password" name="password" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" className="block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-950 placeholder-slate-500 focus:border-indigo-600" />
                    </div>

                    <div className="text-right text-sm">
                        <Link href="/forgot-password" className="font-medium text-indigo-700 hover:underline">Forgot password?</Link>
                    </div>
                    {error && <div role="alert" className="text-sm text-red-600 font-medium">{error}</div>}

                    <button type="submit" disabled={loading} className="w-full rounded-lg bg-indigo-700 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60">
                        {loading ? "Logging in..." : "Log in"}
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
