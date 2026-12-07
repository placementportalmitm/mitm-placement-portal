"use client";

import { createClient } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

// A stale link must never fall back to the portal account already signed in on this device.
async function openRecoveryLink() {
    const params = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(window.history.state, "", window.location.pathname);
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    if (params.get("type") !== "recovery" || params.has("error") || !access_token || !refresh_token) return null;

    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "recruvia-recovery" },
    });
    const { data, error } = await client.auth.setSession({ access_token, refresh_token });
    if (error || !data.user?.email) return null;
    return { client, email: data.user.email };
}

export default function ResetPassword() {
    const link = useRef<ReturnType<typeof openRecoveryLink> | null>(null);
    const [account, setAccount] = useState<Awaited<ReturnType<typeof openRecoveryLink>>>();
    const [pending, setPending] = useState(false);
    const [done, setDone] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        link.current ??= openRecoveryLink().catch(() => null);
        link.current.then(result => { if (active) setAccount(result); });
        return () => { active = false; };
    }, []);

    async function savePassword(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!account || pending) return;
        const form = new FormData(event.currentTarget);
        const password = String(form.get("password"));
        if (password !== form.get("confirm")) {
            setError("The passwords do not match.");
            return;
        }
        setPending(true);
        setError("");
        try {
            const { error } = await account.client.auth.updateUser({ password });
            if (error) {
                if (error.status === 401 || error.status === 403) setAccount(null);
                else setError(error.message);
                return;
            }
            setDone(true);
            await account.client.auth.signOut({ scope: "global" }).catch(() => undefined);
        } catch {
            setError("Could not confirm the password change. Try signing in or request a new link.");
        } finally {
            setPending(false);
        }
    }

    return (
        <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4 text-gray-900">
            <section className="w-full max-w-md space-y-5 rounded-2xl border border-gray-100 bg-white p-8 shadow-sm">
                <h1 className="text-2xl font-bold">Reset password</h1>
                {done ? <p role="status">Password changed. Sign in with your new password.</p>
                    : account === undefined ? <p role="status">Checking your link…</p>
                    : !account ? <p role="alert">This link is invalid or expired. <Link href="/forgot-password" className="text-indigo-700 underline">Request a new link</Link></p>
                    : (
                        <form onSubmit={savePassword} className="space-y-4">
                            <p className="break-words text-sm text-gray-600">Choose a new password for {account.email}.</p>
                            <label className="block text-sm font-medium">New password (at least 8 characters)
                                <input type="password" name="password" required minLength={8} autoComplete="new-password"
                                    className="mt-2 block w-full rounded-md border border-gray-300 p-3" />
                            </label>
                            <label className="block text-sm font-medium">Confirm password
                                <input type="password" name="confirm" required minLength={8} autoComplete="new-password"
                                    className="mt-2 block w-full rounded-md border border-gray-300 p-3" />
                            </label>
                            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                            <button disabled={pending} className="w-full rounded-md bg-indigo-600 p-3 font-semibold text-white disabled:opacity-50">
                                {pending ? "Saving…" : "Change password"}
                            </button>
                        </form>
                    )}
                <Link className="block text-sm font-medium text-indigo-700 hover:underline" href="/login">Back to login</Link>
            </section>
        </main>
    );
}
