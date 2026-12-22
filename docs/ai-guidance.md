# Recruvia career guidance and hybrid retrieval

Students open **Explore careers** on their dashboard after saving technical skills. One to three interests and a weekly time budget shape three career paths. Each has two suggested entry-level roles and three milestones. A replacement resets progress only when a valid new plan is saved. Profile changes flag old suggestions. Students can delete their guidance.

## Skill quizzes and mastery

Open **Skill gap analysis → Skill quizzes and mastery** on a drive. Pick a required skill missing from the profile. Gemini generates five single-answer questions with four choices each. It receives the skill, role title, a limited job description, retrieved technical guidance and, on retakes, the last question texts and missed topics. The prompt excludes account details, grades and submitted answers.

The student can reopen an unfinished quiz. Choices stay in the browser until submission and reset on closing the dialog or changing skills. Supabase grades the five answers once, awarding 20 points per correct answer. Feedback includes missed concepts, exercises and explanations. A retake uses new examples and prioritizes those concepts.

Practice starts at Foundation. The next quiz uses Applied after a score of at least 60% and Challenge after two consecutive scores of at least 80%. These two recent high scores also mark mastery in practice. The displayed average uses up to three recent scores. History shows up to ten graded attempts per drive and skill.

The portal limits access to the student. Scores have no effect on applications, academic verification or HR rankings. Treat them as self-study results. Gemini can make mistakes and the RPC allows students to supply practice questions for their own account. Only use separately validated assessments for formal evaluation.

Run `supabase/tests/adaptive_skill_assessments.sql` in staging to verify grading, privacy, difficulty changes and stale attempts. Use a synthetic student to check quiz generation and the revision link in the browser.

## What Gemini receives

**Skill gap analysis** offers videos, reading and on-demand notes for any published skill, including matched skills. Direct lessons come from a curated list. Search links are labelled separately. Skills without a direct lesson still get search options. External platforms receive the skill query when a student follows a search link.

The server uses the selected skill's index to look up its name from the authorized drive. Quizzes, notes and plans share the four-generation-per-minute limit. Generation rechecks the drive and profile revision before returning notes. The notes stay in the open dialog. A student can download a plain-text copy with practice questions, answers and links. Generating notes never writes to the plan or its checklist.

The server authorizes the original request before searching. The private search catalog contains 31 technical and seven behavioral examples written for practice. Search never indexes user content. Neither the ranking nor the generated suggestions affect eligibility, recruiter rankings or placement decisions.

| Feature | Search input | Source of truth |
| --- | --- | --- |
| Technical mock interview and review | Applied role title, required skills and a short description | The authenticated student's application and official role |
| HR mock interview and review | Role context plus behavioral topics, restricted to HR scenarios | The same application and interview track |
| Study notes | One official skill | The visible drive and matched skills |
| Skill plan | Missing skills, job title and required skills | The visible drive and the student's profile |
| Résumé analysis | Job title, required skills and a short description | The job and locally extracted document checks |
| Career guidance | Selected interests and saved skill labels | The student's private preferences and profile |
| HR job draft | Role title and draft requirements | The approved recruiter's brief |

No interview answers, PDF text or private remarks are used as search queries. The review model still receives the student's answers for feedback. The retrieved examples occupy a separate part of the prompt and must remain hypothetical. Only the original data can establish job requirements or experience.

## Ranking and fallback

1. PostgreSQL full-text search ranks English lexemes from topics and keyword labels with `ts_rank`. Punctuation in C++, C# and .NET gets explicit handling.
2. Gemini embeds the short query with `gemini-embedding-001` and 768 dimensions. Supabase pgvector ranks examples in the same track by exact cosine distance. Only similarities of 0.63 or higher qualify. This cutoff was tuned on a small synthetic sample and should be revisited as the corpus grows.
3. Each list contributes up to six hits. Equal-weight reciprocal rank fusion sums `1 / (60 + rank)` for each list containing the example, starting at rank one. Missing hits contribute zero. Ties resolve by example ID. At most three examples reach Gemini.

If embedding fails, full-text search continues. An unavailable index or empty result uses the original prompt. A generation outage still requires a retry. Guidance saves use a revision and skills checksum to guard against stale responses.

## Maintenance and staging

Apply the migrations in timestamp order on PostgreSQL 17 with pgvector in the extensions schema. The sample vectors are already included. Keep `GEMINI_API_KEY` server-side. The applicant matching vectors are separate and remain 3,072-dimensional.

To reproduce the additional 12 vectors use `node --env-file=.env.local scripts/embed-guidance.mjs --study`. For a new corpus, adapt `scripts/embed-guidance.mjs` to the reviewed source rows and expected count. Run `node --env-file=.env.local scripts/embed-guidance.mjs` and save the output as a new migration after the content changes. Never mix embedding models within the same index.

Run `node --test tests/*.test.mjs` and the transaction-based `supabase/tests/hybrid_guidance.sql` and `supabase/tests/student_career_guidance.sql` against staging. Check a term such as C++, a paraphrase about turning sales figures into visuals, an unrelated subject and a simulated generation failure. Confirm saved progress survives reload and a different account cannot open it.
