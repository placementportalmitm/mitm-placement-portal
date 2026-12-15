export type ExperienceEntry = { title: string; description: string };
export const profileLinks = {
    github_url: { label: "GitHub", placeholder: "https://github.com/username" },
    linkedin_url: { label: "LinkedIn", placeholder: "https://www.linkedin.com/in/username" },
    portfolio_url: { label: "Portfolio", placeholder: "https://yourname.dev" },
} as const;
export type LinkField = keyof typeof profileLinks;
export const linkFields = Object.keys(profileLinks) as LinkField[];

export type ProfessionalProfile = {
    projects: ExperienceEntry[];
    internships: ExperienceEntry[];
    certifications: string[];
    achievements: string[];
    languages: string[];
} & Record<LinkField, string | null>;

export const emptyProfessionalProfile: ProfessionalProfile = {
    projects: [], internships: [], certifications: [], achievements: [], languages: [],
    github_url: null, linkedin_url: null, portfolio_url: null,
};

export function parseProfileLink(field: LinkField, value: string) {
    const input = value.trim();
    if (!input) return null;
    const error = new Error("Enter a valid HTTPS link for " + profileLinks[field].label + ".");
    if (input.length > 512 || !/^https:\/\//i.test(input) || /[\s\\]/.test(input)) throw error;
    let url: URL;
    try { url = new URL(input); } catch { throw error; }
    if (url.username || url.password || url.port || url.href.length > 512 ||
        !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(url.hostname)) throw error;
    if (field === "github_url" && (!/^(www\.)?github\.com$/.test(url.hostname) ||
        !/^\/[a-z0-9_-]+\/?$/i.test(url.pathname))) throw error;
    if (field === "linkedin_url" && (!/^([a-z]+\.)?linkedin\.com$/.test(url.hostname) ||
        !/^\/in\/[^/]+\/?$/i.test(url.pathname))) throw error;
    if (field !== "portfolio_url") {
        url.search = "";
        url.hash = "";
    }
    return url.href;
}

function list(text: string, separator: RegExp) {
    const values = new Map<string, string>();
    for (const piece of text.split(separator)) {
        const value = piece.trim();
        if (value && !values.has(value.toLowerCase())) values.set(value.toLowerCase(), value);
    }
    return [...values.values()];
}

export function professionalFromForm(form: FormData): ProfessionalProfile {
    const field = (name: string) => String(form.get(name) ?? "").trim();
    function entries(name: "projects" | "internships") {
        const descriptions = form.getAll(name + "_description");
        return form.getAll(name + "_title").map((value, i) => {
            const title = String(value).trim();
            const description = String(descriptions[i] ?? "").trim();
            if (description && !title) throw new Error(name === "projects"
                ? "Enter a title for each project." : "Enter a role or company for each internship.");
            return { title, description };
        }).filter(item => item.title);
    }
    const languages = list(field("languages"), /[,;\n]/);
    if (languages.join(", ").length > 300) throw new Error("Keep the language list within 300 characters.");
    return {
        projects: entries("projects"), internships: entries("internships"),
        certifications: list(field("certifications"), /\n/),
        achievements: list(field("achievements"), /\n/),
        languages,
        github_url: parseProfileLink("github_url", field("github_url")),
        linkedin_url: parseProfileLink("linkedin_url", field("linkedin_url")),
        portfolio_url: parseProfileLink("portfolio_url", field("portfolio_url")),
    };
}
