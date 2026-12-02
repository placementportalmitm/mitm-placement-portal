# Provision and review TPO accounts

Public registration offers Student and HR. TPO access requires an active `public.users` row with role `tpo` and a recorded `tpo_approved_at`. Only a trusted database administrator should make that assignment. The signup trigger creates a student by default and honors an explicit HR selection.

## Review before rollout

1. In the project's **SQL Editor**, run [review-tpo-accounts.sql](review-tpo-accounts.sql). It lists accounts with a stored TPO role or a TPO claim in signup metadata. The approval column is empty before the migration. A metadata claim, email domain, or prior login does not establish staff approval.
2. Ask the placement office to identify authorized staff using its current roster and a known staff contact. Match each person to the **Auth UUID** and their **current verified Auth email**. Reconcile differences with the portal email on file. Hold unknown, duplicate, inactive or unconfirmed entries for review. Keep the roster, approver and decision date in the office's access records.
3. Apply [the migration](migrations/20261201000100_require_tpo_approval.sql) once to the database matching the captured baseline, starting in staging. It updates the trigger and all six TPO policies together. **All existing TPOs lose administrative access until individually approved.** Have a project database administrator ready to approve the rostered accounts. The historical schema snapshot is for reference.
4. Approve the verified accounts, then deploy the matching portal changes. The updated login reads the new approval column. Existing Auth UUIDs and profile rows are preserved.

## Approve one verified account

For new staff, have the person register as a student with the intended staff address and confirm their email, or invite them using Supabase Auth. Once the person controls the confirmed account, an authorized database administrator can promote it. For an existing approved staff member, use their existing UUID.

Replace both placeholders with the verified UUID and current email, then run in the project's SQL Editor as a database administrator:

```sql
update public.users as u
set role = 'tpo',
    tpo_approved_at = coalesce(u.tpo_approved_at, now())
from auth.users as a
where u.id = a.id
  and a.id = '<verified-auth-uuid>'::uuid
  and lower(a.email) = lower('<verified-staff-email>')
  and a.email_confirmed_at is not null
  and u.is_active
returning u.id, u.role, u.tpo_approved_at;
```

Expect exactly one returned row. If it returns zero, recheck the UUID, current email, confirmation and active status. The staff member can then sign in or reload the portal. Keep service credentials and SQL Editor access with the database administrator.

## Withhold or revoke access

An unreviewed legacy TPO remains blocked after the migration. To withdraw a previously recorded approval, clear it for the specific UUID:

```sql
update public.users
set tpo_approved_at = null
where id = '<reviewed-auth-uuid>'::uuid and role = 'tpo'
returning id, role, tpo_approved_at;
```

The next database authorization check uses the current row, including for existing sessions. A page already open can still display information it previously loaded. If the person should have student or HR access, set the verified replacement role and clear the approval in the same update.

## Confirm the rollout

Use synthetic staging accounts. Confirm that student and HR signup reach their respective dashboards, and that a legacy TPO has no administrative access until approved. Confirm the approved staff account can open the TPO directory. After revoking that account, reload and confirm its administrative access is gone. Run the inventory again and reconcile active, approved UUIDs with the roster.
