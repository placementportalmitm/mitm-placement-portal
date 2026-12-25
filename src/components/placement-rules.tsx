"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { acceptanceFor, isPlacementRules, type Acceptance, type PlacementRules } from "@/lib/placement-rules";
import type { StudentDrive } from "./drive-details";

type Props = {
    drive: StudentDrive;
    className: string;
    onApply: (acceptance: Acceptance) => Promise<"review" | void>;
};

export function ApplyWithRules({ drive, className, onApply }: Props) {
    const heading = useId();
    const dialog = useRef<HTMLDialogElement>(null);
    const request = useRef(0);
    const [policy, setPolicy] = useState<PlacementRules | null>(null);
    const [checked, setChecked] = useState<Set<number>>(new Set());
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [message, setMessage] = useState("");
    const acceptance = acceptanceFor(policy, checked);

    async function loadRules(changed = false) {
        const current = ++request.current;
        setChecked(new Set());
        setPolicy(null);
        setLoading(true);
        setMessage(changed ? "The rules have changed. Review the current version and confirm each item again." : "");
        try {
            const { data, error } = await supabase.rpc("current_placement_rules").single();
            if (current !== request.current) return;
            if (error || !isPlacementRules(data)) throw new Error("Unavailable rules");
            setPolicy(data);
        } catch {
            if (current === request.current) setMessage("Couldn’t load the placement rules. Please try again.");
        } finally {
            if (current === request.current) setLoading(false);
        }
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (submitting || !acceptance) return;
        setSubmitting(true);
        try {
            if (await onApply(acceptance) === "review") {
                await loadRules(true);
            } else {
                dialog.current?.close();
            }
        } catch {
            setMessage("Couldn’t confirm your application. Check My Applications before retrying.");
        } finally {
            setSubmitting(false);
        }
    }

    return <>
        <button type="button" className={className} aria-haspopup="dialog" onClick={() => {
            void loadRules();
            dialog.current?.showModal();
        }}>Apply Now</button>
        <dialog ref={dialog} aria-labelledby={heading} onCancel={event => { if (submitting) event.preventDefault(); }}
            className="m-auto w-[min(94vw,38rem)] rounded-2xl bg-white text-left text-sm text-slate-900 shadow-xl backdrop:bg-slate-950/50">
            <form onSubmit={submit} className="flex max-h-[90dvh] flex-col">
                <header className="border-b border-slate-200 px-5 py-4 sm:px-6">
                    <h2 id={heading} className="text-xl font-bold">Placement rules</h2>
                    <p className="mt-1 font-medium text-indigo-700 [overflow-wrap:anywhere]">
                        {[drive.company_name, drive.title].filter(Boolean).join(" · ")}
                    </p>
                </header>
                <div className="min-h-0 space-y-3 overflow-y-auto p-5 sm:px-6">
                    {loading && <p role="status">Loading placement rules…</p>}
                    {message && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">{message}{" "}
                        {!policy && !loading && <button type="button" className="font-semibold underline" onClick={() => void loadRules()}>Retry</button>}
                    </p>}
                    {policy && <fieldset disabled={submitting} className="space-y-2">
                        <legend className="mb-2 text-slate-600">Confirm every item for this application.</legend>
                        {policy.rules.map((rule, index) => (
                            <label key={index} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 px-3 py-2.5 leading-5 has-checked:border-indigo-300 has-checked:bg-indigo-50">
                                <input type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-indigo-600" checked={checked.has(index)}
                                    onChange={event => {
                                        const next = new Set(checked);
                                        if (event.target.checked) next.add(index);
                                        else next.delete(index);
                                        setChecked(next);
                                    }} />
                                {rule}
                            </label>
                        ))}
                    </fieldset>}
                    {policy && <p className="text-xs text-slate-600">Your application will include these rules (version {policy.version}) and the time you accepted them.</p>}
                </div>
                <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 px-5 py-4 sm:px-6">
                    {policy && <progress className="rv-progress" aria-label="Rules confirmed" max={policy.rules.length} value={checked.size}/>}
                    {policy && <span role="status" className="mr-auto text-xs font-semibold text-slate-600">{checked.size} of {policy.rules.length} confirmed</span>}
                    <button type="button" className="px-2 py-2 font-semibold text-slate-700" disabled={submitting} onClick={() => dialog.current?.close()}>Cancel</button>
                    <button type="submit" aria-busy={submitting} disabled={!acceptance || submitting}
                        className="rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600">
                        {submitting ? <><span className="rv-spinner mr-2 align-middle"/>Submitting…</> : "Accept and apply"}
                    </button>
                </footer>
            </form>
        </dialog>
    </>;
}
