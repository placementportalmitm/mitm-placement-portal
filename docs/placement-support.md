# Placement readiness and student support

## What the numbers mean

An approved Training and Placement Officer opens **Placement support** to find students who might benefit from a follow-up. This is a rules-based view of current records. It estimates no hiring probabilities. It has no effect on eligibility, applicant ranking, grades, placement locks or offers.

- **Students** counts active student profiles in the selected branch and TPO-confirmed graduating batch. Unassigned students have a separate filter.
- **Complete and verified** requires the existing profile and private-document checks as well as academic approval. A complete student can still have no eligible drive.
- **Participation** counts each student with an application to at least one currently eligible open drive once. Historical applications are shown separately for context. A student may have another open drive they have yet to apply to.
- **Need support** counts unique students with at least one open or contacted reason. The queue has one row per current reason. **Due** covers follow-ups due today or earlier in India.
- **Export Excel** checks access again. It includes branch totals for the selected cohort and every reason matching the queue filters, including those beyond page one. Exports contain student identifiers. Keep them in approved college storage.

## Workflow

| Reason | Available action |
| --- | --- |
| Incomplete profile | Direct the student to specific missing records or documents. |
| Pending verification | Open the student's directory entry for human review. |
| Open opportunity | Offer a reminder for an eligible drive the student has yet to apply to. A student can dismiss it and still apply. |
| Skill help | Respond to a student who explicitly shared a missing required skill. The student can withdraw it. Private study data and scores stay out of the queue. |

Record a contact with an optional staff follow-up date. Alternatively, send a private inbox message now or schedule one for a future date within 90 days. The scheduler runs every ten minutes and checks dates from 9 am IST. It verifies the officer and rechecks current conditions. Delivery to the portal inbox is independent of browser notification permissions.

A reminder can be sent once per student and reason key. For example, a specific drive gets a single support reminder. The existing drive announcements and deadline alerts are separate. Resolving or cancelling prevents a pending delivery. Reopening cannot send an already delivered reminder again. If a reason clears, it leaves the live queue. The latest 30 events for each current reason are available through History. Staff can refresh the dashboard and it also refreshes on a return to the tab and every two minutes.

## Engineering and evaluation

- Apply `supabase/migrations/20261224173920_placement_support.sql` first. Its dependencies include the portal's eligibility, skill, notification and scheduling migrations.
- Private tables have direct client access revoked. Authenticated clients use `tpo_support` and `my_support`. The student function uses the caller's identity. Role checks, stale-version rejection and delivery deduplication run in Postgres.
- Run `node --test tests/placement-support.test.mjs` and the rollback-only `supabase/tests/placement_support.sql` in an isolated staging project with no other scheduled support deliveries.
- Three test profiles and four historical applications cannot support a validated placement model. Any later research needs approved historical cohorts, a definition of the outcome and prediction date, evaluation on a later unseen batch, and reporting of sample size and error rates. Keep model outputs out of selection and eligibility.
