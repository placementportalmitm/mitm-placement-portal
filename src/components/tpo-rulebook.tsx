"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isRulebook, ruleProblem, type Rulebook } from "@/lib/placement-rules";

const action = "rounded-lg px-4 py-2.5 font-semibold disabled:opacity-50";
const primary = action + " bg-indigo-700 text-white hover:bg-indigo-800";
const secondary = action + " border border-slate-300 bg-white text-slate-700";
const stamp = (value: string | null) => value ? new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
}) + " IST" : "Original portal version";

export function TpoRulebook() {
    const [book, setBook] = useState<Rulebook | null>(null);
    const [draft, setDraft] = useState<string[]>([]);
    const [mode, setMode] = useState<"view" | "edit" | "review">("view");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [reload, setReload] = useState(0);

    useEffect(() => {
        const control = new AbortController();
        async function read() {
            const { data, error } = await supabase.rpc("tpo_rulebook").abortSignal(control.signal);
            if (control.signal.aborted) return;
            if (error || !isRulebook(data)) return setError("Could not load the current rulebook.");
            setBook(data);
            setMode("view");
        }
        void read();
        return () => control.abort();
    }, [reload]);

    function edit(rules: string[]) {
        setDraft([...rules]);
        setError("");
        setNotice("");
        setMode("edit");
    }

    async function save(operation: "publish" | "index") {
        if (!book || busy || (operation === "publish" && mode !== "review")) return;
        setBusy(true);
        setNotice("");
        setError("");
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) throw Error("Sign in again to continue.");
            const res = await fetch("/api/placement-rulebook", {
                method: "POST", cache: "no-store", signal: AbortSignal.timeout(40000),
                headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
                body: JSON.stringify({ action: operation, version: book.version, rules: operation === "publish" ? draft : book.rules }),
            });
            const data = await res.json();
            if (!res.ok || !isRulebook(data)) throw Error(data?.error || "Reload the rulebook to check publication.");
            setBook(data);
            setMode("view");
            setNotice(operation === "publish" ? "Version " + data.version + " is live in Ask Recruvia and new applications." : "Semantic search updated.");
        } catch (e) {
            setError(e instanceof Error && e.name === "Error" ? e.message : "Reload the current version before retrying.");
        } finally {
            setBusy(false);
        }
    }

    const editing = mode === "edit";
    const reviewing = mode === "review";
    const rules = mode === "view" ? book?.rules ?? [] : draft;
    const normalized = draft.map(r => r.trim());
    const problem = ruleProblem(normalized);
    const unchanged = JSON.stringify(book?.rules) === JSON.stringify(normalized);
    const removed = book?.rules.filter(r => !normalized.includes(r)) ?? [];

    return <section aria-label="Placement rulebook" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-800 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
                <h2 className="text-xl font-bold text-slate-950">{reviewing ? "Review version " + ((book?.version ?? 0) + 1) : "Placement rulebook"}</h2>
                {book && <p className="mt-1 text-slate-600">Published version {book.version} · {stamp(book.publishedAt)} · {book.rules.length} rules</p>}
            </div>
            {book && mode === "view" && <button className={primary} disabled={busy} onClick={() => edit(book.rules)}>Edit rulebook</button>}
        </div>
        {error && <div role="alert" className="my-4 rounded-lg bg-rose-50 p-3 text-rose-900">
            {error} <button className="font-semibold underline" onClick={() => {
                setError(""); setBook(null); setMode("view"); setReload(n => n + 1);
            }}>Reload published version and discard edits</button>
        </div>}
        {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 font-semibold text-emerald-900">{notice}</p>}
        {!book && !error && <p>Loading rules…</p>}
        {book && <>
            <div className="my-5 space-y-1 rounded-xl bg-indigo-50 p-4 leading-6 text-indigo-950">
                <p>Students see these rules in Ask Recruvia and accept every item when applying. Past receipts keep their original wording.</p>
                {mode !== "view" && <p>Use approved wording only. Editing text does not change the eligibility or offer checks in Supabase. Published rules go to Gemini for search. Leave out personal information.</p>}
                {book.indexed < book.rules.length && mode === "view" && <p>Some rules currently use keyword search only. <button disabled={busy}
                    className="font-bold underline" onClick={() => save("index")}>{busy ? "Indexing…" : "Retry semantic indexing"}</button></p>}
            </div>
            <ol className="divide-y divide-slate-200">{rules.map((rule,i) => <li key={i} className="flex items-start gap-3 py-3">
                <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">{i+1}</span>
                {editing ? <div className="min-w-0 flex-1">
                    <textarea className="w-full rounded-lg border border-slate-300 p-3" rows={2} aria-label={"Rule " + (i+1)}
                        maxLength={500} value={rule} onChange={e => setDraft(draft.map((item,j) => i===j ? e.target.value : item))} />
                    <div className="flex items-center justify-between gap-3 text-xs text-slate-600">
                        <span>{rule.length}/500</span>
                        <button className="font-semibold text-rose-700 disabled:opacity-50" disabled={draft.length===1}
                            onClick={() => setDraft(draft.filter((_,j) => i!==j))}>Remove rule {i+1}</button>
                    </div>
                </div> : <p className="leading-6 [overflow-wrap:anywhere]">
                    {reviewing && !book.rules.includes(rule) && <strong className="mr-2 text-indigo-700">New wording</strong>}{rule}
                </p>}
            </li>)}</ol>
            {reviewing && removed.length>0 && <div className="rounded-lg bg-amber-50 p-4 text-amber-950">
                <h3 className="font-semibold">Wording being replaced or removed</h3>
                {removed.map(r => <p className="mt-2 [overflow-wrap:anywhere]" key={r}>{r}</p>)}
            </div>}
            {editing && problem && <p role="alert" className="mt-3 text-rose-800">{problem}</p>}
            {mode !== "view" && <div className="mt-4 flex flex-wrap items-center gap-3">
                {editing ? <>
                    <button className={secondary} disabled={draft.length>=30} onClick={() => setDraft([...draft,""])}>Add rule</button>
                    <button className={primary} disabled={!!problem || unchanged} onClick={() => {setDraft(normalized); setMode("review");}}>Review changes</button>
                </> : <>
                    <button className={secondary} disabled={busy} onClick={() => setMode("edit")}>Back to editing</button>
                    <button className={primary} disabled={busy} onClick={() => save("publish")}>{busy ? "Publishing…" : "Publish version " + (book.version+1)}</button>
                </>}
                <button className={action} disabled={busy} onClick={() => {setMode("view"); setError("");}}>Cancel</button>
            </div>}
            {mode === "view" && <details className="mt-5 border-t border-slate-200 pt-4">
                <summary className="cursor-pointer font-semibold text-indigo-800">Version history</summary>
                {!book.history.length && <p className="mt-2 text-slate-600">No previous versions saved yet.</p>}
                {book.history.map(past => <details key={past.version} className="mt-3 rounded-lg border p-4">
                    <summary className="cursor-pointer font-semibold">Version {past.version} · {stamp(past.publishedAt)}</summary>
                    <ol className="my-3 list-decimal space-y-2 pl-5 [overflow-wrap:anywhere]">{past.rules.map((r,i) => <li key={i}>{r}</li>)}</ol>
                    <button className={secondary} disabled={busy} onClick={() => edit(past.rules)}>Use as draft</button>
                </details>)}
            </details>}
        </>}
    </section>;
}
