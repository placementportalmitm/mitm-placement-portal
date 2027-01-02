import type { StudyPlan } from "./skill-plan";

type Score = { day: string; score: number };
type Topic = { topic: string; exercise: string };
type Signal = { track: "technical" | "hr"; skill: string; marks: number[]; day: string };
export type Preparation = {
    today: string; interview: string | null;
    settings: { minutes: number; deadline: string | null; focus: string | null } | null;
    activity: { day: string; skill: string; learned: boolean; exercised: boolean }[];
    practice: { skill: string; active: boolean; scores: Score[]; topics: Topic[] }[];
    signals: Signal[];
};

const dayMs = 86400000;
export function shiftDay(day: string, count: number) {
    return new Date(Date.parse(day) + count * dayMs).toISOString().slice(0, 10);
}
export function indiaDay(now = Date.now()) {
    return new Date(now + 330 * 60000).toISOString().slice(0, 10);
}

// Input is newest first, with only the last result from each distinct IST day.
export function recall(scores: Score[]) {
    const [latest, previous] = scores;
    if (!latest) return { label: "Untested", due: "", retained: false, change: null };
    const strong = latest.score >= 80;
    const retained = strong && previous?.score >= 80 && latest.day >= shiftDay(previous.day, 7);
    const interval = retained ? 28 : strong ? 7 : latest.score >= 60 ? 3 : 1;
    return {
        label: retained ? "Retained" : strong ? "Check recall" : latest.score >= 60 ? "Developing" : "Revise",
        due: shiftDay(latest.day, interval), retained,
        change: previous ? latest.score - previous.score : null,
    };
}

const practice = {
    technical: [
        ["Accuracy", "Work through one example and check the result against the lesson."],
        ["Reasoning", "Write your approach in three steps. Explain why each step is needed."],
        ["Trade-offs", "Compare two approaches. Give a constraint that would change your choice."],
        ["Clarity", "Explain the idea in 60 seconds using one concrete example."],
    ],
    hr: [
        ["Own actions", "Describe a team task. Separate your own decisions from what the team did."],
        ["Outcome", "Describe the result and how you checked it. Use only evidence you have."],
        ["Situation", "Summarise the context, goal and constraint of one real project."],
        ["Reflection", "Describe what you learned and one change you would make next time."],
    ],
};
function interviewFocus(signals: Signal[]) {
    const candidates = (["technical", "hr"] as const).flatMap(track => {
        const rows = signals.filter(s => s.track === track);
        if (!rows.length) return [];
        return [3, 3, 2, 2].map((cap, i) => ({
            track, label: practice[track][i][0], exercise: practice[track][i][1],
            ratio: rows.reduce((sum, s) => sum + s.marks[i], 0) / (rows.length * cap),
        }));
    });
    return candidates.filter(c => c.ratio < 0.8).sort((a, b) => a.ratio - b.ratio)[0];
}

type Options = { language?: "en" | "kn"; missing: string[]; matched: string[]; plan: StudyPlan | null; key: (s: string) => string };

export function studyBlocks(minutes: number) {
    const learn = Math.floor(minutes / 3);
    return { learn, exercise: minutes - learn - 10, quiz: 10 };
}

function freshTask(skill: string, day: string, language: "en" | "kn") {
    const tasks = language === "kn" ? [
        skill + " ವಿಷಯವನ್ನು ಸಹೋದ್ಯೋಗಿಗೆ 60 ಸೆಕೆಂಡ್‌ಗಳಲ್ಲಿ ವಿವರಿಸಿ. ಪ್ರತಿ ಅಂಶವನ್ನು ಪಾಠದ ಜೊತೆ ಪರಿಶೀಲಿಸಿ.",
        "ಈ ಹುದ್ದೆಯಲ್ಲಿ " + skill + " ಬಳಸುವ ಎರಡು ವಿಧಾನಗಳನ್ನು ಹೋಲಿಸಿ. ಆಯ್ಕೆ ಬದಲಿಸುವ ಮಿತಿಯನ್ನು ಗುರುತಿಸಿ.",
        skill + " ಸಮಸ್ಯೆಯನ್ನು ಟಿಪ್ಪಣಿಗಳಿಲ್ಲದೆ ಬಿಡಿಸಿ. ಫಲಿತಾಂಶ ಮತ್ತು ಅದನ್ನು ಪರಿಶೀಲಿಸುವ ಒಂದು ವಿಧಾನವನ್ನು ವಿವರಿಸಿ.",
        skill + " ವಿಷಯದಲ್ಲಿ ಆಗುವ ಸಾಮಾನ್ಯ ತಪ್ಪನ್ನು ಗುರುತಿಸಿ, ಸರಿಪಡಿಸಿ ಮತ್ತು ಫಲಿತಾಂಶ ಪರಿಶೀಲಿಸಿ.",
        "ಈ ಹುದ್ದೆಯ ಹೊಸ ಉದಾಹರಣೆಯಲ್ಲಿ " + skill + " ಬಳಸಿ. ಒಂದು ಊಹೆಯನ್ನು ಬದಲಿಸಿ ಫಲಿತಾಂಶವನ್ನು ಅಂದಾಜಿಸಿ ಪರಿಶೀಲಿಸಿ.",
        skill + " ಬಳಸಿ ಚಿಕ್ಕ ಪ್ರಾಜೆಕ್ಟ್ ರೂಪಿಸಿ. ಬೇಕಾದ ಮಾಹಿತಿ, ಅಂತಿಮ ಫಲ ಮತ್ತು ಯಶಸ್ಸಿನ ಅಳತೆ ಪಟ್ಟಿ ಮಾಡಿ.",
        skill + " ವಿಷಯದ ಮೂರು ತತ್ವಗಳನ್ನು ನೆನಪಿಸಿ. ಒಂದನ್ನು ನೈಜ ಕೆಲಸದಲ್ಲಿ ಪರೀಕ್ಷಿಸಿ ತಪ್ಪುಗಳನ್ನು ಸರಿಪಡಿಸಿ.",
    ] : [
        "Give a 60-second explanation of " + skill + " for a colleague. Check each claim against the lesson.",
        "Compare two ways to use " + skill + " on this job. Identify the constraint that changes your choice.",
        "Work through a small " + skill + " problem without notes. Explain your result and one way to verify it.",
        "Find a common mistake in " + skill + ". Demonstrate the problem, correct it and check the outcome.",
        "Use " + skill + " on a new example from the role. Change one assumption and predict the result before checking.",
        "Draft a small project using " + skill + ". List the inputs, the deliverable and a measurable success condition.",
        "Recall three principles of " + skill + " from memory. Test one on a realistic task and correct any gaps.",
    ];
    return tasks[Math.floor(Date.parse(day) / dayMs) % tasks.length];
}

