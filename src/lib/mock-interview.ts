export type Track = "technical" | "hr";
export type Practice = { application: string; track: Track };
export type Level = "Guided" | "Standard" | "Challenge";
export type Coaching = { level: Level; marks: number[]; reasons: string[]; followUp: string; skill: string };
export type Session = { level?: Level; id: string; questions: string[]; signature: string };
export type Evaluation = { coach?: Coaching; question: string; score: number; strength: string; improve: string; example: string };
export type Review = Evaluation & { retry?: Evaluation };
export type Revision = { index: number; review: Evaluation };
export type Attempt = { id: string; completedAt: string; reviews: Review[] };
export type InterviewRequest = Practice & (
    { action: "retry"; attempt: string; index: number; answer: string } |
    { action: "followup"; session: Session; index: number; answer: string } |
    { action: "start" } | { action: "review"; session: Session; answers: string[] }
);

export const answerLimit = 2000;
export const followUpLimit = 240;
// Leave room for the generated question, separators and a clarification in the graded answer.
export const firstAnswerLimit = answerLimit - followUpLimit - 150;
export type FollowUp = { question: string; reply: string };

export function withClarification(answer: string, followUp: FollowUp | null) {
    if (!followUp) return answer;
    return answer.trim() + "\n\nFollow-up prompt: " + followUp.question + "\nMy clarification: " + followUp.reply;
}

// Ignore formatting differences introduced by dictation when comparing an in-session revision.
export function revisedAnswer(original: string, draft: string) {
    const words = (text: string) => text.toLowerCase().replace(/[\s.,!?;:]+/g, " ").trim();
    const updated = words(draft);
    return !!updated && updated !== words(original);
}

export type SpeechResults = ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;

// Web Speech replaces interim alternatives and repeats earlier final results on each event.
export function transcribe(base: string, results: SpeechResults, limit: number) {
    const parts = Array.from(results);
    const spoken = parts.map(part => part[0].transcript.trim()).filter(Boolean).join(" ");
    const draft = spoken ? [base.trimEnd(), spoken].filter(Boolean).join(" ") : base;
    return { value: draft.slice(0, limit), full: draft.length >= limit, interim: parts.some(part => !part.isFinal) };
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && !!value && !Array.isArray(value);
}

function validText(value: unknown, limit: number): value is string {
    return typeof value === "string" && !!value.trim() && value.length <= limit && !value.includes("\0");
}

function triple(input: unknown, limit: number) {
    if (!Array.isArray(input) || input.length !== 3 || !input.every(text => validText(text, limit))) return null;
    return input.map((text: string) => text.trim());
}

export function readQuestions(data: unknown) {
    const questions = record(data) && triple(data.questions, 800);
    if (!questions || new Set(questions.map(q => q.toLowerCase())).size !== 3) return null;
    return questions;
}

export function interviewRequest(input: unknown): InterviewRequest | null {
    if (!record(input)) return null;
    const { application, track, action, session } = input;
    if (typeof application !== "string" || !uuid.test(application) || (track !== "technical" && track !== "hr")) return null;
    if (action === "start") return { application, track, action };
    if (action === "retry") {
        const { attempt, index, answer } = input;
        if (typeof attempt !== "string" || !uuid.test(attempt) || typeof index !== "number"
            || !Number.isInteger(index) || index < 0 || index > 2 || !validText(answer, answerLimit)) return null;
        return { application, track, action, attempt, index, answer: answer.trim() };
    }
    if ((action !== "review" && action !== "followup") || !record(session) || typeof session.id !== "string" || !uuid.test(session.id)
        || typeof session.signature !== "string" || !/^[a-f0-9]{64}$/.test(session.signature)) return null;
    const questions = readQuestions(session);
    if (!questions) return null;
    const { level } = session;
    if (level !== undefined && level !== "Guided" && level !== "Standard" && level !== "Challenge") return null;
    const bound: Session = { ...(level ? { level } : {}), questions, id: session.id, signature: session.signature };
    if (action === "followup") {
        const { index, answer } = input;
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= questions.length
            || !validText(answer, firstAnswerLimit)) return null;
        return { application, track, action, session: bound, index, answer: answer.trim() };
    }
    const answers = triple(input.answers, answerLimit);
    return answers ? { application, track, action, session: bound, answers } : null;
}

