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

The app sends answer text to Gemini for review. It removes common contact patterns, which cannot guarantee anonymity. Keep sensitive details out of answers. The student's journal stores questions and feedback, including one optional revision review, without fields for raw answers. Feedback can describe what the student said. Students can delete a round. The journal keeps up to 30 rounds per application and track. The shared usage report below covers both generation and embedding attempts without recording answers or scores.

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

## Phase 6.4.6 · Gemini reliability and cost

All ten portal API routes use the same controls for generation, matching, retrieval and rule indexing. Offline benchmarks use their own synthetic requests. Local OCR, PDF parsing, keyword search, eligibility decisions and deterministic ATS scoring need no Gemini call.

### What consumes the allowance

After authentication and feature-specific access checks, each new provider attempt requires a Supabase slot. An account can start 12 attempts in a rolling minute and 120 in a rolling 24 hours, with four active at once. A single action can use an embedding and generation. Each retry counts. Existing feature limits still apply. Cache hits and requests sharing a pending result consume no new provider allowance. These are initial operating limits, not a college-wide budget.

A database lock serializes admissions for one account across servers. A matching request in progress on another instance receives a retryable conflict. A crashed worker stops holding a slot after 60 seconds. Completing an attempt clears its fingerprint. The private table holds only the account reference, random attempt ID, start time and temporary keyed digest. New admissions prune old rows in bounded batches. If admission is unavailable, Gemini calls stop and local alternatives remain available.

### Reuse and failure handling

- Identical concurrent requests on one worker share a provider operation. Each listener can leave independently. The last cancellation stops pending work.
- Only validated study notes and individual embedding vectors qualify for reuse. The key includes the signed-in account, feature, model, method, revision, language and complete input including any programme guidance. The cache holds at most 128 small results per worker for reuse within ten minutes. It is cleared on restart. Cold workers can miss previously completed results.
- Chat answers, student responses, quiz questions, feedback, reports and HR drafts stay out of the shared result cache. The portal still saves the records that students explicitly use for progress. Routes recheck access and version constraints before saving changes.
- One delayed retry is available for HTTP 502, 503 or 504 without a provider wait instruction. Quiz repair shares the retry budget. Timeouts, dropped connections and quota errors do not trigger automatic replay. A provider quota response pauses that key and model on the worker for the supplied delay or 60 seconds by default. Retry delays are bounded at one day.
- Search and Ask Recruvia retain keyword retrieval and published sources. ATS scoring and project evidence remain available independently of Gemini feedback. Students can use saved plans, study resources and self-practice without fabricated scores. HR can edit a job manually. Failed matching stays unavailable.

### Reading usage

Export plain server logs or JSON lines containing a `message` field. Use `node scripts/ai-usage.mjs path/to/logs.jsonl` or pipe the same format through standard input. Keep raw logs outside Git. The report groups `recruvia_ai` events by feature, model and operation. It counts provider attempts, retries, errors, reuses, waits and blocked requests. Median and 95th percentile durations measure upstream attempts, excluding login, admission and page rendering. Provider success describes a valid transport response. A feature can still reject the content after applying its rubric or checking record versions.

These events contain no account identifiers, free text, prompts, outputs, keys or file names. Recovery labels describe the available path. They do not prove the student used it. Log retention and sampling affect totals.

