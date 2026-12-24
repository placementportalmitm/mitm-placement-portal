import { createHmac, timingSafeEqual } from "node:crypto";

export type Evidence = { label: string; path: string; detail: string };
export type Discussion = { summary: string; gap: string; questions: { question: string; source: number }[] };
export type ProjectReport = {
    repo: string; revision: string; generated: string;
    evidence: Evidence[]; discussion: Discussion | null;
};
export type SignedReview = { payload: string; signature: string };

export class ProjectError extends Error {
    status: number;
    constructor(message: string, status = 422) {
        super(message);
        this.status = status;
    }
}

export function repository(input: unknown): string | null {
    if (typeof input !== "string" || input.length > 200) return null;
    // Accept only a repository root. No arbitrary URLs, credentials, subpaths or queries.
    const parts = input.trim().match(/^(?:https:\/\/github\.com\/)?([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_.-]{1,100})\/?$/i);
    if (!parts) return null;
    const name = parts[2].replace(/\.git$/i, "");
    return !name || /^\.+$/.test(name) ? null : parts[1] + "/" + name;
}

const sha = /^[a-f0-9]{40}$/;
const types = new Map(Object.entries({
    ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript",
    py: "Python", java: "Java", c: "C", cpp: "C++", cs: "C#", go: "Go", rs: "Rust", kt: "Kotlin",
    php: "PHP", sql: "SQL", rb: "Ruby", dart: "Dart", swift: "Swift", vue: "Vue", html: "HTML", css: "CSS",
}));
const topics: [RegExp, string][] = [
    [/\b(authenticat(?:ion|e)|sign[- ]?in|login)\b/i, "sign-in"],
    [/\b(search|retrieval)\b/i, "search"], [/\b(dashboard|analytics)\b/i, "dashboards or analytics"],
    [/\b(machine learning|neural networks?|classification)\b/i, "machine learning"],
    [/\b(rest(?:ful)? api|graphql)\b/i, "APIs"], [/\b(real[- ]?time|websockets?)\b/i, "live updates"],
    [/\b(database|postgres(?:ql)?|mongodb|mysql)\b/i, "databases"],
    [/\b(scheduling|calendar)\b/i, "scheduling"], [/\b(installation|getting started|quick ?start)\b/i, "setup"],
];
type Entry = { path: string; type: string; mode: string; size: number; sha: string };

function usable(item: Entry) {
    return item.type === "blob" && /^100(644|755)$/.test(item.mode) && item.size > 0 &&
        typeof item.path === "string" && item.path.length <= 180 &&
        !/(^|\/)(?:\.{1,2}|node_modules|dist|target|coverage|build|vendor|\.next|\.venv|__pycache__)(\/|$)|\.min\.|[\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/i.test(item.path);
}

// Use a representative source file as the example even if a config sorts first.
function examplePriority(path: string) {
    if (/(?:^|\/)(?:tests?|__tests__|spec|fixtures?|examples?)\/|[._](?:test|spec|config|d)\.\w+$/i.test(path)) return 0;
    return /(?:^|\/)(?:src|app|lib|server|api|client|packages)\//i.test(path) ? 2 : 1;
}

export function evidenceFrom(files: Entry[], readme: string | null) {
    const evidence: Evidence[] = [];
    const languages = new Map<string, { count: number; path: string }>();
    for (const file of files) {
        const suffix = file.path.match(/\.([a-z]+)$/i)?.[1];
        const lang = suffix && types.get(suffix.toLowerCase());
        if (!lang) continue;
        const stat = languages.get(lang) ?? { count: 0, path: file.path };
        if (examplePriority(file.path) > examplePriority(stat.path)) stat.path = file.path;
        stat.count++;
        languages.set(lang, stat);
    }
    for (const [label, { path, count }] of [...languages].sort((a, b) => b[1].count - a[1].count).slice(0, 5)) {
        evidence.push({ label, path, detail: count + (count === 1 ? " file" : " files") + " by extension" });
    }
    const markers: [string, RegExp, string][] = [
        ["Project setup", /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|pom\.xml|go\.mod|build\.gradle|Cargo\.toml|pubspec\.yaml)$/i, "Dependency or build manifest"],
        ["API routes", /(?:^|\/)(?:app\/api\/(?:.*\/)?route\.[jt]s|pages\/api\/.+\.[jt]s|routes\/api\.php)$/i, "API route file present. Behaviour unverified."],
        ["Database migrations", /(?:^|\/)migrations?\/(?:.*\/)?(?!__init__\.py$).+\.(?:sql|py|rb|php|js|ts)$/i, "Migration file present. Application to a database unverified."],
        ["Testing", /(?:^|\/)(?:__tests__|tests?|spec)\/.*\.\w+$|(?:^|\/)test_.+\.py$|[._](?:test|spec)\.[a-z]+$|Test\.java$/i, "Test-like file found. Execution and coverage unknown."],
        ["Automation", /^\.github\/workflows\/[^/]+\.ya?ml$/i, "Workflow definition present. Run status unknown."],
        ["Documentation", /^readme(?:\.md|\.rst|\.txt)?$/i, "Root README present"],
    ];
    for (const [label, pattern, detail] of markers) {
        const file = files.find(f => pattern.test(f.path));
        if (!file) continue;
        const terms = label === "Documentation" && readme
            ? topics.filter(([re]) => re.test(readme)).map(([, name]) => name) : [];
        evidence.push({ label, path: file.path, detail: terms.length ? "README mentions " + terms.join(", ") : detail });
    }
    return evidence;
}

