# GitHub project review · Phase 5.9

Students can practise explaining a public project and choose whether to share a snapshot with the recruiter for one application. GitHub is optional. Reviews never update application scores, recruitment stages, eligibility or profile skills.

## Student walkthrough

1. Open **Student → My Applications → Review a GitHub project** for private practice. To share a project, start with **GitHub project** on the relevant application instead.
2. Enter a public GitHub repository as `owner/project` or `https://github.com/owner/project`. Check that you have permission to review it and select **Preview project**. Recruvia needs no GitHub sign-in or token.
3. Check the revision, sample files and time of review. Follow the evidence links. For team projects, be prepared to describe your own contribution. Gemini suggests a point to clarify and two source-linked interview questions when available.
4. A preview disappears when you close it. For an application, check the named company, confirm sharing separately and select **Share with recruiter**. New commits do not silently update the report.
5. Reopen the application to **Remove sharing**, or preview another revision and choose **Replace shared project**. Removing access blocks future reads through Recruvia. It cannot retract a copy already viewed or change the visibility of a public repository.

## Recruiter walkthrough

In **HR → View Applicants → Shared GitHub project**, the approved, assigned recruiter can inspect the selected snapshot and open example files at the reviewed commit. A student who chooses private practice has no shared report. Use the questions to guide a discussion and confirm who contributed what. Filenames, file counts and README topics cannot prove code quality, test results, skill level or authorship.

## Data flow and limits

- The authenticated server route `POST /api/project-review` accepts a repository root only. It uses anonymous requests to the fixed GitHub API host with redirects disabled. It reads the latest default-branch commit, the corresponding file tree and at most one root README up to 48,000 bytes. It never clones, installs or executes a repository.
- The reviewer rejects incomplete trees, trees above 8,000 entries or 2.5 MB, and repositories without supported evidence. It filters symlinks, typical dependency and build paths, minified files and unsafe path components. It counts up to five leading language groups by file extension and recognises selected setup, API route, migration, test, automation and documentation patterns.
- Only numbered, predefined technical labels, counts and topic descriptions go to Gemini. Source code, raw README text, filenames, repository names and student identities stay out of the prompt. Missing or invalid Gemini output leaves the linked evidence available. Each server process allows five previews per student per minute. GitHub's anonymous quota is shared across requests from the same server address.
- A private preview stays in browser memory. Sharing saves one signed snapshot per application with the repository name, revision, generated time, sample paths, observations, any guide, assigned recruiter, share time and version. The server verifies the student-bound signature before displaying a stored report. Never render the raw RPC payload directly.
- Supabase checks active accounts, ownership, current recruiter approval, recipient and version. Only the student can replace or remove the share. Revoking HR approval pauses access. Reassignment or drive cancellation deletes the share. Other HR accounts, TPOs, other students and anonymous callers cannot read it.
- Use the existing Supabase client environment and server-only `GEMINI_API_KEY`. An independent, stable server-only `PROJECT_REVIEW_SIGNING_KEY` is recommended. Without it, the route uses the Gemini key for signing. Rotating the effective key makes previous reports unverifiable. Students can remove them or share fresh previews. Without either key, only private evidence previews are available.

## Verification and release

1. Apply `supabase/migrations/20261224141924_github_project_reviews.sql` followed by `supabase/migrations/20261224163857_index_application_projects_recipient.sql` to staging. Run `supabase/tests/github_project_reviews.sql` in staging. Its synthetic accounts, drives and checks run inside a transaction that rolls back.
2. Run `node --test tests/github-project.test.mjs`, the full `node --test tests/*.test.mjs` suite, TypeScript checks and `npm run build`.
3. Use separate student and approved recruiter sessions against staging. Check a private preview, a share, the pinned source links, a replacement, stale changes from another tab and removal. Confirm the recruiter cannot reopen a removed share. Check the student dialog on a narrow screen.
4. For a release, apply both migrations in order to the target database before deploying the UI. Confirm the unauthenticated endpoint returns HTTP 401 and repeat the consent checks with authorized test accounts.
