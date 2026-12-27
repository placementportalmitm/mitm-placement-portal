"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { discoveryCounts, discoveryRequest, queryHint, type DiscoveryHit, type DiscoveryResult } from "@/lib/candidate-discovery";

export type DiscoveryState = { roster: string; result: DiscoveryResult } | null;
type Props = {
    job: { id: string; required_skills: string[] };
    roster: string;
    search: DiscoveryState;
    onChange: (value: DiscoveryState) => void;
};

export function CandidateDiscovery({ job, roster, search, onChange }: Props) {
    const [query, setQuery] = useState(search?.result.query ?? "");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const request = useRef<AbortController | null>(null);
    const result = search?.result;
    const counts = discoveryCounts(result?.hits ?? []);
    const stale = search && search.roster !== roster;
    const suggestion = job.required_skills?.slice(0, 5).join(", ");
    useEffect(() => () => request.current?.abort(), []);

    // Limit the lifetime of snippets in an open tab after a student withdraws.
    const expire = useEffectEvent(() => {
        onChange(null);
        setError("Results expired. Search again for the latest shared details.");
    });
    useEffect(() => {
        if (!result) return;
        const timer = window.setTimeout(() => expire(), 120000);
        return () => window.clearTimeout(timer);
    }, [result]);

    function reset() {
        request.current?.abort();
        request.current = null;
        setQuery("");
        setPending(false);
        setError("");
        onChange(null);
    }

    async function discover(event: React.FormEvent) {
        event.preventDefault();
        if (request.current) return;
        const input = discoveryRequest({ job: job.id, query });
        if (!input) return setError(queryHint);
        setError("");
        setPending(true);
        const current = new AbortController();
        request.current = current;
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) throw new Error("Sign in again to search.");
            const response = await fetch("/api/candidate-discovery", {
                method: "POST", cache: "no-store",
                signal: AbortSignal.any([current.signal, AbortSignal.timeout(25000)]),
                headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
                body: JSON.stringify(input),
            });
            const data = await response.json();
            if (!response.ok || !Array.isArray(data?.hits)) throw new Error(data?.error || "Search unavailable. Try again.");
            if (!current.signal.aborted) onChange({ result: data, roster });
        } catch (failure) {
            if (!current.signal.aborted) setError(failure instanceof Error && failure.name === "Error"
                ? failure.message : "Could not reach candidate discovery. Please retry.");
        } finally {
            if (request.current === current) {
                request.current = null;
                setPending(false);
            }
        }
    }

    return <section aria-label="Candidate discovery" className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-bold text-indigo-950">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6M7 10h6m-3-3v6" />
                </svg>Candidate discovery
            </h3>
            {suggestion && suggestion.length <= 300 && <button type="button" disabled={pending}
                onClick={() => { setQuery(suggestion); setError(""); }}
                className="text-xs font-semibold text-indigo-700 hover:underline disabled:opacity-50">Use drive skills</button>}
        </div>
        <form onSubmit={discover} className="flex flex-col gap-2 sm:flex-row">
            <textarea role="searchbox" aria-label="Describe skills to discover applicants" rows={1} maxLength={300} value={query}
                disabled={pending} onChange={event => { setQuery(event.target.value); setError(""); }}
                onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                    }
                }}
                className="min-w-0 flex-1 resize-y rounded-lg border border-indigo-200 bg-white px-3 py-2.5 text-slate-950 [field-sizing:content] focus:outline-indigo-600"
                placeholder="e.g. Build dashboards from sales data" />
            <button disabled={pending || !query.trim()} className="rounded-lg bg-indigo-700 px-4 py-2.5 font-semibold text-white enabled:hover:bg-indigo-800 disabled:opacity-50">
                {pending ? "Searching…" : "Find candidates"}
            </button>
            {(pending || result || error) && <button type="button" onClick={reset}
                className="px-2 py-2 font-semibold text-indigo-800 hover:underline">{pending ? "Cancel search" : "Clear discovery"}</button>}
        </form>
        <p className="text-xs leading-5 text-slate-600">Search this drive’s applicants by profile skills and optional student-confirmed résumé and project details. Gemini processes your query. Omit personal details.</p>
        {error && <p role="alert" className="font-medium text-red-800">{error}</p>}
        {stale ? <p role="status" className="font-medium text-amber-900">Applicants or skills changed. Search again or clear discovery.</p> :
            result && <div role="status" className="space-y-1 border-t border-indigo-200 pt-3 leading-5">
                <p className="font-semibold text-indigo-950">{result.hits.length} {result.hits.length === 1 ? "match" : "matches"} for “{result.query}” before filters</p>
                {result.hits.length ? <div className="flex flex-wrap gap-2 py-2 text-xs font-semibold">
                    {counts.both > 0 && <span className="rounded-lg bg-teal-100 px-2.5 py-1 text-teal-900">{counts.both} · Both signals</span>}
                    {counts.keywords > 0 && <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-800">{counts.keywords} · Keyword only</span>}
                    {counts.related > 0 && <span className="rounded-lg bg-violet-100 px-2.5 py-1 text-violet-900">{counts.related} · Related only</span>}
                </div> : <p className="py-1">Try one skill, a common abbreviation or a short description of the work. Clear discovery to see all applicants.</p>}
                {counts.related > 0 && <p className="text-xs text-slate-700">Related results have no direct keyword match. Check the applicant’s evidence before deciding.</p>}
                {!result.semantic ? <p className="text-amber-900">Gemini unavailable. Showing keyword matches only.</p> :
                    <p className="text-xs text-slate-700">Keyword and semantic ranks have equal weight. Semantic search covered {result.indexed} of {result.profiles} profiles. Job match percentages stay unchanged.</p>}
            </div>}
    </section>;
}

export function DiscoveryEvidence({ hit, position }: { hit: DiscoveryHit; position: number }) {
    return <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs lg:col-span-4 lg:col-start-2">
        <span className="rounded-md bg-indigo-100 px-2 py-1 font-bold text-indigo-900">Search rank #{position}</span>
        {hit.fts_rank && <span className="font-medium text-teal-800">Keyword #{hit.fts_rank}{hit.evidence.length > 0 && " · Profile skills · " + hit.evidence.join(", ")}</span>}
        {hit.semantic_rank && <span className="font-medium text-violet-800">Semantic #{hit.semantic_rank}{hit.semantic_source && " · " + hit.semantic_source}</span>}
        {hit.resume_matches?.map(label => <span key={label} className="w-full text-slate-800 [overflow-wrap:anywhere]"><strong>Student-confirmed résumé</strong> · {label}</span>)}
        {hit.project_matches?.map(label => <span key={label} className="w-full text-slate-800 [overflow-wrap:anywhere]"><strong>Student-confirmed project</strong> · {label}</span>)}
        {!hit.fts_rank && <span className="text-slate-600">Related concepts only. Verify the profile before deciding.</span>}
    </div>;
}
