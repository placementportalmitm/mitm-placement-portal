# Phase 6.3 · Account access and institutional review

## Placement office guide

Open **Accounts** in the TPO dashboard. Search by name, email, company or USN. Review the displayed role, profile state, email confirmation warnings and current rulebook version. A login with no portal role is excluded from the directory and counted separately. A student with no profile may simply be completing registration.

1. Confirm the account with the college roster. Resolve duplicate identities with a Supabase administrator. Never infer a role from signup metadata or assign an unlinked login based on a similar email.
2. Choose **Manage**, check the account and read the access history. Record a short reason without credentials, documents or disciplinary details. Confirm the identity check and choose **Disable access**.
3. Disabling a recruiter also revokes recruiter approval. Check affected campus drives and reassign them as appropriate. Existing applications, offers, deadlines, suspensions and documents remain in place. Students on a time-limited placement restriction should use the existing disciplinary workflow.
4. To reverse a portal decision, check the email and roster, use **Restore access** and record the reason. Review HR approval separately. The portal cannot lift an Auth ban, resolve an email mismatch or restore a hold imposed outside this workflow.
5. TPO accounts are read-only here. Follow the [staff approval guide](../supabase/tpo-provisioning.md) with an authorized administrator. Confirm a working replacement and recovery address before offboarding the last officer.

## Enforcement and limits

The [migration](../supabase/migrations/20261226131444_institutional_account_controls.sql) validates student and recruiter identities against the portal role using composite foreign keys. Reconcile pre-existing conflicts before installing it. The migration itself contains no account cleanup. Retain the application records and private files that are unrelated to a conflict. Check references, rehearse the targeted change with rollback, and verify the resulting inventory before committing any cleanup.

Only approved active TPOs can read the directory and issue portal decisions. The database checks the last event ID and locks the target row. Each decision records actor ID, subject ID, action, reason and server time in a private log. The dashboard resolves the current actor email at display time. Roster confirmation is an operator acknowledgement. Email confirmation alone cannot establish employment or ownership.

Disabled users lose protected database access on subsequent operations. The page also checks on focus, tab return and every 45 seconds while visible. A previously downloaded file cannot be recalled. For a compromised or departing account, college IT must separately revoke Auth sessions, secure the mailbox and review recovery methods before restoring access. Portal controls do not delete logins or invalidate every Auth token.

## Repeatable tests

Use the synthetic staging procedure in [college readiness](college-readiness.md). Apply the database migration before the new client. Run the [account SQL checks](../supabase/tests/institutional_account_controls.sql) immediately after creating the drives and **before** any account decisions. The transaction rolls back. The browser walkthrough includes a private file and matching API check using a session issued before deactivation. Run the optional checks below while the original class and drives are still present, before the recruitment cycle.

| Check | Scope |
| --- | --- |
| `node scripts/staging-ai.mjs` | Uses the staging preview and Gemini quota. Requests a job description, practice questions, policy sources, study notes, résumé review and a career plan for synthetic data. Saves a demo career plan. |
| `node scripts/staging-performance.mjs` | Five sequential authenticated Chrome reloads per role on the optimized local preview. Measures elapsed time to a primary visible control, including browser automation and staging network time. |
| `node --env-file=.env.local scripts/evaluate-guidance.mjs` | Twelve synthetic queries with separate lexical, semantic and equal-weight reciprocal rank fusion results. |
| `node scripts/evaluate-marks.mjs` | Ten synthetic academic-document outcomes, including manual review. |

### Evidence from the Phase 6.3 run

The database rejected mixed roles, direct non-TPO management, missing reasons, self-deactivation and stale updates. A previously signed-in student lost access to the profile, PDF and matching endpoint. Restoring the account preserved the same profile and file. A restored recruiter required new approval. The synthetic campus cycle exercised eligibility, overlapping interviews, both offer decisions and placement locks.

All six AI smoke requests returned the expected response structure. Responses took 1.72–3.93 seconds each in this run. This checks availability and structure only. Across 12 retrieval queries, keyword search ranked the target first 8 times and in the top three 9 times. Semantic search scored 12 and 12. Equal-weight fusion scored 11 and 12. All ten local OCR cases produced their expected outcomes. These are development examples, not a held-out assessment.

| Dashboard | Minimum | Median | Maximum |
| --- | ---: | ---: | ---: |
| Student | 883 ms | 910 ms | 971 ms |
| HR | 876 ms | 889 ms | 904 ms |
| TPO | 299 ms | 375 ms | 391 ms |

Opening the account directory for the first time took 1,253 ms in one sample. The production build's initial compressed scripts changed by +83 bytes for login, +564 for student, +501 for HR and +749 for TPO against commit `24550d6`. The directory loads separately.

## College decisions still open

- Placement office and IT must verify staff ownership and recovery addresses, replace temporary credentials, and rehearse recovery and offboarding.
- The placement office must confirm the published rulebook and document handling policy. Decide retention periods for private files, historical records, access reasons and audit events before purging data.
- IT should review [leaked password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) and profile the [overlapping access policies](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies) with representative data.
- Faculty should review held-out examples and invite students to evaluate usefulness. Agree on a separate load environment and expected peak concurrency before making capacity claims.
