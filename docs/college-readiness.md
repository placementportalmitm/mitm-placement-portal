# Recruvia | College review and demonstration

**MIT Mysore · 25 December 2026 · Engineering evidence**

Phases 1 to 5 are feature-complete for the agreed portal scope. Phase 6 is in progress. This guide separates repeatable tests from the college's acceptance decisions. All walkthroughs used synthetic accounts in a separate Supabase staging project. The live portal contains private records and must stay out of classroom demonstrations.

See [Phase 6.3 account controls and evaluation](institutional-controls.md) for the TPO access workflow, additional staging checks and current measurements. Run the account SQL tests after seeding drives and before the browser walkthrough changes access history.

## How the parts fit together

```mermaid
flowchart LR
    S[Student] --> UI[Next.js on Vercel]
    H[Approved recruiter] --> UI
    T[Approved TPO] --> UI
    UI --> AUTH[Supabase Auth]
    UI --> DB[(Postgres policies, triggers and RPCs)]
    UI --> FILES[Private PDF storage]
    FILES --> OCR[Browser PDF reader and OCR]
    OCR --> T
    UI --> API[Authorized server routes]
    API --> GEM[Gemini generation and embeddings]
    API --> DB
    DB --> RT[Realtime and notification inbox]
    RT --> UI
    TIMER[Scheduled jobs] --> DB
```

Supabase enforces staff approval, profile and academic requirements, policy acceptance, drive deadlines, placement holds and interview clashes. Optional AI tools assist users with preparation. Staff review original documents and make hiring decisions. [Placement support](placement-support.md) is a rules-based follow-up queue. Three production profiles and four historical applications cannot validate a placement probability model.

## Four-minute demonstration

| Time | Role and action | What to verify |
| --- | --- | --- |
| 0:00 | Student **ready** opens Placement support. Select North Labs Demo, Analyst, Git and share the request. | The student chooses exactly what to disclose. Private preparation scores stay private. |
| 0:45 | Officer opens **Placement support**, selects Batch 27 and exports Excel. | Five students in the cohort, three complete and verified. Several reasons can describe one student. Review the Git request, send one reminder and inspect History. Withdraw the request in the student window and refresh the queue. |
| 1:30 | Officer opens **Student Directory**, finds Demo review and selects **Review marks cards**. | Class 10 shows 90% declared and 87% extracted. The Class 12 and degree marks agree. The officer reviews the original before making a decision. Close without approving. |
| 2:10 | North recruiter opens **View Applicants**. Compare the interviewing student with the student who has an offer. | HR has access to assigned applicants. The same student cannot have two overlapping interview slots, even at different companies. |
| 2:50 | Student **offer** opens the offer letter and checks the deadline. | The offer holds further applications. Decline releases the hold. Acceptance permanently prevents further applications. |
| 3:30 | Officer opens **Placement reports**. Compare PDF and Excel, then run the cycle test. | The initial exports list five students. The separate end-to-end test finishes with one accepted and one declined offer. Regenerate reports after the test for the updated totals. |

## Reproduce the rehearsal

Use an operator-controlled staging project only. The scripts target the existing isolated staging project and check the project reference. They require the installed Recruvia schema, a configured project reference in the private push configuration, and empty student, recruiter and drive tables. Inspect the original account and storage inventory first. Run from the repository root with Node 24 or newer, installed dependencies, desktop Chrome and Playwright available locally. Set `RECRUVIA_PLAYWRIGHT_PATH` to the installed Playwright package folder if it is outside the project. The optional OCR evaluation uses the Sharp dependency installed with Next.js on the tested platform.

1. Run `node scripts/staging-demo.mjs init` once. Put only the **staging publishable key** into `supabase/local-exports/phase6/publishable.txt`. This ignored directory contains private credentials and generated files. Keep the entire directory out of Git and submissions. Keep the manifest until cleanup. If the same demo manifest exists, use `prepare` after successful cleanup to regenerate setup and cleanup SQL.
2. Review and execute the generated `1-accounts.sql` in the **staging** SQL editor. It creates eight synthetic users with reserved example.invalid addresses. Never run demo SQL in production. Run `node scripts/staging-demo.mjs upload` to create 16 private PDFs as the student owners. Execute the generated `2-drives.sql` in staging. Check for five students, two recruiters, two drives, three applications and one pending offer.
3. Run `node scripts/prepare-ocr.mjs`, `node scripts/staging-demo.mjs build` and then `node scripts/staging-demo.mjs preview`. Use a free port 3217. Public Supabase values are embedded at build time. Rebuild for staging each time you switch environments. Use `node scripts/staging-demo.mjs start` for local development instead.
4. In another terminal, run `node scripts/public-check.mjs staging` and `node scripts/staging-check.mjs`. The second command signs in as synthetic users, requests and withdraws help, sends one staging inbox reminder, checks marks and saves screenshots and sample exports. For a manual rehearsal, use separate browser profiles with the local manifest. Keep the manifest off screen.
5. Run `node --env-file=.env.local scripts/evaluate-guidance.mjs` with a server-side Gemini key for the optional 12-query evaluation. It sends synthetic text to the provider and uses the demo student for retrieval. Run `node scripts/evaluate-marks.mjs` locally. Avoid high-volume runs against shared provider quotas.
6. Run `node scripts/staging-cycle.mjs` **once per seed**, after the initial checks. It changes demo records using signed-in student and HR sessions. It verifies the rules timestamp, an ineligible submission, interview scheduling, the clash constraint, both offer outcomes and placement locks. Expect five applications, one placed student, one accepted offer and one declined offer.
7. Stop the server. Run `node scripts/staging-demo.mjs unlink` to unlink and remove only the 16 generated PDF paths. Confirm the original storage inventory. Review and execute the generated `3-cleanup.sql` in staging. If a guard stops execution, inspect unexpected dependencies and retain the manifest. Never widen a delete to the whole project. Compare user and file counts and original object IDs and paths, and check support and notification rows. Retire demo credentials after cleanup.