export function readFollowUp(data: unknown, questions: string[]) {
    if (!record(data) || !validText(data.question, followUpLimit)) return null;
    const question = data.question.trim();
    if (!/^[^?\r\n]+\?$/.test(question) || /https?:|www\.|@|\b\d{10,}\b|[<>`]/i.test(question)
        || questions.some(q => q.toLowerCase() === question.toLowerCase())) return null;
    return question;
}

export function percentage(reviews: Review[]) {
    return Math.round(reviews.reduce((sum, review) => sum + review.score, 0) * 100 / 30);
}

// History comes newest first, already scoped to one application and one track.
export function progress(attempts: Attempt[]) {
    // Compare first answers on the same difficulty and scoring system only.
    const level = attempts[0]?.reviews[0]?.coach?.level;
    const scores = attempts.filter(a => a.reviews[0]?.coach?.level === level).map(attempt => percentage(attempt.reviews));
    return {
        count: scores.length, latest: scores[0] ?? null, best: scores.length ? Math.max(...scores) : null,
        change: scores.length > 1 ? scores[0] - scores[1] : null,
    };
}

export const maximum = [3, 3, 2, 2] as const;

export function criteria(track: Track) {
    return track === "technical"
        ? ["Accuracy", "Reasoning", "Trade-offs", "Clarity"]
        : ["Own actions", "Outcome", "Situation", "Reflection"];
}

// Proportions, not raw points. Ties favour the first (highest-weight) criterion.
export function focusIndex(marks: number[]) {
    return maximum.reduce<number>((weakest, cap, i) =>
        marks[i] * maximum[weakest] < marks[weakest] * cap ? i : weakest, 0);
}

export function practicePlan(history: Attempt[], track: Track) {
    const recent = history.filter(a => a.reviews.every(r => r.coach)).slice(0, 3);
    const scores = recent.map(a => percentage(a.reviews));
    const level: Level = scores[0] < 50 ? "Guided"
        : scores[0] >= 80 && scores[1] >= 80 ? "Challenge" : "Standard";
    const totals = maximum.map((_, i) => recent.reduce((sum, a) =>
        sum + a.reviews.reduce((n, r) => n + r.coach!.marks[i], 0), 0));
    const index = focusIndex(totals);
    const focus = totals[index] < recent.length * 3 * maximum[index] ? criteria(track)[index] : "";
    return { level, focus, rounds: recent.length };
}

function fourTexts(values: unknown, limit: number): values is string[] {
    return Array.isArray(values) && values.length === 4 && values.every(v => validText(v, limit));
}

// The model supplies evidence and a probe per criterion. The server decides the score and probe.
export function readCoaching(data: unknown, questions: string[], skills: string[], level: Level): Review[] | null {
    if (!record(data) || !Array.isArray(data.reviews) || ![1, 3].includes(questions.length)
        || data.reviews.length !== questions.length) return null;
    const result: Review[] = [];
    for (const [i, question] of questions.entries()) {
        const row = data.reviews.find(r => r?.number === i + 1);
        if (!record(row)) return null;
        const { marks, reasons, probes, skillIndex, strength, improve, example } = row;
        if (!Array.isArray(marks) || marks.length !== 4
            || marks.some((m, j) => !Number.isInteger(m) || m < 0 || m > maximum[j])
            || !fourTexts(reasons, 300) || !fourTexts(probes, 300)
            || typeof skillIndex !== "number" || !Number.isInteger(skillIndex)
            || skillIndex < 0 || skillIndex > Math.min(skills.length, 30)
            || !validText(strength, 800) || !validText(improve, 800) || !validText(example, 800)) return null;
        const skill = skills[skillIndex - 1] ?? "";
        result.push({
            question, score: marks.reduce((a, b) => a + b, 0),
            strength: strength.trim(), improve: improve.trim(), example: example.trim(),
            coach: { marks, reasons: reasons.map(r => r.trim()), level,
                skill: skill.length <= 100 ? skill : "", followUp: probes[focusIndex(marks)].trim() },
        });
    }
    return result;
}
