"use client";

import { useProgramme } from "./programme-provider";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { parseSkills } from "@/lib/skill-matching";
import {
    careerSkills, hoursPerWeek, interestOptions, stages, studyWeeks, validInterest, weekRange,
    type CareerState, type Guide, type Preferences,
} from "@/lib/career-guidance";

type Props = { studentId: string; editProfile: () => void };
const primary = "rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const select = "mt-1.5 w-full rounded-lg border border-slate-300 bg-white p-2.5 font-normal";
const initial: Preferences = { interests: [], weeks: 8, hours: 5 };

function Options({ skills, value, update, busy, replacing, generate, cancel, editProfile }: {
    skills: string[]; value: Preferences; update: (value: Preferences) => void; busy: boolean;
    replacing: boolean; generate: () => void; cancel: () => void; editProfile: () => void;
}) {
    const guide = useProgramme();
    const [custom, setCustom] = useState("");
    const { interests } = value;
    const options = [...new Set([...(guide?.interests ?? []), ...interestOptions, ...interests])];
    const newInterest = custom.trim();
    const duplicate = options.some(i => i.toLowerCase() === newInterest.toLowerCase());
    const canAdd = validInterest(newInterest) && !duplicate && interests.length < 3;
    function toggle(item: string) {
        const next = interests.includes(item) ? interests.filter(i => i !== item) : [...interests, item];
        if (next.length <= 3) update({ ...value, interests: next });
    }
    function add() {
        if (!canAdd) return;
        toggle(newInterest);
        setCustom("");
    }

    if (!skills.length) return <div className="space-y-4">
        <h3 className="text-base font-bold text-slate-950">Add your skills to get started</h3>
        <p>Save a few skills under Edit Profile. You can explore careers before applying to any drive.</p>
        <button className={primary} onClick={editProfile}>Edit profile</button>
        {replacing && <button className={secondary} onClick={cancel}>Keep current paths</button>}
    </div>;

    return <fieldset disabled={busy} className="min-w-0 space-y-5">
        <div className="rounded-xl bg-indigo-50 p-4 text-indigo-950">
            <div className="flex flex-wrap justify-between gap-2">
                <h3 className="font-bold">Skills from your profile</h3>
                <button onClick={editProfile} className="text-xs font-semibold underline">Edit profile</button>
            </div>
            <p className="mt-2 leading-6">{skills.join(" · ")}</p>
            {guide && <div className="mt-3 border-t border-indigo-100 pt-3 text-sm leading-6">
                <p className="font-semibold text-indigo-800">{guide.programme} · Explore a role</p>
                <p><strong>{guide.role}</strong> · {guide.example}</p>
                <a className="text-indigo-700 underline underline-offset-2" href={guide.course.url} target="_blank" rel="noopener noreferrer">{guide.course.name} ↗</a>
                <p className="text-xs text-slate-600">Your programme suggests a starting point. Choose interests from any field.</p>
            </div>}
        </div>
        <div>
            <div className="flex justify-between gap-3">
                <h3 className="font-bold text-slate-950">What interests you?</h3>
                <span aria-live="polite" className="shrink-0 text-xs font-semibold text-indigo-800">{interests.length} of 3 selected</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
                {options.map(item => <button key={item} aria-pressed={interests.includes(item)}
                    disabled={interests.length === 3 && !interests.includes(item)} onClick={() => toggle(item)}
                    className="max-w-full rounded-full border border-slate-200 px-3 py-2 text-xs font-semibold hover:border-indigo-400 aria-pressed:border-indigo-600 aria-pressed:bg-indigo-600 aria-pressed:text-white disabled:opacity-50">
                    {interests.includes(item) && <span aria-hidden="true">✓ </span>}{item}
                </button>)}
            </div>
            <div className="mt-3 flex gap-2">
                <input aria-label="Custom interest" placeholder="Another interest, e.g. game design" maxLength={60}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2.5" value={custom}
                    onChange={e => setCustom(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
                <button className={secondary} disabled={!canAdd} onClick={add}>Add</button>
            </div>
            {newInterest && <p className="mt-1 text-xs text-slate-600">
                {interests.length === 3 ? "Deselect an interest or clear the field." : duplicate ? "Choose the existing interest above or clear the field."
                    : canAdd ? "Select Add to include this interest." : "Enter a short topic without links or contact details."}
            </p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
            <label className="font-semibold text-slate-900">Roadmap length
                <select className={select} value={value.weeks} onChange={e => update({ ...value, weeks: Number(e.target.value) })}>
                    {studyWeeks.map(n => <option key={n} value={n}>{n} weeks</option>)}
                </select>
            </label>
            <label className="font-semibold text-slate-900">Time per week
                <select className={select} value={value.hours} onChange={e => update({ ...value, hours: Number(e.target.value) })}>
                    {hoursPerWeek.map(n => <option key={n} value={n}>{n} hours</option>)}
                </select>
            </label>
        </div>
        <p className="text-xs leading-5 text-slate-600">Gemini receives your programme, the skills shown above, your interests and study schedule. Leave out personal details. Your saved guidance is private and has no effect on placement decisions.</p>
        {replacing && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Generating new paths replaces your three saved roadmaps and resets their progress.</p>}
        <button onClick={generate} disabled={!interests.length || !!newInterest || busy} className={primary + " w-full"}>
            {busy ? "Preparing your roadmaps…" : replacing ? "Replace saved paths" : "Generate career paths"}
        </button>
        {replacing && <button onClick={cancel} className={secondary}>Keep current paths</button>}
    </fieldset>;
}

function Roadmap({ guide, index, completed, busy, toggle }: {
    guide: Guide; index: number; completed: number[]; busy: boolean; toggle: (i: number, done: boolean) => void;
}) {
    const path = guide.paths[index];
    const finished = path.steps.filter((_, i) => completed.includes(index * 3 + i)).length;
    return <section className="space-y-4" aria-label="Career roadmap">
        <div className="rounded-xl bg-indigo-50 p-4 text-indigo-950">
            <h3 className="text-lg font-bold">{path.name}</h3>
            <p className="mt-1 font-semibold">{path.roles.join(" · ")}</p>
            <p className="mt-2 leading-6">{path.why}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-slate-950">{guide.weeks}-week roadmap · {guide.hours} hours/week</h3>
            <span aria-live="polite" className="text-xs font-semibold text-indigo-800">{finished} of 3 complete</span>
        </div>
        <ol className="space-y-3">{path.steps.map((step, i) => {
            const key = index * 3 + i;
            const done = completed.includes(key);
            return <li key={key} className={"space-y-2 rounded-xl border p-4 " + (done ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200")}>
                <div className="flex flex-wrap justify-between gap-2">
                    <span className="text-xs font-bold text-indigo-700">{weekRange(guide.weeks, i)} · {stages[i]}</span>
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                        <input className="size-4 accent-emerald-600" type="checkbox" checked={done} disabled={busy}
                            aria-label={"Complete milestone " + (i + 1)} onChange={e => toggle(key, e.target.checked)} />
                        Done
                    </label>
                </div>
                <h4 className="font-bold text-slate-950">{step.topic}</h4>
                <p className="leading-6">{step.task}</p>
                <p className="rounded-lg bg-slate-50 p-3 leading-5"><strong className="block">What to show</strong>{step.outcome}</p>
            </li>;
        })}</ol>
        {finished === 3 && <p role="status" className="font-semibold text-emerald-800">Roadmap complete. Add your best project to your portfolio.</p>}
    </section>;
}


async function generateGuide(studentId: string, state: CareerState, preferences: Preferences, signal: AbortSignal) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || session.user.id !== studentId) throw Error("Sign in again to continue.");
    const { interests, weeks, hours } = preferences;
    const response = await fetch("/api/career-guidance", {
        method: "POST", cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
        headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ revision: state.revision, skillsVersion: state.skillsVersion, interests, weeks, hours }),
    });
    const result = await response.json();
    if (!response.ok || !result.state) throw Error(result.error || "Please try again.");
    return result.state as CareerState;
}

function CareerDialog({ studentId, editProfile, close }: Props & { close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const action = useRef<AbortController | null>(null);
    const [state, setState] = useState<CareerState | null>(null);
    const [preferences, setPreferences] = useState(initial);
    const [editing, setEditing] = useState(false);
    const [pathIndex, setPathIndex] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);

    useEffect(() => {
        const el = dialog.current!;
        el.showModal();
        return () => {
            action.current?.abort();
            el.close();
        };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        async function read() {
            const { data, error } = await supabase.rpc("student_career_guidance", { p_action: "read" })
                .abortSignal(controller.signal);
            if (controller.signal.aborted) return;
            if (error || !data) {
                setError("Could not open your saved guidance. Please try again.");
                return;
            }
            setState(data);
            setPreferences(data.guide ?? initial);
        }
        void read();
        return () => controller.abort();
    }, [reload]);

    function compare() {
        setError("");
        setPathIndex(null);
        setEditing(false);
        dialog.current?.scrollTo(0, 0);
    }

    async function run(kind: "generate" | "check" | "delete", step?: number, done?: boolean) {
        if (!state || action.current) return;
        if (kind === "delete" && !window.confirm("Delete your saved career paths and milestone progress?")) return;
        const controller = new AbortController();
        action.current = controller;
        setBusy(true);
        setError("");
        try {
            if (kind === "generate") {
                const saved = await generateGuide(studentId, state, preferences, controller.signal);
                if (!controller.signal.aborted) {
                    setState(saved);
                    compare();
                }
                return;
            }
            if (kind === "check" && step !== undefined) {
                setState({ ...state, completed: done ? [...state.completed, step] : state.completed.filter(n => n !== step) });
            }
            const { data, error } = await supabase.rpc("student_career_guidance", {
                p_action: kind, p_revision: state.revision, p_skills_version: state.skillsVersion,
                p_step: step, p_complete: done,
            }).abortSignal(controller.signal);
            if (controller.signal.aborted) return;
            if (error || !data) throw Error(error?.code === "PT409"
                ? "Your skills or progress changed. Reload your guidance."
                : "Could not save your change. Please try again.");
            setState(data);
            if (kind === "delete") {
                setPreferences(initial);
                compare();
            }
        } catch (e) {
            if (!controller.signal.aborted) {
                if (kind === "check") setState(state);
                setError(e instanceof Error && e.name === "Error" ? e.message : "Could not reach career guidance. Please try again.");
                dialog.current?.scrollTo(0, 0);
            }
        } finally {
            action.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    }

    const guide = state?.guide;
    return <dialog ref={dialog} aria-labelledby="career-title" onCancel={e => { e.preventDefault(); close(); }}
        className="m-auto max-h-[92dvh] w-[94vw] max-w-2xl rounded-2xl bg-white text-left text-sm text-slate-700 shadow-xl backdrop:bg-slate-950/50 [overflow-wrap:anywhere]">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white p-5">
            <div>
                <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">Private student guidance</p>
                <h2 id="career-title" className="mt-1 text-xl font-bold text-slate-950">
                    {pathIndex !== null ? "Career roadmap" : guide && !editing ? "Your career paths" : "Career guidance"}
                </h2>
            </div>
            <button className={secondary} onClick={close}>Close</button>
        </div>
        <div className="space-y-4 p-5" aria-busy={busy}>
            {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
                <p>{error}</p>
                <button className="mt-1 font-semibold underline" onClick={() => {
                    compare(); setState(null); setReload(n => n + 1);
                }}>Reload guidance</button>
            </div>}
            {!state && !error && <p role="status">Loading your guidance…</p>}
            {state?.outdated && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Your profile skills have changed. Update your interests to generate new paths with your current skills.</p>}
            {state && (!guide || editing ? <Options skills={careerSkills(parseSkills(state.skills))} value={preferences}
                update={setPreferences} busy={busy} replacing={!!guide} generate={() => run("generate")}
                cancel={compare} editProfile={() => { close(); editProfile(); }} />
                : pathIndex !== null ? <>
                    <button className="font-semibold text-indigo-700" disabled={busy} onClick={compare}>← Back to paths</button>
                    <Roadmap guide={guide} index={pathIndex} completed={state.completed} busy={busy} toggle={(i, done) => run("check", i, done)} />
                </> : <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <p className="font-semibold text-indigo-800">{guide.interests.join(" · ")}</p>
                            <p className="mt-1 text-xs">{guide.weeks} weeks per path · {guide.hours} hours/week</p>
                        </div>
                        <button className={secondary} disabled={busy} onClick={() => { setPreferences(guide); setEditing(true); }}>Update interests</button>
                    </div>
                    {guide.paths.map((path, i) => {
                        const done = state.completed.filter(n => Math.floor(n / 3) === i).length;
                        return <article className="space-y-3 rounded-xl border border-slate-200 p-4" key={path.name}>
                            <div className="flex items-start gap-3">
                                <span className="rounded-lg bg-indigo-50 px-2 py-1 font-bold text-indigo-700">0{i + 1}</span>
                                <div>
                                    <h3 className="text-base font-bold text-slate-950">{path.name}</h3>
                                    <p className="mt-1 font-medium text-indigo-700">{path.roles.join(" · ")}</p>
                                </div>
                            </div>
                            <p className="leading-6">{path.why}</p>
                            <div className="flex flex-wrap gap-2 text-xs font-semibold">
                                {[path.skill, path.interest].map((item, n) => <span key={n} className="rounded-md bg-slate-100 px-2 py-1">{item}</span>)}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-medium">{done} of 3 milestones complete</span>
                                <button className={primary} disabled={busy} onClick={() => { setPathIndex(i); dialog.current?.scrollTo(0, 0); }}>View roadmap</button>
                            </div>
                        </article>;
                    })}
                    <p className="text-xs leading-5">These are Gemini suggestions for exploration. Check actual job requirements with the recruiter.</p>
                    <button className="font-semibold text-red-700" disabled={busy} onClick={() => run("delete")}>Delete guidance</button>
                </>)}
        </div>
    </dialog>;
}

export function CareerGuidance(props: Props) {
    const [open, setOpen] = useState(false);
    return <section className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-100 bg-indigo-50 p-5">
        <div className="flex items-center gap-4">
            <svg viewBox="0 0 24 24" className="size-11 shrink-0 rounded-xl bg-white p-2 text-indigo-600" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
                <circle cx="12" cy="12" r="10" /><path d="m17 7-3 7-7 3 3-7z" /><circle cx="12" cy="12" r=".6" />
            </svg>
            <div>
                <h2 className="text-lg font-bold text-slate-950">Career guidance</h2>
                <p className="text-sm text-slate-700">Explore roles that fit your skills and interests, then follow a personal roadmap.</p>
            </div>
        </div>
        <button className={primary} onClick={() => setOpen(true)}>Explore careers</button>
        {open && <CareerDialog {...props} close={() => setOpen(false)} />}
    </section>;
}
