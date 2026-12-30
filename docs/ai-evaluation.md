# Phase 6.4 · Recruvia AI evaluation

## What changed

HR can now distinguish keyword matches, semantic neighbours and results supported by both. Search normalizes common forms like K8s and Kubernetes. For longer queries with specific terms, an isolated generic term such as "training" no longer pulls in an unrelated applicant. A student who trained a prediction model and one who trained new employees can have very different evidence. Equal-weight reciprocal rank fusion and the existing similarity threshold remain unchanged. HR still reviews individual applicants and makes decisions.

The student résumé check calculates a private estimate using the posted required skills, a fixed cross-programme list of terms found in the job description and four document checks. When both groups exist they receive 60 and 20 points respectively. When only one exists it receives 80. Each document check is worth 5. With no identifiable skill group the check displays no numerical score. The vocabulary is deliberately limited and the estimated score measures text coverage. It cannot establish proficiency or how an employer will screen a résumé.

Gemini can suggest wording and extra unscored phrases. Its suggestions do not set points. During the staging outage simulation the same synthetic PDF scored 58/100 both with and without the Gemini key. Two of three required skills appeared and one of four section checks passed. The missing skill was Git. The offline response included a retry option. HR could still search by keyword.

## Staging results

The frozen comparison used 16 fictional profiles, 51 positive queries with one intended target each and 8 unrelated queries. Three examples used confirmed résumé evidence. Reference labels were authored for the test. No HR reviewer has signed off. The baseline was commit `aa2909c`. The comparison reused identical Gemini embeddings across runs.

| Search | First before | First after | Top three after | MRR@3 after | Empty on unrelated |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keyword | 41/51 | 47/51 | 47/51 | 0.922 | 8/8 |
| Semantic | 51/51 | 51/51 | 51/51 | 1.000 | 8/8 |
| Equal-weight hybrid | 49/51 | 51/51 | 51/51 | 1.000 | 8/8 |

First place requires a unique top result. Tied ranks use the last possible position. MRR@3 averages reciprocal positions for positive queries, assigning zero after rank three or for a missing result. The eight negative cases are evaluated separately. The benchmark checks first-result retrieval, not whether all returned candidates are relevant. The hybrid system returned 64 results across 59 searches after calibration, including secondary hits.

The first 39 cases informed calibration. A further 20 used new wording with the same profiles. On those 16 positives and four negatives, keyword first place improved from 14 to 16. Hybrid and semantic both kept 16 first-place matches. All four negatives stayed empty. These small, distinct profiles make the task easier than a real drive with many similar applicants. The measured gains primarily help keyword fallback. This does not establish superiority over semantic retrieval, actual hiring accuracy, fairness or predictive validity.

The separate 12-question study guidance test placed the intended topic first on 8 keyword, 12 semantic and 11 hybrid searches. Hybrid found all 12 within three results. The six existing provider checks for job drafts, mock interviews, policy retrieval, study notes, résumé review and career guidance passed. These exercise response structure and availability. They do not grade the factual quality of every answer.

## Reproduce the search benchmark

1. Use an isolated staging project with the Recruvia migrations, synthetic IDs available and the configured staging project reference. Keep real student data and credentials out of the fixture. From the project root, run `node --env-file=.env.local scripts/ai-evaluation/prepare.mjs`. This sends the synthetic texts in `cases.mjs` to Gemini and uses provider quota. Reuse the resulting fixture with `node scripts/ai-evaluation/prepare.mjs --reuse` between versions.
2. Run the full generated `supabase/local-exports/phase6/evaluation.sql` in the staging SQL editor as one transaction. It checks the project reference, exercises real authenticated application and search functions, then rolls back. Save the 59 rows as JSON in the ignored local-exports folder.
3. Run `node scripts/ai-evaluation/report.mjs supabase/local-exports/phase6/results.json`. The report validates all query IDs, rank order and embedding coverage before computing the metrics. Each arm uses its database rank on the same applicant pool.
4. Run `node scripts/ai-evaluation/review.mjs` to generate `output/phase-6-4/Recruvia-HR-review.html`. Open locally. An independent reviewer can select a profile or no match without seeing ranks or the test's target. Save progress as JSON and use Resume review to continue. Use a separate copy per reviewer.
5. Pass the completed JSON as a second argument to the report command. The script rejects incomplete or mismatched worksheets. Keep separate results for each reviewer, discuss disagreements and add independently labelled difficult cases before retuning. Keep answers away from recruitment decisions.

For real-world evaluation, prioritize overlapping skills, transferable experience, incomplete profiles, ambiguous wording and multilingual descriptions. Evaluate whether reviewers agree on multiple acceptable candidates. Keep the new evaluation set separate from tuning. Never present these synthetic results as real applicant accuracy.

## Phase 6.4.4 · Mock interview coaching

Open **Student → AI agents → Mock interview** or use **My Applications**. Choose a drive already applied to, then Technical or HR. Each round has three questions. Open a question's review, study a related published skill when available, and use **Revise answer** once per question. Submit the full revised answer, including any evidence the follow-up asks for.

| Round | Criteria in order, with maximum points |
| --- | --- |
| Technical | Accuracy 3, reasoning 3, trade-offs 2, clarity 2 |
| HR | Own actions 3, outcome 3, situation 2, reflection 2 |

Gemini supplies four marks, reasons and follow-up questions. The server checks the limits, adds the marks and chooses the follow-up with the lowest fraction of available points. Ties favour the earlier criterion. Full marks lead to a stretch question. The revision is assessed against the original question and the same criteria without sending the first answer or marks. Each score is a practice estimate. No placement decision uses it.

