-- Operator inventory for the placement office. Works before and after the migration.
-- Keep the resulting account identifiers in the office's access review records.
SELECT
    a.id AS auth_user_id,
    a.email AS current_auth_email,
    u.email AS portal_email_on_file,
    u.role AS database_role,
    u.is_active,
    a.email_confirmed_at,
    a.created_at,
    a.last_sign_in_at,
    a.raw_user_meta_data ->> 'role' AS self_reported_role,
    (to_jsonb(u) ->> 'tpo_approved_at')::timestamptz AS tpo_approved_at
FROM auth.users AS a
LEFT JOIN public.users AS u ON u.id = a.id
WHERE u.role = 'tpo'::public.user_role
   OR a.raw_user_meta_data ->> 'role' = 'tpo'
ORDER BY a.created_at, a.id;
