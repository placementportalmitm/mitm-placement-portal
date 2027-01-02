# Phase 7.4 · Alumni network

## Access and verification

Graduates use an active student account with an existing college record. In **Student → Alumni network → Mentor profile**, graduates submit their employer, job title and mentoring topics. Public signup stays limited to Student and HR. An alumnus without an existing student record needs the placement office to verify their college record and assign the graduating batch first.

A TPO-assigned batch in the current calendar year or earlier permits a submission. It does not establish graduation. Use **TPO → Alumni moderation → Mentor profiles** to check the name, USN, programme, actual graduation and employment against college records before approving. The review checkbox records the officer's decision through the authenticated RPC. Changes to the student's name, USN, branch, department or graduating batch invalidate verification. Revisions cannot overwrite a newer decision.

## Mentoring and stories

- Students can filter verified mentors by company, role, programme or topic. Only the mentor can accept or decline. Each pair can have one pending or accepted request. A student can cancel a pending request. A decline starts a 24-hour cooldown for that pair.
- The initial question includes the student's name. Accepted conversations allow up to 50 replies and either person can close the conversation. Use **Refresh** for new activity. No email or push notifications are sent.
- The mentor can pause new requests without disrupting existing conversations. Profile resubmission, withdrawal or revocation hides the listing and stories and closes active conversations. Previously approved stories can reappear when the mentor is verified again. Remove a story separately to keep it hidden.
- Use **Mentor profile** to submit an interview experience with the company, role, year, round descriptions and practical preparation tips. Review each story separately under **Story reviews**. TPOs can return a submission with a reason or remove a published item. Submit a corrected story as a new entry.
- Mentors and students should omit private contact details and confidential interview material. The form blocks common phone, email and URL formats. These checks cannot identify every sensitive detail. Review public content manually.
- The student and mentor can see their conversation. The TPO interface has no message access. Moderation decisions are recorded in the private audit table. Withdrawal hides records and preserves history.

## Staging checks

Apply `20270102162247_alumni_mentorship.sql` followed by `20270102162935_alumni_direct_access_policies.sql` in staging. Keep `recruvia_private` outside the exposed API schemas. The two public invoker RPCs call role-checked functions with a fixed search path. No new service credential is required.

1. Run `supabase/tests/alumni_mentorship.sql` using the fictional classroom cohort. It uses the offer fixture as the graduate and rolls back all changes.
2. Run `node scripts/staging-demo.mjs build --voice` for the existing staging classroom accounts. Set `RECRUVIA_PLAYWRIGHT_PATH` if Playwright is installed separately.
3. On a fresh alumni workspace, run `node scripts/staging-alumni.mjs`. It opens a loopback server, restricts browser requests to that server and staging, and tests separate mentor, student and TPO sessions. The script leaves a verified synthetic mentor, one approved North Labs Demo story and a closed conversation for manual testing. It stops if that mentor already has a profile.
4. For manual review use the fictional ready account as mentor, interview account as student and officer account as moderator. Use separate browser profiles or sign out between roles. Review the published story under **Approved**. Keep local credentials and review cards outside Git.
5. Run `npm test`, release lint and `npm run typecheck`. Production release is separate and requires both migrations before the new dashboard code.

The current directory loads approved records and the signed-in participant's conversations on entry and refresh. Load-test pagination and agree retention rules before expanding to a large alumni cohort.
