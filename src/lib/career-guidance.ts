export type Preferences = { interests: string[]; weeks: number; hours: number };
export type Milestone = { topic: string; task: string; outcome: string };
export type CareerPath = {
    name: string;
    roles: string[];
    skill: string;
    interest: string;
    why: string;
    steps: Milestone[];
};
export type Guide = Preferences & { paths: CareerPath[] };
export type CareerState = {
    skills: string;
    skillsVersion: string;
    revision: string | null;
    guide: Guide | null;
    completed: number[];
    createdAt: string | null;
    outdated: boolean;
};

export const interestOptions = [
    "Building apps", "Data analysis", "AI and automation", "Design and UX",
    "Cloud systems", "Cybersecurity", "Robotics", "Electronics", "Manufacturing",
    "Sustainable infrastructure", "Business and strategy", "Teaching and mentoring",
];
export const studyWeeks = [4, 8, 12];
export const hoursPerWeek = [3, 5, 8];
export const stages = ["Learn", "Build", "Demonstrate"];

export function weekRange(weeks: number, index: number) {
    const start = Math.floor(index * weeks / 3) + 1;
    const end = Math.floor((index + 1) * weeks / 3);
    return start === end ? "Week " + start : "Weeks " + start + "–" + end;
}

export function validInterest(value: unknown): value is string {
    return typeof value === "string" && value === value.trim() && value.length >= 2 && value.length <= 60 &&
        /^[\p{L}\p{M}\p{N} +&.#'()/-]+$/u.test(value) && /\p{L}/u.test(value) &&
        !/www\.|\.(com|org|net|edu|in)\b|\d{7,}/i.test(value);
}

// Limit the skill list sent to Gemini to short labels. Skip URLs, emails and student identifiers.
export function careerSkills(skills: string[]) {
    return skills.filter(value => value.length <= 100 && /\p{L}/u.test(value) &&
        !/@|https?:|www\.|\d{7,}|\b\d[a-z]{2}\d{2}[a-z]{2}\d{3}\b/i.test(value)).slice(0, 40);
}

export function careerRequest(value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const { revision, skillsVersion, interests, weeks, hours } = value as Partial<Preferences & CareerState>;
    if (Object.keys(value).length !== 5 || typeof skillsVersion !== "string" || !/^[a-f0-9]{32}$/.test(skillsVersion)
        || !(revision === null || (typeof revision === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(revision)))
        || !weeks || !studyWeeks.includes(weeks) || !hours || !hoursPerWeek.includes(hours)
        || !Array.isArray(interests) || interests.length < 1 || interests.length > 3 || !interests.every(validInterest)
        || new Set(interests.map(v => v.toLowerCase())).size !== interests.length) return null;
    return { revision, skillsVersion, interests, weeks, hours };
}
