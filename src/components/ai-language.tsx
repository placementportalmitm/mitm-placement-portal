"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { AiLanguage } from "@/lib/ai-language";
import { translate } from "@/lib/kannada";

const Preference = createContext<{ language: AiLanguage; choose: (value: AiLanguage) => void }>({
    language: "en", choose: () => {},
});

// The signed-in dashboard mounts only after the student's profile has loaded.
// Its student key resets the preference when accounts change on a shared device.
export function AiLanguageProvider({ studentId, children }: { studentId: string; children: ReactNode }) {
    const key = "recruvia:ai-language:" + studentId;
    const [language, setLanguage] = useState<AiLanguage>(() => {
        try { return localStorage.getItem(key) === "kn" ? "kn" : "en"; }
        catch { return "en"; }
    });
    function choose(value: AiLanguage) {
        setLanguage(value);
        try { localStorage.setItem(key, value); } catch { /* Session-only in restricted browsers. */ }
    }
    return <Preference.Provider value={{ language, choose }}>{children}</Preference.Provider>;
}

export function useAiLanguage() {
    const { language } = useContext(Preference);
    return { language, t: language === "kn" ? translate : (text: string) => text };
}

export function AiLanguageSwitch({ disabled, saved }: { disabled?: boolean; saved?: boolean }) {
    const { language, choose } = useContext(Preference);
    return <div lang={language} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
        <div role="group" aria-label={language === "kn" ? "AI ಭಾಷೆ" : "AI language"}
            className="inline-flex shrink-0 rounded-full border border-indigo-100 bg-indigo-50 p-1">
            {(["en", "kn"] as const).map(value => <button type="button" lang={value} key={value}
                aria-pressed={value === language} disabled={disabled} onClick={() => choose(value)}
                className={"min-h-10 rounded-full px-4 text-sm font-semibold leading-6 transition-colors disabled:opacity-70 " +
                    (value === language ? "bg-indigo-700 text-white shadow-sm" : "text-indigo-900 hover:bg-white")}>
                {value === "kn" ? "ಕನ್ನಡ" : "English"}
            </button>)}
        </div>
        {saved && <p className="min-w-36 flex-1 text-xs leading-5 text-slate-600">
            {language === "kn" ? "ಹೊಸ ವಿಷಯಗಳು ಕನ್ನಡದಲ್ಲಿ ಬರುತ್ತವೆ. ಉಳಿಸಿದ ವಿಷಯಗಳು ಮೂಲ ಭಾಷೆಯಲ್ಲೇ ಇರುತ್ತವೆ." :
                "New content uses English. Saved work stays in its original language."}
        </p>}
    </div>;
}
