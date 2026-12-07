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
            <div className="min-h-screen bg-gray-50 flex items-center justify-center">
                <p className="text-gray-500">Loading...</p>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gray-50 flex flex-col justify-center items-center py-12 px-4 sm:px-6 lg:px-8">
            <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-sm border border-gray-100">
                <div className="text-center mb-8">
                    <h2 className="text-3xl font-extrabold text-gray-900">Welcome Back</h2>
                    <p className="text-sm text-gray-500 mt-2">Log in to the MITM Placement Portal</p>
                </div>

                <form onSubmit={handleLogin} className="space-y-5" autoComplete="off">
                    <div>
                        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" autoComplete="new-password" className="appearance-none rounded-md relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                    </div>
                    <div>
                        <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="new-password" className="appearance-none rounded-md relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                    </div>

                    <div className="text-right text-sm">
                        <Link href="/forgot-password" className="font-medium text-indigo-700 hover:underline">Forgot password?</Link>
                    </div>
                    {error && <div role="alert" className="text-sm text-red-600 font-medium">{error}</div>}

                    <button type="submit" disabled={loading} className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:bg-indigo-400">
                        {loading ? "Logging in..." : "Log in"}
                    </button>
                </form>

                <div className="mt-6 text-center text-sm">
                    <span className="text-gray-600">Need an account? </span>
                    <Link href="/register" className="text-indigo-600 hover:text-indigo-500 font-medium">Register here</Link>
                </div>
            </div>
        </div>
    );
}
