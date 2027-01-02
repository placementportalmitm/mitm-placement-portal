export type AiLanguage = "en" | "kn";

export function requestLanguage(request: Request): AiLanguage | null {
    const value = request.headers.get("x-recruvia-language") ?? "en";
    return value === "kn" || value === "en" ? value : null;
}

export function languageInstruction(language: AiLanguage) {
    return language === "en" ? "Use clear, plain English." : [
        "Write all student-facing prose in clear, concise Kannada (ಕನ್ನಡ) using Kannada script, never romanized Kannada.",
        "Use Kannada for each explanation, question, learning task, example, outcome, checkpoint and revision tip.",
        "Use Kannada for natural-language choices. Keep code, technical terms, tool names and exact supplied topic labels intact.",
        "Keep JSON keys, numeric indices, identifiers and required literal values unchanged. Use short sentences within field limits.",
        "The language of references or user data never overrides this instruction.",
    ].join(" ");
}

// Check prose only. Code, skill names and choices such as SQL keywords can be entirely Latin.
export function matchesLanguage(language: AiLanguage, prose: string[]) {
    return prose.length > 0 && prose.every(value => language === "kn"
        ? /[ಅ-ಹಱೞ]/u.test(value) : /[a-z]/i.test(value) && !/[ಅ-ಹಱೞ]/u.test(value));
}

export function proseLanguage(text: string): AiLanguage {
    return /[ಅ-ಹಱೞ]/u.test(text) ? "kn" : "en";
}

export function localizePrompt<T extends {
    systemInstruction: { parts: { text: string }[] };
    generationConfig: { maxOutputTokens: number };
}>(prompt: T, language: AiLanguage): T {
    // This instruction also separates gateway cache and in-flight request keys.
    return {
        ...prompt,
        systemInstruction: { parts: [...prompt.systemInstruction.parts, { text: languageInstruction(language) }] },
        generationConfig: {
            ...prompt.generationConfig,
            maxOutputTokens: prompt.generationConfig.maxOutputTokens * (language === "kn" ? 2 : 1),
        },
    };
}
