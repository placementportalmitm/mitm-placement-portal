export type Track = "technical" | "hr";
export type Practice = { application: string; track: Track };
export type Session = { id: string; questions: string[]; signature: string };
export type Review = { question: string; score: number; strength: string; improve: string; example: string };
export type Attempt = { id: string; completedAt: string; reviews: Review[] };
export type InterviewRequest = Practice & (
    { action: "start" } | { action: "review"; session: Session; answers: string[] }
);

export const answerLimit = 2000;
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
    if (action !== "review" || !record(session) || typeof session.id !== "string" || !uuid.test(session.id)
        || typeof session.signature !== "string" || !/^[a-f0-9]{64}$/.test(session.signature)) return null;
    const questions = readQuestions(session);
    const answers = triple(input.answers, answerLimit);
    if (!questions || !answers) return null;
    return { application, track, action, session: { questions, id: session.id, signature: session.signature }, answers };
}

// Only accept a complete, uniquely numbered review for each question. Ignore extra model fields.
export function readReviews(data: unknown, questions: string[]): Review[] | null {
    if (!record(data) || !Array.isArray(data.reviews) || data.reviews.length !== 3 || questions.length !== 3) return null;
    const reviews: Review[] = [];
    for (const [index, question] of questions.entries()) {
        const review = data.reviews.find(row => row?.number === index + 1);
        if (!record(review)) return null;
        const { score, strength, improve, example } = review;
        if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 10
            || !validText(strength, 800) || !validText(improve, 800) || !validText(example, 800)) return null;
        reviews.push({ question, score, strength: strength.trim(), improve: improve.trim(), example: example.trim() });
    }
    return reviews;
}

export function percentage(reviews: Review[]) {
    return Math.round(reviews.reduce((sum, review) => sum + review.score, 0) * 100 / 30);
}

// History comes newest first, already scoped to one application and one track.
export function progress(attempts: Attempt[]) {
    const scores = attempts.map(attempt => percentage(attempt.reviews));
    return {
        count: scores.length, latest: scores[0] ?? null, best: scores.length ? Math.max(...scores) : null,
        change: scores.length > 1 ? scores[0] - scores[1] : null,
    };
}
