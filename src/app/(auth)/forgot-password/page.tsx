"use client";

import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";

export default function ForgotPassword() {
    const [pending, setPending] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState("");

    async function requestLink(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const email = String(new FormData(event.currentTarget).get("email")).trim();
        setPending(true);
        setError("");
        try {
            const { error } = await supabase.auth.resetPasswordForEmail(email, {
                redirectTo: new URL("/reset-password", window.location.origin).href,
            });
            if (error) throw error;
            setSent(true);
        } catch {
            setError("Unable to request a link. Wait a minute and try again.");
        } finally {
            setPending(false);
        }
    }

    return (
        <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4 text-gray-900">
            <section className="w-full max-w-md space-y-5 rounded-2xl border border-gray-100 bg-white p-8 shadow-sm">
                <h1 className="text-2xl font-bold">Forgot your password?</h1>
                {sent ? (
                    <p role="status">If that email is registered, check your inbox for a reset link. Open only the newest link.</p>
                ) : (
                    <form className="space-y-4" onSubmit={requestLink}>
                        <label className="block text-sm font-medium">Account email
                            <input name="email" type="email" autoComplete="email" required
                                className="mt-2 block w-full rounded-md border border-gray-300 p-3" />
                        </label>
                        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                        <button type="submit" disabled={pending} className="w-full rounded-md bg-indigo-600 p-3 font-semibold text-white disabled:opacity-50">
                            {pending ? "Requesting link…" : "Send reset link"}
                        </button>
                    </form>
                )}
                <Link className="block text-sm font-medium text-indigo-700 hover:underline" href="/login">Back to login</Link>
            </section>
        </main>
    );
}
