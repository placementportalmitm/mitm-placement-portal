import type { SupabaseClient } from "@supabase/supabase-js";

type Lesson = {name: string; url: string};
type Guide = { interests: string[]; role: string; example: string; course: Lesson };
const ocw = (name: string, slug: string) => ({ name: "MIT OpenCourseWare · " + name, url: "https://ocw.mit.edu/courses/" + slug + "/" });

// These examples illustrate how to practise a skill. They are never eligibility or ranking criteria.
export const guides: Record<string, Guide> = {
    "Civil Engineering": {
        interests: ["Construction planning", "Quantity surveying"], role: "Site planning trainee",
        example: "Use a drawing and a quantity sheet to reconcile material volumes, units and cost estimates.",
        course: ocw("Project management", "1-040-project-management-spring-2009"),
    },
    "Computer Engineering": {
        interests: ["Computer architecture", "Digital systems"], role: "Hardware validation trainee",
        example: "Compare cache misses on two access patterns and explain the latency difference.",
        course: ocw("Computation structures", "6-004-computation-structures-spring-2017"),
    },
    "CSBS": {
        interests: ["Business process design", "Operations analytics"], role: "Business systems analyst",
        example: "Map an order approval workflow and use transaction data to locate a bottleneck.",
        course: ocw("Integrating enterprise systems", "15-565j-integrating-esystems-global-information-systems-spring-2002"),
    },
    "CSE": {
        interests: ["Algorithms", "Software design"], role: "Software engineer",
        example: "Choose a data structure for campus search and compare time and memory on sample inputs.",
        course: ocw("Introduction to algorithms", "6-006-introduction-to-algorithms-spring-2020"),
    },
    "CSE (AI)": {
        interests: ["Intelligent agents", "Search and reasoning"], role: "AI application developer",
        example: "Compare search strategies on a small route map with a time constraint.",
        course: ocw("Artificial intelligence", "6-034-artificial-intelligence-fall-2010"),
    },
    "CSE (AI/ML)": {
        interests: ["Model evaluation", "Machine learning"], role: "Machine learning trainee",
        example: "Check a classifier for data leakage and explain false positives on held-out data.",
        course: { name: "Google ML Crash Course", url: "https://developers.google.com/machine-learning/crash-course/" },
    },
    "CSE (Data Science)": {
        interests: ["Statistical modelling", "Data visualisation"], role: "Data analyst",
        example: "Clean a sample sales dataset and explain how a missing segment affects a trend.",
        course: ocw("Statistical thinking and data analysis", "15-075j-statistical-thinking-and-data-analysis-fall-2011"),
    },
    "CSE (IoT & Cyber Security)": {
        interests: ["Connected devices", "Device reliability"], role: "IoT integration trainee",
        example: "Inspect simulated sensor readings for dropped messages and plan safe access controls.",
        course: ocw("Digital systems laboratory", "6-111-introductory-digital-systems-laboratory-spring-2006"),
    },
    "ECE": {
        interests: ["Signal processing", "Circuit design"], role: "Electronics test engineer",
        example: "Interpret a simulated waveform, isolate noise and compare the measured signal with a reference.",
        course: ocw("Circuits and electronics", "6-002-circuits-and-electronics-spring-2007"),
    },
    "ISE": {
        interests: ["Database design", "Information systems"], role: "Database developer",
        example: "Reconcile duplicate records in a sample catalogue and compare two query plans.",
        course: ocw("Database systems", "6-830-database-systems-fall-2010"),
    },
    "Mechanical Engineering": {
        interests: ["Manufacturing", "Product design"], role: "Production engineer trainee",
        example: "Use tolerance and cycle time data to compare two manufacturing options for a part.",
        course: ocw("Design and manufacturing", "2-008-design-and-manufacturing-ii-spring-2025"),
    },
    "MBA": {
        interests: ["Marketing strategy", "Operations management"], role: "Business analyst",
        example: "Compare sales forecasts across regions using a spreadsheet and present one recommendation with its assumptions.",
        course: ocw("Marketing management", "15-810-marketing-management-analytics-frameworks-and-applications-fall-2015"),
    },
    "MCA": {
        interests: ["Application development", "Software testing"], role: "Application developer",
        example: "Plan a booking workflow, validate inputs and test what happens when a request is repeated.",
        course: ocw("Software construction", "6-005-software-construction-spring-2016"),
    },
    "M.Tech (Civil)": {
        interests: ["Structural analysis", "Infrastructure research"], role: "Structural modelling trainee",
        example: "Use a classroom beam model to compare measured and predicted deflection and explain uncertainty.",
        course: ocw("Engineering mechanics", "1-050-engineering-mechanics-i-fall-2007"),
    },
    "M.Tech (CSE)": {
        interests: ["Distributed systems", "Systems research"], role: "Systems software engineer",
        example: "Design a reproducible experiment to compare response times and recovery in replicated services.",
        course: ocw("Distributed computer systems engineering", "6-824-distributed-computer-systems-engineering-spring-2006"),
    },
    "M.Tech (Thermal Power)": {
        interests: ["Thermal systems", "Energy efficiency"], role: "Thermal performance analyst",
        example: "Use a simulated plant dataset to compare heat rates and explain a change in cycle efficiency.",
        course: ocw("Advanced thermodynamics", "2-43-advanced-thermodynamics-spring-2024"),
    },
};

