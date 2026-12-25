"use client";

import dynamic from "next/dynamic";
import { PanelLoading } from "@/components/panel-loading";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { skillCoverage } from "@/lib/skill-matching";
import { labels, type Signal } from "@/lib/placement-support";
import type { StudentDrive } from "./drive-details";

const SkillGap = dynamic(() => import("./skill-gap").then(m => m.SkillGap), { loading: PanelLoading });

type Panel = { request: string | null; skill: string | null; signals: Pick<Signal, "key" | "version" | "job" | "kind" | "message">[] };
type Props = { jobs: StudentDrive[]; profileSkills: string; studentId: string; edit: () => void; reveal: () => void };

export function StudentSupport({ jobs, profileSkills, studentId, edit, reveal }: Props) {
    const [panel, setPanel] = useState<Panel | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const [job, setJob] = useState("");
    const [chosen, setChosen] = useState("");
    const [studying, setStudying] = useState<StudentDrive | null>(null);
    const seq = useRef(0);
    const select = jobs.filter(j => !j.cancelled_at && j.required_skills?.length);
    const current = select.find(j => j.id === job);
    const missing = skillCoverage(current?.required_skills ?? [], profileSkills).missing;
    const call = useCallback(async (action = "read", args: Record<string, string | null> = {}) => {
        const id = ++seq.current;
        setBusy(true);
        setNotice("");
        try {
            const { data, error } = await supabase.rpc("my_support", { p_action: action, ...args });
            if (id !== seq.current) return;
            if (error || !data) throw Error();
            setPanel(data);
            if (action === "request") setNotice("Your skill request is with the placement office.");
            if (action === "withdraw") setNotice("Request withdrawn.");
            if (action === "dismiss") setNotice("Suggestion dismissed. You can still apply from Campus Drives.");
        } catch {
            if (id === seq.current) {
                setNotice("Could not confirm support details. Refresh to check your current requests.");
                setPanel(null);
            }
        } finally { if (id === seq.current) setBusy(false); }
    }, []);
    useEffect(() => {
        const timer = setTimeout(() => void call(), 0);
        return () => clearTimeout(timer);
    }, [call, jobs, profileSkills]);
    const button = "rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-800 disabled:opacity-50";
    return <section id="placement-support" className="scroll-mt-6 space-y-3 rounded-2xl border border-indigo-100 bg-white p-5 text-sm text-slate-800 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Placement support</h2>
            <button className={button} disabled={busy} onClick={() => call()}>Refresh support</button></div>
        <p role="status" className="text-indigo-800">{busy ? "Checking support…" : notice}</p>
        {panel && <>
            {panel.signals.filter(s => s.kind !== "skill").map(s => <div key={s.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
                <div className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]"><strong>{labels[s.kind]}</strong><p>{s.message}</p></div>
                {s.job ? <div className="flex flex-wrap gap-3">
                    <a className="py-2 font-semibold text-indigo-700" href={"#drive-" + s.job} onClick={() => {
                        reveal();
                        requestAnimationFrame(() => document.getElementById("drive-" + s.job)?.scrollIntoView());
                    }}>View drive</a>
                    <button disabled={busy} className={button} onClick={() => call("dismiss", { p_job: s.job, p_version: s.version })}>Dismiss suggestion</button>
                </div> : <button className={button} onClick={edit}>Review profile</button>}
            </div>)}
            {panel.request ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-indigo-50 p-4">
                <p>Skill shared with the placement office · <strong>{panel.skill}</strong></p>
                <button className={button} disabled={busy} onClick={() => call("withdraw", { p_version: panel.request })}>Withdraw request</button>
            </div> : <details className="rounded-xl border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold text-indigo-800">Get help with a missing skill</summary>
                <p className="my-3">Choose a role to see requirements missing from your profile. You can study privately or share just one skill with the placement office. Your practice scores stay private.</p>
                {select.length ? <div className="flex flex-wrap items-end gap-3">
                    <label className="min-w-0 flex-1 basis-60">Drive<select className="block w-full rounded-lg border border-slate-300 p-2" value={job}
                        onChange={e => { setJob(e.target.value); setChosen(""); }}>
                        <option value="">Choose drive</option>{select.map(j => <option key={j.id} value={j.id}>{j.company_name} · {j.title}</option>)}</select></label>
                    {current && <><button className={button} onClick={() => setStudying(current)}>Study privately</button>
                        {missing.length ? <><label className="min-w-0 flex-1 basis-40">Missing skill<select className="block w-full rounded-lg border border-slate-300 p-2"
                            value={chosen} onChange={e => setChosen(e.target.value)}><option value="">Choose skill</option>
                            {missing.map(v => <option key={v}>{v}</option>)}</select></label>
                            <button className={button} disabled={busy || !missing.includes(chosen)}
                                onClick={() => call("request", { p_job: current.id, p_skill: chosen })}>Share skill and request help</button></>
                            : <p>All required skills are listed on your profile.</p>}</>}
                </div> : <p>No drives with published skills are available.</p>}
            </details>}
        </>}
        {studying && <SkillGap job={studying} studentId={studentId} close={() => setStudying(null)} />}
    </section>;
}
