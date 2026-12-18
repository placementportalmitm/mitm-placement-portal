export const feedbackFields = "id,job_id,created_at,experience_rating,difficulty_level,feedback_text,rounds,preparation_tips";
export const feedbackResults = new Set(["accepted", "declined", "rejected", "offer_expired"]);
export const maxRounds = 8;

export type FeedbackRound = { name: string; difficulty: number; questions: string };
export type FeedbackDraft = {
    experience_rating: number;
    difficulty_level: number;
    feedback_text: string;
    preparation_tips: string;
    rounds: FeedbackRound[];
};
export type DriveFeedback = FeedbackDraft & { id: string; job_id: string; created_at: string };

const validRating = (score: number) => Number.isInteger(score) && score >= 1 && score <= 5;

// Only these fields can be sent when editing. Supabase owns the reviewer and timestamp.
export function prepareFeedback(draft: FeedbackDraft): { error: string } | { payload: FeedbackDraft } {
    if (!validRating(draft.experience_rating) || !validRating(draft.difficulty_level)) {
        return { error: "Choose a rating for both your experience and the overall difficulty." };
    }
    const feedback_text = draft.feedback_text.trim();
    const preparation_tips = draft.preparation_tips.trim();
    if (!feedback_text || feedback_text.length > 2000) return { error: "Describe your experience in 1 to 2,000 characters." };
    if (preparation_tips.length > 1000) return { error: "Limit preparation tips to 1,000 characters." };
    if (draft.rounds.length > maxRounds) return { error: "Include up to " + maxRounds + " rounds." };
    const rounds = draft.rounds.map(({ name, difficulty, questions }) => ({
        name: name.trim(), difficulty, questions: questions.trim(),
    }));
    const invalid = rounds.findIndex(round => !round.name || round.name.length > 80 ||
        !validRating(round.difficulty) || round.questions.length > 800);
    if (invalid >= 0) return { error: "Check the name, difficulty and topics for round " + (invalid + 1) + "." };
    return { payload: {
        experience_rating: draft.experience_rating, difficulty_level: draft.difficulty_level,
        feedback_text, preparation_tips, rounds,
    } };
}