async function github(repo: string, endpoint: string, limit: number, signal: AbortSignal) {
    const response = await fetch("https://api.github.com/repos/" + repo + endpoint, {
        signal, cache: "no-store", redirect: "error",
        headers: { Accept: "application/vnd.github+json", "User-Agent": "Recruvia-Project-Review" },
    });
    if (response.status === 404) throw new ProjectError("Repository unavailable. Check the spelling and choose a public repository.", 404);
    if (response.status === 409) throw new ProjectError("This repository has no commits to review.");
    if (response.status === 403 || response.status === 429) {
        throw new ProjectError("GitHub limited this request. Try again later.", 429);
    }
    if (!response.ok || !response.body) throw new ProjectError("GitHub is unavailable. Try again later.", 503);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) {
            await reader.cancel();
            throw new ProjectError("This repository is too large for a complete review. Choose a smaller project.");
        }
        chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function collectEvidence(input: unknown, signal: AbortSignal) {
    const repo = repository(input);
    if (!repo) throw new ProjectError("Enter a public GitHub repository as owner/project or a full HTTPS link.", 400);
    const commits = await github(repo, "/commits?per_page=1", 128000, signal);
    const revision = commits[0]?.sha;
    const treeId = commits[0]?.commit?.tree?.sha;
    if (typeof revision !== "string" || typeof treeId !== "string" || !sha.test(revision) || !sha.test(treeId)) {
        throw new ProjectError("No readable revision found.");
    }
    const tree = await github(repo, "/git/trees/" + treeId + "?recursive=1", 2500000, signal);
    if (tree.sha !== treeId || tree.truncated !== false || !Array.isArray(tree.tree) || tree.tree.length > 8000) {
        throw new ProjectError("GitHub could not provide a complete file list. Choose a smaller project.");
    }
    const files: Entry[] = tree.tree.filter(usable);
    const doc = files.find(f => /^readme(?:\.md|\.rst|\.txt)?$/i.test(f.path));
    let readme: string | null = null;
    if (doc && doc.size <= 48000 && typeof doc.sha === "string" && sha.test(doc.sha)) {
        const blob = await github(repo, "/git/blobs/" + doc.sha, 85000, signal);
        if (blob.sha === doc.sha && blob.encoding === "base64" && typeof blob.content === "string") {
            readme = Buffer.from(blob.content, "base64").toString("utf8");
        }
    }
    const evidence = evidenceFrom(files, readme);
    if (!evidence.length) throw new ProjectError("No supported source, build, test or documentation files found.");
    return { repo, revision, evidence };
}

// No owner names, paths, project text, student details, repository code or URLs reach Gemini.
export function projectPrompt(evidence: Evidence[]) {
    const facts = evidence.map(({ label, detail }, i) => ({ number: i + 1, label, detail }));
    const text = { type: "STRING" };
    return {
        systemInstruction: { parts: [{ text: [
            "You are helping a student prepare to discuss a project. Use only the supplied observations.",
            "Write one short technical overview. A filename suggests structure only. README mentions are unverified.",
            "Give one specific gap to explore as a question about a supplied observation. The facts are partial. Never claim a feature is missing.",
            "Ask two different, concrete questions tied to a supplied source number. First ask which part the student personally contributed, if any. Then ask about a design choice or how to test it.",
            "No assumptions about authorship, implementation quality, working tests, mastery or hiring suitability.",
            "Plain English. No links, Markdown, ratings or scores. Each field must be under 260 characters.",
        ].join(" ") }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(facts) }] }],
        generationConfig: {
            temperature: 0.2, maxOutputTokens: 1800, responseMimeType: "application/json",
            responseSchema: { type: "OBJECT", required: ["summary", "gap", "questions"], properties: {
                summary: text, gap: text,
                questions: { type: "ARRAY", minItems: 2, maxItems: 2, items: { type: "OBJECT",
                    required: ["question", "source"], properties: { question: text, source: { type: "INTEGER", minimum: 1, maximum: facts.length } } } },
            } },
        },
    };
}

export function discussion(value: unknown, count: number): Discussion | null {
    const item = value as Discussion | null;
    const plain = (s: unknown) => typeof s === "string" && s.trim().length >= 8 && s.length <= 320 &&
        !/https?:|www\.|[<>\u0000-\u001F]|\b(?:hiring verdict|hire this|reject this|proficiency score)\b/i.test(s);
    if (!item || !plain(item.summary) || !plain(item.gap) || !Array.isArray(item.questions) || item.questions.length !== 2 ||
        item.questions.some(q => !q || !plain(q.question) || !Number.isInteger(q.source) || q.source < 1 || q.source > count) ||
        item.questions[0].question === item.questions[1].question) return null;
    return { summary: item.summary, gap: item.gap, questions: item.questions.map(({ question, source }) => ({ question, source })) };
}

// Store an exact signed snapshot, so database clients cannot invent a verified GitHub reading.
export function signReport(key: string, student: string, payload: string) {
    return createHmac("sha256", key).update(JSON.stringify(["recruvia/project/v1", student, payload])).digest("hex");
}

export function verifyReport(key: string, student: string, signed: SignedReview): ProjectReport | null {
    if (typeof signed?.payload !== "string" || Buffer.byteLength(signed.payload) > 16000 ||
        typeof signed.signature !== "string" || !/^[a-f0-9]{64}$/.test(signed.signature)) return null;
    const expected = signReport(key, student, signed.payload);
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signed.signature))) return null;
    return JSON.parse(signed.payload) as ProjectReport;
}