export function dailyPlan(data: Preparation, { missing, matched, plan, key, language = "en" }: Options) {
    const { today, settings } = data;
    const deadline = [settings?.deadline, data.interview].filter((d): d is string => !!d && d >= today).sort()[0];
    const length = deadline ? Math.min(7, 1 + (Date.parse(deadline) - Date.parse(today)) / dayMs) : 7;
    const minutes = settings?.minutes ?? plan?.minutes ?? 30;
    const skills = [...missing, ...matched].filter(s => s.length <= 100);
    const general = interviewFocus(data.signals.filter(s => !s.skill || !skills.some(label => key(label) === key(s.skill))));
    const rows = skills.map(skill => {
        const id = key(skill);
        const history = data.practice.find(p => key(p.skill) === id);
        const scores = history?.scores ?? [];
        const latest = scores[0];
        const active = !!history?.active;
        const gap = history?.topics[0];
        const check = recall(scores);
        const signal = interviewFocus(data.signals.filter(s => key(s.skill) === id && (!latest || s.day >= latest.day)));
        const tasks = data.activity.find(a => a.skill === skill && a.day === today);
        const learned = !!tasks?.learned, exercised = !!tasks?.exercised;
        const tested = latest?.day === today;
        const done = Number(learned) + Number(exercised) + Number(tested);
        const step = plan?.steps.find(s => key(s.skill) === id);
        const exercise = gap?.exercise || signal?.exercise || step?.task || general?.exercise || freshTask(skill, today, language);
        return { skill, scores, active, gap, check, signal, latest, learned, exercised, tested, done, exercise,
            missing: missing.includes(skill), focus: settings?.focus === skill };
    });
    const schedule = [];
    const assigned = new Map<string, number>();
    for (let n = 0; n < length && rows.length; n++) {
        const day = shiftDay(today, n);
        function priority(r: typeof rows[number]) {
            const prior = assigned.get(r.skill);
            // Reserve the actual recall date even when this skill was assigned earlier in the preview.
            if (n > 0 && r.check.due === day) return -70;
            if (prior !== undefined) return 100 + prior;
            if (!n && r.focus) return -120;
            if (!n && r.done) return -100 - r.done;
            if (!n && r.active) return -90;
            if (r.check.due && r.check.due <= day) return -60 + (r.latest?.score ?? 0) / 10;
            if (r.check.due && r.check.due > day && !r.signal) return 20 + (Date.parse(r.check.due) - Date.parse(day)) / dayMs;
            if (r.signal) return -40 + r.signal.ratio;
            if (r.gap) return -20;
            return r.missing ? 0 : 10;
        }
        const row = [...rows].sort((a,b) => priority(a) - priority(b))[0];
        const repeat = assigned.has(row.skill);
        assigned.set(row.skill, n);
        const reason = !n && row.active ? "Resume quiz" : row.check.due && (row.check.due === day || (!repeat && row.check.due < day)) ? "Revision due" :
            row.signal ? "Interview feedback" : row.gap ? "Missed topic" : row.focus ? "Your focus" :
            row.missing && !row.latest ? "Check your skills" : "Applied practice";
        schedule.push({ day, row, reason, task: repeat ? freshTask(row.skill, day, language) : row.exercise });
    }
    const activeDays = new Set([...data.activity.map(a => a.day), ...rows.flatMap(r => r.scores.map(s => s.day))]
        .filter(day => day >= shiftDay(today, -6) && day <= today));
    return { rows, schedule, minutes, blocks: studyBlocks(minutes), deadline, general, activeDays: activeDays.size,
        retained: rows.filter(r => r.check.retained).length, due: rows.filter(r => r.check.due && r.check.due <= today).length };
}
