"use client";

import { useAiLanguage } from "./ai-language";
import { studyBlocks } from "@/lib/daily-preparation";
import { programmeResources } from "@/lib/programme-learning";
import { useProgramme } from "./programme-provider";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { parseSkills, skillKey } from "@/lib/skill-matching";
import { studyResources, type Budget, type SkillState } from "@/lib/skill-plan";
import { notesText, type StudyNotes } from "@/lib/study-notes";

type Props = {
    state: SkillState; job: string; studentId: string; budget: Budget; selected: string;
    select: (skill: string) => void; busy: boolean;
};

function Link({ item }: { item: { name: string; url: string } }) {
    const { t } = useAiLanguage();
    return <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 hover:underline">
        {item.name} <span aria-hidden="true">↗</span><span className="sr-only"> {t("(opens in a new tab)")}</span>
    </a>;
}

function Notes({ value, download }: { value: StudyNotes; download: () => void }) {
    const { t } = useAiLanguage();
    return <div className="space-y-3 rounded-xl border border-indigo-100 bg-white p-4 text-sm leading-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-slate-950">{t("Revision notes")}</h4>
            <button className="rounded-lg border border-indigo-200 px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                onClick={download}>{t("Download notes (.txt)")}</button>
        </div>
        <p>{value.concept}</p>
        <ul className="list-disc space-y-1 pl-5 marker:text-indigo-600">
            {value.takeaways.map(point => <li key={point}>{point}</li>)}
        </ul>
        <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3"><strong className="block">{t("Worked example")}</strong>{value.example}</p>
        <p><strong className="block text-amber-800">{t("Common mistake")}</strong>{value.pitfall}</p>
        <p><strong className="block">{t("Try it yourself")}</strong>{value.exercise}</p>
        <div className="border-t border-slate-200 pt-3">
            <h5 className="font-bold text-indigo-800">{t("Self-check")}</h5>
            <p>{value.question}</p>
            <details className="mt-2 rounded-lg bg-indigo-50 p-3">
                <summary className="cursor-pointer font-semibold text-indigo-900">{t("Show answer")}</summary>
                <p className="mt-2">{value.answer}</p>
            </details>
        </div>
        <p className="text-xs leading-5 text-slate-500">{t("Check Gemini’s suggestions against the study material. Download a copy before closing this window.")}</p>
    </div>;
}

export function StudyMaterials({ state, job, studentId, budget, selected, select, busy }: Props) {
    const { language, t } = useAiLanguage();
    const [pending, setPending] = useState(false);
    const [error, setError] = useState({ key: "", message: "" });
    const [saved, setSaved] = useState(new Map<string, StudyNotes>());
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const skills = parseSkills(state.required.join(","));
    const key = skillKey(selected);
    const { reading, direct, search } = studyResources(key);
    const guide = useProgramme();
    const further = programmeResources(guide, key);
    const cacheKey = JSON.stringify([key, budget.minutes, language]);
    const current = saved.get(cacheKey);

    function download() {
        if (!current) return;
        const body = notesText(selected, state.title, current, [...further, reading, ...direct, ...search], language);
        const anchor = document.createElement("a");
        anchor.href = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
        anchor.download = "Recruvia-" + (key.replace(/[^a-z0-9]+/g, "-").slice(0, 50) || "study") + "-notes.txt";
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(anchor.href), 3000);
    }

    async function generate() {
        if (controller.current || busy) return;
        const request = new AbortController();
        controller.current = request;
        setPending(true);
        setError({ key: "", message: "" });
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user.id !== studentId) throw Error("Sign in again to generate notes.");
            const result = await fetch("/api/skill-plan", {
                method: "POST", headers: { "x-recruvia-language": language, "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
                body: JSON.stringify({ job, revision: state.revision, id: state.id, ...budget,
                    notesIndex: skills.findIndex(s => skillKey(s) === key) }),
                cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(55000)]),
            });
            const data = await result.json();
            if (!result.ok || !data.notes) throw Error(data.error || "Please try again.");
            if (!request.signal.aborted) setSaved(previous => new Map(previous).set(cacheKey, data.notes));
        } catch (e) {
            if (!request.signal.aborted) setError({ key: cacheKey, message: e instanceof Error && e.name === "Error" ? e.message : "Unable to reach Gemini. The study links still work." });
        } finally {
            controller.current = null;
            if (!request.signal.aborted) setPending(false);
        }
    }

    return <div className="mt-3 space-y-4">
        <label className="block text-xs font-semibold text-slate-700">{t("Choose a required skill")}
            <select value={selected} disabled={pending} onChange={e => { setError({ key: "", message: "" }); select(e.target.value); }}
                className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm text-slate-900">
                {skills.map(s => <option key={s}>{s}</option>)}
            </select>
        </label>
        <div className="space-y-3 rounded-xl border border-indigo-100 bg-white p-4">
            {further.filter(item => item !== guide?.course).map(item => <div className="col-span-full" key={item.url}><h4 className="font-bold text-slate-900">{t("Study")} {selected}</h4><Link item={item} /></div>)}
            {guide && <div className="col-span-full min-w-0 rounded-xl bg-indigo-50 p-3 text-sm leading-6">
                <h4 className="font-bold text-indigo-900">{guide.programme} · {t("Practice idea")}</h4><p>{t(guide.example)}</p>
                <Link item={guide.course} />
            </div>}
            {direct.length > 0 && <div>
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t("Watch and practise")}</h4>
                <ul className="mt-1 space-y-2">{direct.map(item => <li key={item.url}><Link item={item} /></li>)}</ul>
            </div>}
            <div>
                <h4 className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">{t("Study material")}</h4>
                <Link item={reading} />
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-100 pt-3 text-xs">
                {search.map(item => <Link key={item.url} item={item} />)}
            </div>
        </div>
        {current && <Notes key={key} value={current} download={download} />}
        {error.key === cacheKey && error.message && <div className="space-y-2 rounded-lg bg-white p-3">
            <p role="alert" className="text-rose-800">{t(error.message)}</p>
            <h4 className="font-bold text-slate-950">{t("Try a five-minute exercise instead")}</h4>
            {language === "kn" ? <p>{selected} ವಿಷಯದ ಉದಾಹರಣೆಯನ್ನು ಓದಿ. ಅದನ್ನು ಮುಚ್ಚಿ, {state.title} ಹುದ್ದೆಯಲ್ಲಿ ಇದನ್ನು ಹೇಗೆ ಬಳಸುತ್ತೀರಿ ಎಂದು ವಿವರಿಸಿ. ಉದಾಹರಣೆಗೆ ಹೋಲಿಸಿ ಒಂದು ಕೊರತೆಯನ್ನು ಸರಿಪಡಿಸಿ.</p> :
                <p>Use a resource above to find an example of {selected}. Close it and describe how you would use
                {" "}{selected} in the {state.title} role. Compare your steps against the example and correct one gap.</p>}
        </div>}
        {!current && <>
            <p className="text-xs leading-5 text-slate-600">{t("Gemini uses your programme, this role, your matching skills and practice focus for an example, a")} {studyBlocks(budget.minutes).exercise}{t("-minute exercise and a self-check. Your plan stays unchanged.")}</p>
            <button onClick={generate} disabled={pending || busy} aria-live="polite"
                className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                {pending ? t("Preparing notes…") : t("Generate notes for ") + selected}
            </button>
        </>}
    </div>;
}
