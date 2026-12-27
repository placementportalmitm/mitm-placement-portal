import type { Suggestion } from "./resume-import";

// Check the full item before truncating. A student must still review every suggestion.
export function shareable(text: string) {
    return text.length <= 160 && text.trim().length > 0 && /[\p{L}\p{N}]/u.test(text)
        && !/@|https?:|www\.|\b\d[a-z]{2}\d{2}[a-z]{2}\d{3}\b|(?:\d[\s().+-]*){7}|\p{Cc}/iu.test(text);
}

export function resumeChoices(items: Suggestion[]) {
    const choices = new Map<string,string>();
    for (const item of items) {
        if (!["skills", "projects", "internships", "certifications"].includes(item.field)) continue;
        const text = [item.value, item.description].filter(Boolean).join(" — ").replace(/\s+/g," ").trim();
        const label = Array.from(text).slice(0,160).join("");
        if (!shareable(label) || /@|https?:|www\.|\b(?:phone|cgpa|gpa|usn|email)\b/i.test(text)) continue;
        const key = label.toLowerCase();
        if (!choices.has(key)) choices.set(key,label);
    }
    return [...choices.values()];
}
