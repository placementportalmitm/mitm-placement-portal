"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function Register() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [role, setRole] = useState<"student" | "hr">("student");
    const [loading, setLoading] = useState(false);
    const [confirmationSent, setConfirmationSent] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    const handleRegister = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);

        const { data, error: authError } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: { role },
            },
        });

        if (authError) {
            setError(authError.message);
            setLoading(false);
        } else if (data.session) {
            router.replace("/login");
        } else {
            setPassword("");
            setConfirmationSent(true);
            setLoading(false);
        }
    };

    return (
        <main className="w-full max-w-sm text-slate-950">
            <div className="w-full">
                <div className="mb-7">
                    <h1 className="text-3xl font-bold tracking-tight">Create an account</h1>
                    <p className="text-sm text-gray-500 mt-2">Choose how you’ll use Recruvia.</p>
                </div>

                {confirmationSent ? (
                    <p role="status" className="text-sm text-gray-700">Check your email for a confirmation link, then log in.</p>
                ) : <form onSubmit={handleRegister} className="space-y-5">
                    <fieldset>
                        <legend className="mb-2 text-sm font-semibold">Account type</legend>
                        <div className="flex items-center gap-5">
                            <label className="flex min-h-11 items-center gap-2 text-sm font-medium cursor-pointer">
                                <input type="radio" name="role" value="student" checked={role === "student"} onChange={() => setRole("student")} className="size-4 accent-indigo-600" />
                                Student
                            </label>
                            <label className="flex min-h-11 items-center gap-2 text-sm font-medium cursor-pointer">
                                <input type="radio" name="role" value="hr" checked={role === "hr"} onChange={() => setRole("hr")} className="size-4 accent-indigo-600" />
                                HR / Recruiter
                            </label>
                        </div>
                    </fieldset>

                    <div>
                        <label className="mb-2 block text-sm font-semibold" htmlFor="email">Email address</label>
                        <input id="email" name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="username" className="block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-950 placeholder-slate-500 focus:border-indigo-600" />
                    </div>
                    <div>
                        <label className="mb-2 block text-sm font-semibold" htmlFor="password">Password</label>
                        <input id="password" name="password" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (min 6 characters)" autoComplete="new-password" className="block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-950 placeholder-slate-500 focus:border-indigo-600" />
                    </div>

                    {error && <div role="alert" className="text-sm text-red-600 font-medium">{error}</div>}

                    <button type="submit" disabled={loading} className="w-full rounded-lg bg-indigo-700 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60">
                        {loading ? "Registering..." : "Register"}
                    </button>
                </form>}

                <div className="mt-6 text-center text-sm">
                    <span className="text-gray-600">Already have an account? </span>
                    <Link href="/login" className="text-indigo-600 hover:text-indigo-500 font-medium">Log in here</Link>
                </div>
            </div>
        </main>
    );
}
