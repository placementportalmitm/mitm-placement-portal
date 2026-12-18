export const recommendations = {
    advance: "Advance",
    hold: "Hold",
    do_not_advance: "Do not advance",
};

export type Recommendation = keyof typeof recommendations;
export type Evaluation = {
    round_name: string;
    technical: number;
    communication: number;
    recommendation: Recommendation;
    feedback: string;
    revision: number;
    created_at: string;
    updated_at: string;
};

export type EvaluationHistory = {
    read_only: boolean;
    rounds: string[];
    evaluations: Evaluation[];
};

export const cleanRound = (name: string) => name.trim().replace(/\s+/g, " ");
const roundKey = (name: string) => cleanRound(name).toLowerCase();

export function suggestedRounds(history: EvaluationHistory, current: string | null) {
    const used = new Set(history.evaluations.map(row => roundKey(row.round_name)));
    const choices: string[] = [];
    for (const name of [current ?? "", ...history.rounds]) {
        const key = roundKey(name);
        if (!key || used.has(key)) continue;
        used.add(key);
        choices.push(cleanRound(name));
    }
    return choices;
}

export function evaluationInput(form: FormData, history: EvaluationHistory, editing: Evaluation | null) {
    const round = editing?.round_name ?? cleanRound(String(form.get("round") ?? ""));
    const feedback = String(form.get("feedback") ?? "").trim();
    const technical = Number(form.get("technical"));
    const communication = Number(form.get("communication"));
    const recommendation = String(form.get("recommendation") ?? "");
    if (history.read_only) return "This drive is cancelled. Evaluations are read-only.";
    if (!round || round.length > 80) return "Enter a round name of up to 80 characters.";
    if (!editing && history.evaluations.some(saved => roundKey(saved.round_name) === roundKey(round))) {
        return "This round is already saved. Edit the existing evaluation or give the next round a different name.";
    }
    if (![technical, communication].every(n => Number.isInteger(n) && n >= 1 && n <= 5)) {
        return "Choose a rating from 1 to 5 for both skills.";
    }
    if (!Object.hasOwn(recommendations, recommendation)) return "Choose a recommendation.";
    if (feedback.length > 2000) return "Keep private feedback within 2,000 characters.";
    return {
        p_round: round, p_technical: technical, p_communication: communication,
        p_feedback: feedback, p_recommendation: recommendation, p_revision: editing?.revision ?? 0,
    };
}