The next round targets the lowest proportional criterion across up to three recent rounds for this application and track. The default level is Standard. A latest score below 50% selects Guided. Two consecutive scores at or above 80% select Challenge. Progress compares only first answers at the same level. Earlier reviews remain readable and separate. These cutoffs are coaching choices to validate with faculty.

The app sends answer text to Gemini for review. It removes common contact patterns, which cannot guarantee anonymity. Keep sensitive details out of answers. The student's journal stores questions and feedback, including one optional revision review, without fields for raw answers. Feedback can describe what the student said. Students can delete a round. The journal keeps up to 30 rounds per application and track. Usage logs contain action, model, elapsed time, outcome, generation request count and final response token count when supplied. They exclude student identifiers, content and scores. Counts do not include separate embedding calls or tokens from failed upstream attempts.

### Synthetic calibration and staging checks

Run `node --env-file=.env.local scripts/evaluate-interviews.mjs` only when live Gemini calls are intended. The script submits three fictional answers to a fixed question per scenario and repeats SQL. It uses the generation prompt without student profiles or retrieved examples.

| Scenario | Weak | Partial | Strong |
| --- | ---: | ---: | ---: |
| SQL customer counts | 0 | 3 | 10 |
| Civil site quality control | 0 | 4 | 10 |
| MBA promotion analysis | 0 | 3 | 10 |
| HR team disagreement | 0 | 3 | 10 |
| SQL repeat | 0 | 3 | 10 |

All four sets were ordered correctly. One SQL repeat had zero point drift. These are illustrative cases with known ordering. They do not establish human agreement or reliability across all programmes. Ask faculty to grade unseen, shuffled examples independently, including brief correct answers and plausible but wrong answers. Record disagreement by criterion, unsupported claims and misleading advice before fixing acceptance thresholds for the final validation set.

Run `supabase/tests/student_mock_interviews.sql` in staging after the migration. It uses a rollback transaction. For the browser run, use the isolated staging demo workflow with `--interview` on every staging-demo command. Use the generated SQL files only against staging and keep the local manifest private. With its local preview on port 3217, run `node scripts/staging-interview.mjs` and repeat with `--hr`. Use the same isolated manifest for the normal unlink and cleanup steps.

The staging browser checks exercised desktop and 360px mobile views, keyboard interaction, lesson return, an interrupted review, failed initial and revision saves, and reopening reviews without answer text. Retrying either save reused feedback. A targeted SQL revision improved from 0 to 10 and an unrelated revision stayed at 0 in a separate round. Another revision for an already completed question was declined. Database checks included legacy history, invalid payloads, retention, inactive accounts, other students, HR and TPO access.

## Phase 6.4.5 · Daily preparation

Open **Student → AI agents → Skill gaps** and choose a drive. Students can also open today's plan from a saved mock interview. The daily plan uses a rolling seven-day window, shortened to include the earlier of an upcoming interview or the student's target date. Students can set a preferred skill and choose 30, 60 or 90 minutes a day. The extended Gemini plan and its checklist remain separate.

The schedule uses the student's own data for this drive. It considers unfinished quizzes, due reviews, recent interview criteria, unresolved quiz topics and published requirements. A missing profile entry is a reason to check a skill, never an assessment of ability. Interview focus uses marks from the last three coached rounds per track, preferring revised marks. It does not require answer text. The app calculates the schedule locally so students can see their tasks even when generation is unavailable.

Each study day in India has two self-reported activities and a quiz recorded on submission. A student's preparation scores do not affect eligibility, applications or recruiter ranking. Quiz difficulty responds to recent attempts. Longer-term recall uses only the last score of each distinct day.

| Latest score or evidence | Next review |
| --- | --- |
| Below 60% | Next day |
| 60% to 79% | In three days |
| At least 80% | In one week |
| Last two tested days both at least 80% and at least seven days apart | In four weeks |

These intervals are initial coaching rules. A scheduled review appears in the portal. It does not send a push notification. The seven-day and four-week intervals are covered by date-based tests. Observed long-term learning gains still require a student pilot.

The quiz prompt includes up to 20 recent question stems and the next two unresolved topics. Gemini must supply new problems on those topics. Before saving, the database checks the student's earlier question wording for this drive and skill, ignoring case, whitespace and common punctuation. This blocks repeated wording but cannot guarantee that two differently phrased problems test different ideas. The grading key stays out of the active quiz response. Topic matching is by label, so synonyms can appear separately.

### Reproduce in staging

- Run `node --test tests/daily-preparation.test.mjs tests/skill-assessment.test.mjs` for date boundaries, focus selection, task rotation, recall and quiz parsing.
- Run `supabase/tests/adaptive_skill_assessments.sql` in staging. The rollback test covers student isolation, invalid writes, repeated questions, rechecking weak topics, concurrent attempt protection and grading.
- Use the staging demo workflow with `--preparation` on every command and its separate ignored manifest. Run `node scripts/staging-preparation.mjs` with the local preview on port 3217. The browser uses a synthetic interview review and live Gemini calls. It checks the study goal, saved progress, lesson selection, quiz results, fresh questions and mobile layout. Unlink only this cohort's files, then use its guarded cleanup SQL.

In the staging exercise, six SQL quizzes across two IST dates yielded 30 distinct question stems. A follow-up set included both selected missed topics. The browser also verified a 60-minute goal, saved task checkboxes, generated notes and returning from a saved interview to its daily plan on a small screen. These checks cover navigation, scheduling and question selection. They do not establish that every generated answer key is accurate.