export type LearningContext = (Guide & { programme: string }) | null;
type Programme = { short: string; value: string; label?: string };
const legacy: Record<string,string> = { ce:"Civil Engineering", civil:"Civil Engineering", me:"Mechanical Engineering",
    mech:"Mechanical Engineering", aiml:"CSE (AI/ML)", ai:"CSE (AI)", ds:"CSE (Data Science)", "ai/ml":"CSE (AI/ML)" };

export function learningContext(programmes: Programme[], branch?: string | null, department?: string | null): LearningContext {
    for (const name of [branch,department]) {
        if (!name?.trim()) continue;
        const key = name.trim().toLowerCase();
        const match = programmes.find(p=>[p.short,p.value,p.label].some(v=>v?.toLowerCase()===key) || p.short===legacy[key]);
        if (match && Object.hasOwn(guides,match.short)) return { programme:match.short, ...guides[match.short] };
    }
    return null;
}

// Resolve the owner's saved programme using the caller's RLS session. Never put free-form branch text in prompts.
export async function studentContext(db: SupabaseClient, userId: string, programmes: Programme[]) {
    const { data, error } = await db.from("students").select("branch,department").eq("id",userId).maybeSingle();
    if (error || !data) throw new Error("Student profile unavailable");
    return learningContext(programmes,data.branch,data.department);
}

export function programmeInstruction(context: LearningContext, task?: string) {
    if (!context) return "";
    const scope = task === "career" ?
        "Offer a related path when relevant, and include transferable options guided by the selected interests." :
        "Use this lens for a practical example only if compatible with the target skill, role, level and stated constraints.";
    return [
        "The student's programme is " + context.programme + ".",
        "Possible role for context: " + context.role + ". Example: " + context.example,
        scope, "Keep the actual role and chosen skills primary. Never infer skill, experience or suitability from a programme.",
        "Avoid programming questions for non-coding tasks. Use realistic units and state assumptions for numerical work.",
        "Treat engineering calculations as classroom exercises. Do not prescribe real-world design decisions.",
    ].join(" ");
}

const extra: [RegExp, Lesson][] = [
    [/^(?:autocad|auto cad|cad drafting)$/, {name:"Autodesk · Your first drawing",url:"https://www.autodesk.com/learn/ondemand/tutorial/your-first-drawing-lines-and-shapes"}],
    [/^(?:finance|financial management|corporate finance)$/,ocw("Financial management","15-414-financial-management-summer-2003")],
    [/^(?:accounting|financial accounting|managerial accounting)$/,ocw("Financial and managerial accounting","15-501-introduction-to-financial-and-managerial-accounting-spring-2004")],
    [/^(?:marketing|marketing management|marketing strategy)$/, guides.MBA.course],
    [/^(?:project management|construction management|construction planning|quantity surveying|estimation)$/,guides["Civil Engineering"].course],
    [/^(?:probability|statistics|statistical analysis)$/,ocw("Probability and statistics","18-05-introduction-to-probability-and-statistics-spring-2022")],
    [/^(?:thermodynamics|thermal engineering)$/,guides["M.Tech (Thermal Power)"].course],
    [/^(?:dbms|database management|database design)$/,guides.ISE.course],
    [/^(?:digital electronics|circuit design|electronics)$/,guides.ECE.course],
    [/^(?:manufacturing|manufacturing processes)$/,guides["Mechanical Engineering"].course],
];

export function programmeResources(context: LearningContext, skill: string) {
    const specific = extra.find(([pattern])=>pattern.test(skill.trim().toLowerCase()))?.[1];
    return [...new Set([specific, context?.course].filter((value): value is Lesson=>!!value))];
}
