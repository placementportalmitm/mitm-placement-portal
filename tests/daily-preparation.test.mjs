import test from "node:test";
import assert from "node:assert/strict";
import { dailyPlan, indiaDay, recall, shiftDay, studyBlocks } from "../src/lib/daily-preparation.ts";
import { readQuiz, quizPrompt } from "../src/lib/skill-assessment.ts";

const today = "2027-01-01";
const base = { today, settings: null, interview: null, activity: [], practice: [], signals: [] };
const options = { missing: ["Git"], matched: ["Excel", "SQL"], key: s => s.toLowerCase(), plan: null };
const plan = (overrides = {}) => dailyPlan({ ...base, ...overrides }, options);
const score = (days, value) => ({ day: shiftDay(today, -days), score: value });
const skill = (scores, topics = []) => ({ skill: "sql", scores, topics, active: false });

test("IST day rolls at 18:30 UTC including month and year boundaries", () => {
    assert.equal(indiaDay(Date.parse("2026-12-31T18:29:59Z")), "2026-12-31");
    assert.equal(indiaDay(Date.parse("2026-12-31T18:30:00Z")), today);
    assert.equal(shiftDay("2028-02-28", 1), "2028-02-29");
});

test("schedule starts with a missing skill, honours preference and shortens at the earlier interview", () => {
    const fresh = plan();
    assert.equal(fresh.schedule.length, 7);
    assert.deepEqual(fresh.schedule.slice(0,3).map(s => s.row.skill), ["Git", "Excel", "SQL"]);
    const short = plan({ settings: { focus: "Excel", minutes: 60, deadline: "2027-01-20" }, interview: "2027-01-02" });
    assert.equal(short.minutes, 60);
    assert.equal(short.schedule.length, 2);
    assert.equal(short.schedule[0].row.skill, "Excel");
    assert.equal(plan({ interview: today }).schedule.length, 1);
    assert.equal(plan({ interview: "2026-12-25" }).schedule.length, 7);
});

test("interview gaps can prioritise a listed skill and HR gaps do not fabricate technical skills", () => {
    const signals = [{ skill: "sql", track: "technical", marks: [3, 1, 2, 2], day: today },
        { skill: "", track: "hr", marks: [3, 3, 2, 0], day: today }];
    const p = plan({ signals });
    assert.equal(p.schedule[0].row.signal.label, "Reasoning");
    assert.equal(p.schedule[0].row.skill, "SQL");
    assert.equal(p.general.label, "Reflection");
    assert.equal(plan({ signals: [{ ...signals[0], marks: [3,3,2,2] }] }).schedule[0].row.skill, "Git");
});

test("due reviews use the missed exercise and submitted work counts once without losing progress", () => {
    const topics = [{ topic: "Null handling", exercise: "Compare two counts." }];
    const p = plan({ practice: [skill([score(2, 40)], topics)] });
    assert.equal(p.schedule[0].row.exercise, topics[0].exercise);
    assert.equal(p.schedule[0].reason, "Revision due");
    assert.equal(p.due, 1);
    const after = plan({ practice: [skill([score(0, 80), score(2, 40)])],
        activity: [{ day: today, skill: "SQL", learned: true, exercised: true }] });
    assert.equal(after.activeDays, 2);
    assert.equal(after.schedule[0].row.done, 3);
    assert.equal(after.schedule[0].row.check.change, 40);
    assert.equal(after.retained, 0);
});

test("recall uses 1, 3, 7 and 28 days, declines after a low result and ignores immediate repeats", () => {
    assert.equal(recall([]).label, "Untested");
    assert.equal(recall([score(0,40)]).due, shiftDay(today,1));
    assert.equal(recall([score(0,60)]).due, shiftDay(today,3));
    assert.equal(recall([score(0,80)]).due, shiftDay(today,7));
    assert.equal(recall([score(0,100),score(0,100)]).retained,false);
    assert.equal(recall([score(0,100),score(6,100)]).retained,false);
    assert.equal(recall([score(0,80),score(7,80)]).due,shiftDay(today,28));
    assert.equal(recall([score(0,40),score(7,80),score(14,80)]).retained,false);
});

test("reassessment requires the queued topics, avoids older prompts and sends no prior answers", () => {
    const practice = { level: "Applied", last: null, topics: [{topic:"Joins",exercise:"private"}, {topic:"Nulls",exercise:"private"}],
        recentPrompts: ["How many rows are counted?"] };
    const prompt = quizPrompt("SQL", {title:"Analyst", description:"Reports"}, practice);
    const data = JSON.parse(prompt.contents[0].parts[0].text);
    assert.deepEqual(data.weakTopics, ["Joins","Nulls"]);
    assert.doesNotMatch(JSON.stringify(data), /private/);
    const questions = ["Joins","Nulls","Sort","Select","Union"].map((topic,i) => ({
        topic, question: "What is the output for example " + i + "?", correct: 0,
        choices: ["One","Two","Three","Four"], explanation: "Count rows", revision: "Try an example",
    }));
    assert.ok(readQuiz({questions}, null, practice));
    questions[0].topic = "Group";
    assert.equal(readQuiz({questions}, null, practice), null);
    questions[0].topic = "Joins";
    questions[0].question = " HOW MANY rows are counted ! ";
    assert.equal(readQuiz({questions}, null, practice), null);
});

test("daily exercises rotate even with just one skill and time splits always fit", () => {
    const week = dailyPlan(base, { ...options, missing: [], matched: ["SQL"] });
    assert.equal(new Set(week.schedule.map(item => item.task)).size, 7);
    for (const minutes of [30,60,90]) {
        const { learn, exercise, quiz } = studyBlocks(minutes);
        assert.equal(learn + exercise + quiz, minutes);
        assert.ok(Math.min(learn, exercise, quiz) >= 10);
    }
});

test("a skill completed today returns on the scheduled recall day, even before other skills", () => {
    const p = plan({ practice: [skill([score(0, 40)])] });
    assert.equal(p.schedule[0].row.skill, "SQL");
    assert.equal(p.schedule[1].row.skill, "SQL");
    assert.equal(p.schedule[1].reason, "Revision due");
    assert.equal(p.schedule[2].row.skill, "Git");
    assert.equal(p.schedule.filter(s => s.reason === "Revision due").length, 1);
});
