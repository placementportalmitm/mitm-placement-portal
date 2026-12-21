# Recruvia career guidance and hybrid retrieval

Students open **Explore careers** on their dashboard after saving technical skills. One to three interests and a weekly time budget shape three career paths. Each has two suggested entry-level roles and three milestones. A replacement resets progress only when a valid new plan is saved. Profile changes flag old suggestions. Students can delete their guidance.

## What Gemini receives

The server authorizes the original request before searching. The private search catalog contains 21 technical and five behavioral examples written for practice. Search never indexes user content. Neither the ranking nor the generated suggestions affect eligibility, recruiter rankings or placement decisions.

| Feature | Search input | Source of truth |
| --- | --- | --- |
| Technical mock interview and review | Applied role title, required skills and a short description | The authenticated student's application and official role |
| HR mock interview and review | Role context plus behavioral topics, restricted to HR scenarios | The same application and interview track |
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

For a new corpus, adapt `scripts/embed-guidance.mjs` to the reviewed source rows and expected count. Run `node --env-file=.env.local scripts/embed-guidance.mjs` and save the output as a new migration after the content changes. Never mix embedding models within the same index.

Run `node --test tests/*.test.mjs` and the transaction-based `supabase/tests/hybrid_guidance.sql` and `supabase/tests/student_career_guidance.sql` against staging. Check a term such as C++, a paraphrase about turning sales figures into visuals, an unrelated subject and a simulated generation failure. Confirm saved progress survives reload and a different account cannot open it.
