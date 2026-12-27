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