## Test record

- `npm run check` passed 159 Node tests, ESLint, TypeScript and the optimized build. The [30 SQL regression scripts](../supabase/tests/) ran on staging with rollback before seeding. Run these separately on isolated staging, checking the rollback boundary for each file. They are outside the npm command.
- Repeated setup, role checks, full recruitment cycle and teardown twice. Staging returned to four pre-existing accounts and two original private objects. Zero demo profiles, jobs, applications, offers, notifications and support records remained. This tested demo cleanup. Disaster recovery from a backup is a separate exercise.
- Chrome checks covered desktop at 1360 x 950, mobile at 390 x 844 and registration at 360 x 800. They included sign-in keyboard order, student redirect from the TPO page, registration roles, signed-out redirects, recovery page and invalid reset link, marks discrepancy, one-time reminder, history and withdrawal, offer hold and export contents. No password recovery email was sent.

### Hybrid retrieval

[Evaluation script](../scripts/evaluate-guidance.mjs) uses the same 768-dimensional Gemini query embeddings and signed-in search RPC as the portal. The index held 31 technical and seven HR examples. Twelve synthetic queries had one expected example each, eight technical and four HR. The keyword condition omits the vector. The semantic condition uses an empty lexical query. Equal-weight reciprocal rank fusion adds 1 / (60 + rank) for each available list. A miss contributes zero to mean reciprocal rank at three.

| Method | First result | In first three | MRR at 3 |
| --- | ---: | ---: | ---: |
| Full-text | 8/12 | 9/12 | 0.708 |
| Gemini semantic | 12/12 | 12/12 | 1.000 |
| Equal-weight fusion | 11/12 | 12/12 | 0.958 |

Fusion recovered the expected version-control, data leakage and deadline examples missed by full-text search. For the data leakage question, fusion ranked the expected example second. Semantic search ranked it first. Keep the agreed equal weights pending broader evaluation. This small, developer-labelled exercise measures example retrieval only. It establishes neither answer quality nor applicant ranking accuracy.

### Marks extraction

[Local OCR evaluation](../scripts/evaluate-marks.mjs) returned all six expected values, with three true discrepancies and three matching records. Four ambiguous or unsupported examples were referred to manual review. There were no false discrepancy flags in these ten clean rasterized examples. The separate browser test used embedded PDF text. Measure noisy phone scans, varied board layouts and multilingual cards against human labels before claiming real-world accuracy.

### Performance

`npm run measure` sums the gzip sizes of distinct initial JavaScript script tags in each optimized route HTML file. The baseline used commit `6355fab`. Both measurements used local production builds. Optional HR panels, TPO sections, interview practice and study tools load on demand.

| Route | Before, bytes | After, bytes | Reduction |
| --- | ---: | ---: | ---: |
| /hr | 302,201 | 258,074 | 14.60% |
| /tpo | 297,096 | 256,568 | 13.64% |
| /student | 304,065 | 291,964 | 3.98% |
| /login | 251,062 | 250,936 | 0.05% |

These figures exclude later chunks, API calls, assets and browser caching. Measure actual latency, failure rates and rendering time separately. No concurrency claim follows from this comparison.

## Release, recovery and acceptance

Use the reviewed GitHub main branch and the matching Vercel project. Check Supabase migrations and job schedules before deploying a dependent client. Keep staging and production keys separate and verify the production alias resolves to the chosen commit. Run `node scripts/public-check.mjs live` for read-only checks in a fresh browser. For a frontend regression, restore the previous compatible Vercel deployment, recheck the alias and repeat the checks. This cannot roll back database changes. For a data issue, preserve evidence, suspend affected writes, restore the approved backup to an isolated instance, compare records and access policies, then plan a reviewed corrective migration.

| Pending evidence | Owner and acceptance condition |
| --- | --- |
| User acceptance | Student, recruiter and TPO representatives record build, device, outcome and issues. Repeat on real mobile devices and assistive technology. |
| Institutional approval | Placement office confirms the rulebook, staff roster, recovery addresses, offboarding, retention, consent and sample-data handling. |
| Operations | IT rehearses a database and private-file restore and tests opt-in Web Push with the tab closed. Agree on load targets and a separate authorized environment for concurrent sessions. |
| AI quality | Faculty review unseen queries, citations, résumé advice and varied marks cards. Record abstentions and failures, and keep the evaluation independent of development. |
| Submission | Add the approved college cover, team and guide details, required signatures, final presentation and recorded demonstration. Use synthetic data only. |
