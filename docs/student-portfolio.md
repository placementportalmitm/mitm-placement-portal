# Phase 7.1 · Student portfolio and project showcase

## Student workflow

Open **Portfolio** from the student navigation or from **My profile**. On phones, use **More sections**. The first visit copies projects, skills and achievements from the profile into an editable draft. Save before leaving. Subsequent profile edits do not change saved portfolios.

1. Add up to ten projects with a title, description, optional GitHub repository and HTTPS demo. Show the project and choose its links separately. Use public destinations and keep private information out of descriptions.
2. Add up to 40 skills and 20 achievements. Tick the entries to include. Preview the result using **Preview as recruiter**.
3. Select the applications that should have access. **Save and share** updates the same curated version for every selected application. Deselecting an application and saving removes that grant. With nothing selected, **Save privately** retains the draft and removes every grant.
4. **Stop all sharing** withdraws all grants immediately, even with unfinished edits. A recruiter may retain information already seen. External URLs remain subject to the hosting site's permissions.

Portfolio visibility is separate from the résumé, academic verification, skills already listed in an application, and consent to share AI matching evidence. No portfolio content is sent to Gemini by this feature.

## Recruiter workflow and enforcement

In a drive's applicant list, **View portfolio** appears for a shared application. Refresh the applicant list after new grants. The dialog checks access when opened, when the tab becomes visible and every 20 seconds while open.

The Supabase migrations create two private tables, a private access view and five role-checked RPCs. Both client roles lack direct table access. The student owns the draft. The database builds a separate projection of selected fields for the active, approved recruiter assigned to the specific application. The application, company and recruiter must still match. Saving the draft and replacing grants are atomic. Stale editor revisions are rejected.

Access ends when a grant is withdrawn, a recruiter loses approval, a drive is cancelled or reassigned, or an application is rejected, marked absent, declined or expired. An application can remain eligible for portfolio sharing after a posting closes to new applicants.

## Staging verification

The staging run used the production-mode Next.js build on loopback with real Supabase staging accounts. It verified private save and reload, field filtering, selective application sharing, invalid destinations, stale saves, other students, an unrelated approved recruiter, the TPO and signed-out access. Revoking and reapproving an HR account did not restore a previous share. Rejecting the second application revoked access. Chrome checked the student editor and recruiter dialog at 1440 and 375 pixels.

To repeat, use a dedicated empty staging cohort and the project’s existing staging publishable key. Apply `20261230175040_student_portfolios.sql` then `20261230180035_portfolio_direct_access_policies.sql` in staging. Keep generated account manifests and SQL under the ignored local export directory.

1. Run `node scripts/staging-demo.mjs init --portfolio` once. Execute the matching guarded `1-accounts.sql` from `supabase/local-exports/phase6/portfolio/` in staging.
2. Run `node scripts/staging-demo.mjs upload --portfolio` and execute the generated `2-drives.sql` in staging.
3. Build and serve with `node scripts/staging-demo.mjs build --portfolio` and `node scripts/staging-demo.mjs preview --portfolio`. This build uses the staging project.
4. Run `node scripts/staging-portfolio.mjs --screens --close` with Playwright and Chrome. Set `RECRUVIA_PLAYWRIGHT_PATH` if Playwright is installed separately. Use `--close` only on the last run because it ends the fictional second application.
5. Stop the preview, run `node scripts/staging-demo.mjs unlink --portfolio`, then execute the matching guarded `3-cleanup.sql`. Verify the pre-test account and storage counts. Preserve the manifest until cleanup is confirmed.

For release, apply both database migrations before deploying a fresh application build with the production environment. Never deploy the local staging build.
