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
