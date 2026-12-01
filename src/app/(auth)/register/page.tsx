"use client";

import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function Register() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [role, setRole] = useState("student");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    // Force clear inputs on page load to prevent browser caching/autofill
    useEffect(() => {
        setEmail("");
        setPassword("");
    }, []);

    const handleRegister = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);

        const { error: authError } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: { role },
            },
        });

        if (authError) {
            setError(authError.message);
            setLoading(false);
        } else {
            router.push(`/${role}`);
        }
    };

    return (
        <div className="min-h-screen bg-gray-50 flex flex-col justify-center items-center py-12 px-4 sm:px-6 lg:px-8">
            <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-sm border border-gray-100">
                <div className="text-center mb-8">
                    <h2 className="text-3xl font-extrabold text-gray-900">Create an Account</h2>
                    <p className="text-sm text-gray-500 mt-2">Join the MITM Placement Portal</p>
                </div>

                <form onSubmit={handleRegister} className="space-y-5" autoComplete="off">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-3">I am a...</label>
                        <div className="flex items-center gap-5">
                            <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                                <input type="radio" value="student" checked={role === "student"} onChange={(e) => setRole(e.target.value)} className="text-indigo-600 focus:ring-indigo-500" />
                                Student
                            </label>
                            <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                                <input type="radio" value="hr" checked={role === "hr"} onChange={(e) => setRole(e.target.value)} className="text-indigo-600 focus:ring-indigo-500" />
                                HR / Recruiter
                            </label>
                            <label className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
                                <input type="radio" value="tpo" checked={role === "tpo"} onChange={(e) => setRole(e.target.value)} className="text-indigo-600 focus:ring-indigo-500" />
                                TPO Admin
                            </label>
                        </div>
                    </div>

                    <div>
                        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" autoComplete="new-password" className="appearance-none rounded-md relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                    </div>
                    <div>
                        <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (min 6 characters)" autoComplete="new-password" className="appearance-none rounded-md relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm" />
                    </div>

                    {error && <div className="text-sm text-red-600 font-medium">{error}</div>}

                    <button type="submit" disabled={loading} className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:bg-indigo-400">
                        {loading ? "Registering..." : "Register"}
                    </button>
                </form>

                <div className="mt-6 text-center text-sm">
                    <span className="text-gray-600">Already have an account? </span>
                    <Link href="/login" className="text-indigo-600 hover:text-indigo-500 font-medium">Log in here</Link>
                </div>
            </div>
        </div>
    );
}