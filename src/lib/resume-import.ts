import type { LinkField, ProfessionalProfile } from "./professional-profile";

export const labels = {
    fullName: "Full name", phone: "Phone number", skills: "Skills",
    projects: "Projects", internships: "Internships", certifications: "Certifications",
    achievements: "Achievements", languages: "Languages",
    github_url: "GitHub", linkedin_url: "LinkedIn", portfolio_url: "Portfolio",
} as const;
export type Field = keyof typeof labels;
export type Suggestion = { field: Field; value: string; page: number; description?: string };
export type Draft = { fullName: string; phone: string; skills: string; professional: ProfessionalProfile };

const headings: Record<string, Field | "skip"> = {
    skills: "skills", "technical skills": "skills", "key skills": "skills", "soft skills": "skills",
    "professional skills": "skills", "core competencies": "skills", "tools and technologies": "skills",
    "technical proficiency": "skills", "programming languages": "skills", technologies: "skills",
    "technical expertise": "skills", "technical competencies": "skills", "skill set": "skills",
    projects: "projects", project: "projects", "academic projects": "projects", "personal projects": "projects",
    "selected projects": "projects", "key projects": "projects", "project experience": "projects",
    internships: "internships", internship: "internships", "internship experience": "internships",
    certifications: "certifications", certification: "certifications", certificates: "certifications", "courses and certifications": "certifications",
    achievements: "achievements", awards: "achievements", "awards and achievements": "achievements",
    languages: "languages", "languages known": "languages", "spoken languages": "languages",
    education: "skip", "educational qualifications": "skip", academics: "skip", "academic details": "skip",
    experience: "skip", "work experience": "skip", "professional experience": "skip",
    "additional experience": "skip", interests: "skip", hobbies: "skip", references: "skip",
    summary: "skip", profile: "skip", objective: "skip", "career objective": "skip",
    "personal details": "skip", declaration: "skip", contact: "skip", "contact information": "skip",
    "contact details": "skip", "personal information": "skip", links: "skip", "professional links": "skip",
    "extracurricular activities": "skip", "positions of responsibility": "skip", "academic qualifications": "skip",
};
// Letter spacing in PDF headings can split a word into separate glyphs.
const compact = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/\s+/g, "");
const sections = new Map(Object.entries(headings).map(([title, value]) => [compact(title), value]));
const bullet = /^(?:[•●▪◦‣➢*–-]|\d+[.)])\s*/;
const clean = (s: string) => s.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
const key = (s: string) => clean(s).toLowerCase();
const academic = /\b(?:cgpa|sgpa|usn|grade point|marks card|semester|graduation year|date of birth|backlogs?)\b/i;
const category = /^(?:programming languages|languages|frameworks?|libraries|databases?|tools|platforms?|technologies|cloud|software|soft skills|other)\s*:\s*/i;

