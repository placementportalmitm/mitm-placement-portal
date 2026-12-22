export type Budget = { days: number; minutes: number };
export type StudyStep = { skill: string; topic: string; task: string; checkpoint: string };
export type StudyPlan = Budget & { summary: string; steps: StudyStep[] };
export type SkillState = {
    title: string;
    description: string;
    required: string[];
    listed: string;
    revision: string;
    id: string | null;
    plan: StudyPlan | null;
    completed: number[];
    createdAt: string | null;
};

export const durations = [7, 14, 28];
export const dailyMinutes = [30, 60, 90];

export function dayRange(days: number, count: number, index: number) {
    const first = Math.floor(index * days / count) + 1;
    const last = Math.floor((index + 1) * days / count);
    return first === last ? "Day " + first : "Days " + first + "–" + last;
}

const resources: Record<string, [string, string]> = {
    react: ["React Quick Start", "https://react.dev/learn"],
    javascript: ["MDN JavaScript", "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting"],
    typescript: ["TypeScript Handbook", "https://www.typescriptlang.org/docs/handbook/intro.html"],
    "next.js": ["Learn Next.js", "https://nextjs.org/learn"],
    "node.js": ["Node.js introduction", "https://nodejs.org/en/learn/getting-started/introduction-to-nodejs"],
    "tailwind css": ["Tailwind CSS utility classes", "https://tailwindcss.com/docs/styling-with-utility-classes"],
    python: ["Python tutorial", "https://docs.python.org/3/tutorial/"],
    postgresql: ["PostgreSQL tutorial", "https://www.postgresql.org/docs/current/tutorial.html"],
    excel: ["Excel help and training", "https://support.microsoft.com/en-us/excel"],
    "machine learning": ["Google ML Crash Course", "https://developers.google.com/machine-learning/crash-course"],
    java: ["Learn Java", "https://dev.java/learn/"],
    git: ["Pro Git", "https://git-scm.com/book/en/v2"],
    "power bi": ["Microsoft Power BI training", "https://learn.microsoft.com/en-us/training/powerplatform/power-bi/"],
    html: ["MDN Learn web development", "https://developer.mozilla.org/en-US/docs/Learn_web_development"],
};
resources.css = resources.html;
resources.sql = resources.postgresql;
resources.nextjs = resources["next.js"];
resources["ms excel"] = resources.excel;
resources["microsoft excel"] = resources.excel;
resources.ml = resources["machine learning"];

// Never navigate to a model-generated URL. Unknown topics get a clearly labelled course search.
export function learningResource(key: string) {
    if (Object.hasOwn(resources, key)) {
        const [name, url] = resources[key];
        return { name, url };
    }
    const url = new URL("https://ocw.mit.edu/search/");
    url.searchParams.set("q", key.slice(0, 100));
    return { name: "Search MIT OpenCourseWare", url: url.href };
}

type Lesson = { name: string; url: string };
const youtube = (id: string, title: string): Lesson => ({ name: title, url: "https://www.youtube.com/watch?v=" + id });
const series = (topic: string): Lesson => ({
    name: "Microsoft Learn · Beginner series", url: "https://learn.microsoft.com/en-us/shows/beginners-series-to-" + topic + "/",
});
const web = { name: "Harvard CS50 · HTML and CSS", url: "https://cs50.harvard.edu/web/2020/weeks/0/" };
const sql = { name: "Harvard CS50 · Databases with SQL", url: "https://cs50.harvard.edu/sql/" };
const lessons: Record<string, Lesson[]> = {
    react: [youtube("x4rFhThSX04", "YouTube · React with practice projects"), { name: "Scrimba · Interactive React course", url: "https://scrimba.com/learn-react-c0e" }],
    "next.js": [youtube("I1V9YWqRIeI", "YouTube · Build a full stack app with Next.js 16")],
    "node.js": [series("nodejs"), youtube("Oe421EPjeBE", "YouTube · Node.js and Express")],
    postgresql: [youtube("qw--VYLpxG4", "YouTube · PostgreSQL for beginners"), sql],
    "tailwind css": [youtube("H_kSd4kn0E8", "YouTube · Tailwind CSS v4 crash course")],
    sql: [sql], html: [web], css: [web],
    javascript: [series("javascript")],
    typescript: [youtube("30LWjhZzg50", "YouTube · TypeScript fundamentals")],
    python: [{ name: "Harvard CS50 · Programming with Python", url: "https://cs50.harvard.edu/python/" }],
    "machine learning": [{ name: "Harvard CS50 · AI with Python", url: "https://cs50.harvard.edu/ai/" }],
    java: [youtube("xk4_1vDrzzo", "YouTube · Java for beginners")],
    git: [youtube("RGOj5yH7evk", "YouTube · Git and GitHub")],
    excel: [youtube("Vl0H-qTclOg", "YouTube · Excel for beginners")],
    "power bi": [youtube("VaOhNqNtGGE", "YouTube · Power BI for beginners")],
};
lessons["ms excel"] = lessons["microsoft excel"] = lessons.excel;
lessons.ml = lessons["machine learning"];
lessons.nextjs = lessons["next.js"];

// Links are curated or restricted to platform searches. No generated URLs or profile data.
export function studyResources(key: string) {
    const direct = Object.hasOwn(lessons, key) ? lessons[key] : [];
    const safe = key.length <= 100 && !/@|https?:|www\.|\d{7,}|\b\d[a-z]{2}\d{2}[a-z]{2}\d{3}\b/i.test(key);
    const query = safe ? key : "";
    const video = new URL("https://www.youtube.com/results");
    video.searchParams.set("search_query", (query + " beginner tutorial").trim());
    const course = new URL("https://www.coursera.org/search");
    course.searchParams.set("query", query);
    const search = [
        { name: "Search YouTube", url: video.href },
        { name: "Search Coursera", url: course.href },
    ];
    const reading = learningResource(query);
    return { direct, reading, search };
}