The report separates [provider usage](https://ai.google.dev/api/generate-content) from estimated inputs. Reference [Gemini standard paid prices](https://ai.google.dev/gemini-api/docs/pricing) per million text tokens are USD 0.25 input, 0.025 cached input and 1.50 output including thinking for Gemini 3.1 Flash-Lite, and 0.15 input for Gemini Embedding 001. When embedding counts are absent, the estimate uses one token per four text characters, rounded up. Missing generation counts stay unknown. Unpriced attempts are shown separately. Costs exclude unknowns, free tiers, discounts and tax. Check billing before budgeting and update `usageEstimate` and its tests when rates change.

### Staging evidence and reproduction

1. Apply the admission migration before deploying the application. Run `supabase/tests/ai_admission.sql` only in staging. It rolls back synthetic users and tests authentication, account isolation, duplicate suppression, concurrency and both rolling windows.
2. In an empty staging cohort, run `node scripts/staging-demo.mjs init --reliability` once. Run its ignored `reliability/1-accounts.sql` on staging only. No drives or documents are needed. Use the existing staging publishable key and local Gemini configuration.
3. Run `node scripts/staging-demo.mjs build --reliability` and `node scripts/staging-demo.mjs preview --reliability`. Capture the preview output to an ignored local log. Run `node scripts/staging-ai-reliability.mjs` in another terminal. This uses real provider quota for synthetic data. Allow a full minute between runs and restart the preview for a cold cache.
4. Stop the preview. Summarize its logs, then run the matching guarded `reliability/3-cleanup.sql` in staging. Confirm the original account and storage counts and no open test leases.

One cold run returned 15 valid matching responses for five students in 2.153 seconds. Five provider attempts served the burst. Ten requests shared pending work and five subsequent repeats came from cache. The five provider attempts had a median of 795 ms and a 95th percentile of 973 ms. A sixth cached read worked after one account hit its limit. That account saw two published sources in Ask Recruvia while a second received a verified selection from one source. Gemini reported 333 input and six output tokens for the latter generation. The allowance tests used direct database reservations without spending provider quota. Cleanup restored the staging baseline. This small concurrency check does not establish peak campus capacity.

Run `node --test tests/ai-gateway.test.mjs` for deterministic fault injection, including quota pauses, timeout cancellation, malformed responses, bad vectors, large rulebooks and admission failure. The tests use synthetic responses and no provider quota.

## Phase 6.4.7 · AI Operations

Approved placement officers can open **Reporting → AI Operations** at `/tpo#ai-operations`. Select a month, then select a day in the chart for its feature breakdown. The overview refreshes every minute while visible. Use Refresh to get current figures. The Controls view keeps edits local until confirmation. A version check rejects stale changes by another officer.

- Every feature checks the current pause setting, including when a response can come from cache. Existing requests may finish. Quizzes, notes, guidance and the three interview actions can be paused separately. Pausing matching leaves application eligibility unchanged. Existing records and non-Gemini alternatives remain available.
- Shared limits start at 12 attempts per minute, 120 in a rolling day and four simultaneous calls per account. Other feature restrictions can still be stricter.
- Spending alerts start at USD 1 per IST day and USD 25 per calendar month, with warnings at 80% and 100%. Alerts appear in the dashboard only. There is no automatic shutoff. The editable planning rate starts at INR 90 per USD and applies to historical displays too. Compare against actual billing before changing thresholds.
- The quota panel reports observed Gemini 429 responses and cooldowns. It does not read the remaining provider allowance. Feedback measures perceived usefulness separately from transport success. The cache rate is hits divided by attempts plus hits plus successful shared responses. Savings use the original response's estimated cost. Unknown prices contribute no savings.
- Students can rate today's generated results from the student overview. They can change or withdraw each rating. Only active students with a recorded generation for that feature and day can vote. Totals remain after old eligibility records are pruned by incoming events. There is no free-text field or student identifier in the dashboard.

### Deployment and verification

Apply both AI Operations migrations in order. For each environment generate a distinct random 32-byte value formatted as 64 lowercase hex characters. Set it as the server-only `AI_OPERATIONS_KEY` on the matching deployment. Provision the SHA-256 digest of that exact string as the single `token_hash` bytea value in `recruvia_private.ai_writer`. Never commit a key or expose it to the browser. Rotate by replacing the digest and the environment value together, then redeploy.

Only aggregate counters are retained for reporting. The server records events after responding and retries a failed write once with the same receipt ID. Missing reports can occur during interruptions. Reconcile against the server logs if totals differ. Historical server logs are not automatically imported. Daily reporting starts with the first recorded event. No prompt, PDF, generated answer or provider key is part of an event.

Run `supabase/tests/ai_operations.sql` on staging for permissions, receipt deduplication, settings, feedback and isolation checks. The browser test uses an empty staging cohort prepared with `node scripts/staging-demo.mjs init --operations`. Provision only its ignored staging writer digest, run its guarded account setup SQL and use the build and preview commands with `--operations`. Run `node scripts/staging-ai-operations.mjs` with Playwright and Chrome. The test uses synthetic data, consumes Gemini quota, temporarily changes the alert threshold and pauses matching. Run only on a dedicated test project. Stop the preview and run the matching guarded cleanup SQL when finished.