function headingFor(head: string, line: string, section: Field | "skip"): Field | "skip" | undefined {
    // "Languages: Python, Java" is often a subsection of Technical skills.
    const programming = head === "languages" && section === "skills" &&
        /:\s*.*\b(?:python|java|javascript|typescript|sql|kotlin|rust|ruby|php|swift|golang|c\+\+|c#)(?!\w)/i.test(line);
    return programming ? "skills" : sections.get(head);
}

// Extract only literal evidence from named sections. A skill mentioned in a job
// objective or a description never becomes a skill claim by itself.
export function extractResume(pages: string[]): Suggestion[] {
    const items: Suggestion[] = [];
    let section: Field | "skip" = "skip";
    let entry: Suggestion | undefined;
    let contact = true;
    const seen = new Set<string>();
    function add(field: Field, value: string, page: number, description?: string) {
        const id = field + "/" + key(value);
        if (!value || seen.has(id) || items.length >= 100) return;
        seen.add(id);
        const item = { field, value, page, description };
        items.push(item);
        return item;
    }
    for (const [index, page] of pages.entries()) {
        const lines = page.split(/\r?\n/).map(clean).filter(Boolean);
        entry = undefined;
        for (let i = 0; i < lines.length; i++) {
            const source = lines[i];
            if (source.length > 1200) { entry = undefined; continue; }
            let line = source.replace(bullet, "").trim();
            const head = compact(line.split(":", 1)[0]);
            const heading = headingFor(head, line, section);
            if (heading) {
                entry = undefined;
                section = heading;
                contact = /^(?:contact|contactinformation|contactdetails|personaldetails|personalinformation|links|professionallinks)$/.test(head);
                if (!line.includes(":")) continue;
                line = line.slice(line.indexOf(":") + 1).trim();
            }
            if (!line || academic.test(line)) { entry = undefined; continue; }
            const start = contact && index === 0 && i < 10;
            if (start && !heading && (i === 0 || /^(?:full )?name\s*:/i.test(line))) {
                const name = line.replace(/^(?:full )?name\s*:\s*/i, "");
                if (/^[a-z]+(?: [a-z]+){1,5}$/i.test(name) && name.length <= 80 &&
                    !/\b(?:resume|curriculum|vitae|developer|engineer|student|university|college|analyst|manager|designer)\b/i.test(name)) {
                    add("fullName", name, 1);
                }
            }
            if (start && !items.some(item => item.field === "phone")) {
                const number = line.match(/(?:^|[^\d])(?:\+?91[\s.-]*)?([6-9](?:[\s.-]*\d){9})(?!\d)/);
                if (number) add("phone", number[1].replace(/\D/g, ""), 1);
            }
            if (start || (contact && /^(?:portfolio|website|linkedin|github)\b/i.test(line))) {
                for (const match of line.matchAll(/(?:^|[\s|:(])((?:https:\/\/|www\.|github\.com\/|linkedin\.com\/)[^\s|,<>]+)/gi)) {
                    const raw = match[1].replace(/[.);]+$/, "");
                    const url = /^https:\/\//i.test(raw) ? raw : "https://" + raw;
                    const field = /^https:\/\/(?:www\.)?github\.com\//i.test(url) ? "github_url" :
                        /^https:\/\/(?:[a-z]+\.)?linkedin\.com\//i.test(url) ? "linkedin_url" :
                        /^(?:portfolio|website|personal site)\b/i.test(line) ? "portfolio_url" : null;
                    if (field && !items.some(item => item.field === field)) add(field, url, index + 1);
                }
            }
            if (section === "skip" || /@|https?:\/\/|www\.|github\.com\/|linkedin\.com\//i.test(line)) continue;
            if (section === "skills" || section === "languages") {
                const text = line.replace(category, "");
                if (text.includes(":") || /[.!?]$/.test(text)) continue;
                for (const term of text.split(/[,;|•·▪●]+/)) {
                    const value = term.trim();
                    if (value.length <= 65 && value.split(" ").length <= 6 && /\p{L}/u.test(value) &&
                        !/^(?:none|n\/a|nil|resume|page \d+)/i.test(value)) add(section, value, index + 1);
                }
            } else if (section === "projects" || section === "internships") {
                const parts = line.split(/\s+[—–|]\s+|:\s+|\s+-\s+/);
                const title = parts.shift()!.trim();
                const detail = parts.join(" — ").trim();
                if (!detail && entry && /^(?:built|created|developed|worked|designed|used|implemented|led|managed|analysed|analyzed|improved|reduced|coordinated|assisted|conducted)\b/i.test(line)) {
                    const next = [entry.description, line].filter(Boolean).join(" ");
                    if (next.length <= 600) entry.description = next;
                } else {
                    entry = title.length <= 120 && detail.length <= 600 && /\p{L}/u.test(title)
                        ? add(section, title, index + 1, detail) : undefined;
                }
            } else if ((section === "certifications" || section === "achievements") && line.length <= 400 && /\p{L}/u.test(line)) {
                add(section, line, index + 1);
            }
        }
    }
    return items;
}

// Snapshot the live controls, including incomplete edits. Validation of the
// whole form still happens on Save profile, never while previewing a PDF.
export function draftFromForm(form: FormData): Draft {
    const get = (name: string) => String(form.get(name) ?? "");
    const entries = (name: string) => {
        const descriptions = form.getAll(name + "_description");
        return form.getAll(name + "_title").map((value, i) => ({
            title: String(value), description: String(descriptions[i] ?? ""),
        }));
    };
    return {
        fullName: get("fullName"), phone: get("phone"), skills: get("skills"),
        professional: {
            projects: entries("projects"), internships: entries("internships"),
            certifications: get("certifications").split("\n"), achievements: get("achievements").split("\n"),
            languages: get("languages") ? [get("languages")] : [],
            github_url: get("github_url"), linkedin_url: get("linkedin_url"), portfolio_url: get("portfolio_url"),
        },
    };
}

export function currentValue(draft: Draft, field: Field) {
    if (field === "fullName" || field === "phone" || field === "skills") return draft[field];
    const value = draft.professional[field];
    if (!Array.isArray(value)) return value ?? "";
    return value.map(item => typeof item === "string" ? item : item.title).join(field === "languages" ? ", " : "\n");
}

type Rules = {
    skillKey: (name: string) => string;
    parseProfileLink: (field: LinkField, value: string) => string | null;
};

export function alreadyListed(draft: Draft, item: Suggestion, rules: Rules) {
    const text = currentValue(draft, item.field);
    if (item.field === "skills") return text.split(/[,;|\n]/).some(s => rules.skillKey(s) === rules.skillKey(item.value));
    if (item.field === "languages") return text.split(/[,;\n]/).some(s => key(s) === key(item.value));
    if (item.field.endsWith("_url")) return text.trim().replace(/\/$/, "") === item.value.replace(/\/$/, "");
    return text.split("\n").some(s => key(s) === key(item.value));
}

export function mergeResume(base: Draft, approved: Suggestion[], rules: Rules): Draft {
    const next = structuredClone(base);
    const p = next.professional;
    for (const item of approved) {
        const { field } = item;
        const value = item.value.trim();
        if (!value) throw new Error("Fill in each selected suggestion or deselect it.");
        if (alreadyListed(next, item, rules)) continue;
        switch (field) {
            case "phone":
                if (!/^\d{10}$/.test(value)) throw new Error("Enter a 10-digit phone number.");
                next.phone = value;
                break;
            case "fullName":
                if (!/^[a-z ]{2,}$/i.test(value)) throw new Error("Use letters and spaces for your name.");
                next.fullName = value;
                break;
            case "skills":
                next.skills = [next.skills, value].filter(Boolean).join(", ");
                break;
            case "certifications": case "achievements":
                if (p[field].length === 1 && !p[field][0]) p[field] = [];
                p[field].push(value);
                if (p[field].join("\n").length > 2000) throw new Error("Select fewer " + labels[field].toLowerCase() + ".");
                break;
            case "languages":
                p.languages.push(value);
                if (p.languages.join(", ").length > 300) throw new Error("Keep languages within 300 characters.");
                break;
            case "projects": case "internships":
                if (value.length > 120 || (item.description?.length ?? 0) > 600) throw new Error("Shorten this title or description.");
                p[field].push({ title: value, description: item.description?.trim() ?? "" });
                break;
            case "github_url": case "linkedin_url": case "portfolio_url":
                p[field] = rules.parseProfileLink(field, value);
                break;
        }
    }
    return next;
}
