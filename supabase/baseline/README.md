# Recruvia database baseline and permissions review

Reviewed on 1 December 2026 against portal commit `b90fdde`.

| File | Contents |
| --- | --- |
| `public-schema.sql` | Exported PostgreSQL 17.6 definitions for the public schema, including ownership, constraints, functions, policies and grants. Only dump-session restriction markers and whitespace were normalized. |
| `access.jsonl` | One reviewed catalog record per line, keyed by section and item. Includes policies, roles, role memberships, grants, RLS flags, the Auth user trigger, installed extensions and Storage bucket settings. |

This directory records the deployed configuration for comparison. Keep it outside automatic migrations. Replaying it against an existing project would collide with existing objects, and the captured policies include the access issues below. A fresh staging build needs Supabase Auth and Storage, pgvector (captured as version 0.8.0 in `public`), the Auth trigger, bucket configuration and Storage policies. Dashboard Auth hooks, signup settings, Data API exposure, event trigger bindings and live account assignments are outside the export's coverage.

## What the database enforces

All seven public tables have row-level security enabled. The export contains 21 public-table policies and three Storage object policies. The extra tables beyond the five used directly by the dashboards are `public.users`, which stores the application role, and `post_drive_feedback`, which has RLS enabled with no policies in the capture. A unique constraint prevents a second application for the same student and job. Grades and backlogs have basic bounds.

## Findings and fixes in priority order

1. **TPO authority originates in public signup.** The enabled trigger on `auth.users` calls `handle_new_user`, which copies the requested role from signup metadata to `public.users.role`. The registration form offers TPO, and the administrative policies trust that role. They also omit the account's `is_active` flag. Provision TPO roles through a staff-controlled process, review existing TPO assignments against the placement office roster, and make the app read its authoritative role. Changing the form alone leaves the database trust decision intact.
2. **Academic documents and offer letters use public buckets.** Both `resumes` and `offers` allow public downloads by URL. The upload policies check authentication and bucket name, without owner or recruiter verification. The HR page puts offer letters in `resumes`. That bucket accepts PDFs up to 5 MiB; the offers bucket has no bucket-specific type or size limit. Move to private object paths, authorize the intended reader and issue expiring links. Plan for existing public URLs and previously shared external links when switching the application.
3. **Profile and offer policies grant more authority than the screens imply.** A student's own-row policy and table grants permit changes to placement, tier and blacklist fields. Recruiters' own-row permissions include their verification flag. The job write policy checks ownership without requiring recruiter verification. Students also have full management of their own offer rows, including offer terms. Restrict writable fields, enforce verification at publication, and give students a single pending-offer response operation. Reserve disciplinary decisions and recruiter approvals for staff.
4. **New offers default to accepted.** The HR insert omits `accepted_by_student`, so the database supplies `true`; the student page only displays decision buttons for `NULL`. This can show an accepted offer while the student record still says unplaced. Use a pending default and one transaction for recording a decision and updating the student's placement. Reconcile historical offers with the placement office before interpreting existing true values as consent.
5. **Application ownership is checked, eligibility is incomplete.** The insert policy checks the student's ID. Branch, CGPA cutoff, backlog limit, closing time, active drive, blacklist and offer-tier policy are absent from the database decision. The browser covers only some of these conditions. Restrict the initial application to its expected status and fields, then enforce all approved eligibility rules when the database accepts it.
6. **The scoring function has excessive execution rights.** `calculate_application_match` runs as its owner, accepts an application ID without checking the caller's relationship to it, and has no fixed search path. The captured ACL grants execution to PUBLIC and the API roles. Limit execution to the trusted scoring workflow, qualify its dependencies and constrain its search path. Missing embeddings currently store zero, which the recruiter screen presents as a match score; preserve an explicit unavailable state.

## Additional access effects

- The public job-read policy includes inactive jobs. A student reading a job can lack access to the related recruiter row because recruiter reads are limited to the recruiter or a TPO. Publish only the company fields students need; handle missing related data on the offer screen.
- HR can read applicant student rows for its own jobs, including academic document URLs, and students can read their own application rows including `tpo_notes`. Define which columns each audience needs before relying on row filters alone.
- The app tables and several default privileges grant broad rights to `anon` and `authenticated`. Row policies constrain ordinary reads and writes. Review table-level privileges such as TRUNCATE separately and narrow future-object defaults. The `service_role` database role bypasses RLS.

This review compares exported definitions with source code. It establishes the configured permissions and defaults. Confirm the Data API's exposed schemas, Auth signup restrictions and any access-token hook in the dashboard, then validate the corrected workflows in a separate staging project with synthetic accounts.
