# Capture the Recruvia database baseline

The [1 December 2026 baseline and permissions review](baseline/README.md) records the first capture.

See the [TPO provisioning and account review guide](tpo-provisioning.md) for the first authorization migration.

Use the Recruvia Supabase project that the current app connects to. This export collects the deployed database definitions and access settings for review.

## Export from Windows

1. In the Supabase project, open **Connect → Session pooler**. Copy the **host** and **user** fields. Session mode uses port 5432. Confirm the project reference in the pooler user matches the project in your local `NEXT_PUBLIC_SUPABASE_URL`.
2. Open PowerShell in the repository root and run:

   ```powershell
   .\supabase\export-baseline.ps1
   ```

3. Enter the host and user when asked. Enter your **database password** at each of the two PostgreSQL password prompts. Keep it in your terminal. The script uses the PostgreSQL 18 tools installed on this machine.
4. Wait for **Completed both exports**. The script prints a new folder under `supabase/local-exports/`. Give your reviewer that folder name when you share this workspace.

| File | What to review |
| --- | --- |
| `schema.sql` | Schema-only dump of `public`, including application tables, constraints, enums, indexes, triggers, functions and their bodies, ownership, grants and RLS policies. Check the five portal tables and `calculate_application_match` against the app. |
| `permissions.csv` | Roles and memberships, schema and object grants, explicit column grants, default privileges, RLS settings and policy expressions, public function ownership and execution rights, Auth user triggers, installed extensions, and Storage bucket settings and policies. The final rows are ordered by section. |

If the project also uses a custom application schema, include it in the same dump. For example, use `.\supabase\export-baseline.ps1 -AppSchema public,private` if `private` actually exists and holds application helpers. The CSV describes public application objects and the Storage objects/buckets tables. Use the extra schema's dumped definitions and grants for its detail.

## If you only have dashboard access

Open **SQL Editor**, paste the contents of `review-permissions.sql`, run it as one query, and export the result as CSV. Save it under `supabase/local-exports/` (create the folder if needed). This starts the access review. The full application DDL still needs the schema-only dump from someone with database access.

Also note which schemas the **Data API** exposes, whether an **Auth custom access token hook** is enabled and which function it calls, and how staff currently assign the TPO role. These dashboard settings and operational decisions help distinguish PostgreSQL roles such as `authenticated` from application roles such as student, HR and TPO. A short note with setting and function names is enough.

## Bring the reviewed baseline into Git

Raw exports are ignored. Review function bodies, defaults, policy expressions and comments for embedded credentials, identifying details or internal endpoints before promoting any SQL. The review needs schema definitions and access metadata only. Exclude student rows, Auth user exports, object listings, document files, keys and connection strings.

Use the reviewed SQL as the source for a baseline migration under `supabase/migrations/`. Account for dependencies outside `public`, including the vector extension and its actual schema, custom roles or helper functions, app-owned Auth triggers, and application Storage policies and bucket configuration. A schema-filtered dump alone does not capture all of those. Remove `psql` client-only commands when preparing a migration. Keep existing Supabase-managed objects intact. Validate the migration in a fresh **local or staging** Supabase database before committing it. The live project already contains the objects being captured.

Sources: [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres), [PostgreSQL schema-only exports](https://www.postgresql.org/docs/18/app-pgdump.html).
