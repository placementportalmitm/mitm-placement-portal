"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Credentials } from "@/components/credentials";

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
                ) : <form aria-busy={loading} onSubmit={handleRegister} className="space-y-5">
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

                    <Credentials email={email} setEmail={setEmail} password={password} setPassword={setPassword} register/>

                    {error && <div role="alert" className="text-sm text-red-600 font-medium">{error}</div>}

                    <button type="submit" disabled={loading} className="w-full rounded-lg bg-indigo-700 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60">
                        {loading ? <><span className="rv-spinner"/>Registering...</> : <>Register <ArrowRight size={18}/></>}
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
