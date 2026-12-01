-- Run as one read-only query in the SQL Editor, or via export-baseline.ps1.
-- The only application configuration rows read are from storage.buckets.
WITH review_schemas AS (
  SELECT oid, nspname, nspowner, nspacl FROM pg_namespace
  WHERE nspname IN ('public', 'storage')
), review_relations AS (
  SELECT n.nspname, c.* FROM pg_class c JOIN review_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    AND (n.nspname = 'public' OR c.relname IN ('objects', 'buckets'))
), inventory(section, item, settings) AS (
  SELECT 'extension', e.extname::text, jsonb_build_object('schema', n.nspname, 'version', e.extversion)
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace

  UNION ALL
  SELECT 'schema', n.nspname, jsonb_build_object('owner', pg_get_userbyid(n.nspowner),
    'acl', coalesce(n.nspacl, acldefault('n', n.nspowner)))
  FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'

  UNION ALL
  SELECT 'relation', format('%I.%I', c.nspname, c.relname),
    jsonb_build_object('kind', c.relkind, 'owner', pg_get_userbyid(c.relowner),
      'rls_enabled', c.relrowsecurity, 'rls_forced', c.relforcerowsecurity, 'options', c.reloptions,
      'acl', coalesce(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner)))
  FROM review_relations c

  UNION ALL
  SELECT 'column_grant', format('%I.%I.%I', c.nspname, c.relname, a.attname),
    jsonb_build_object('acl', a.attacl)
  FROM pg_attribute a JOIN review_relations c ON c.oid = a.attrelid
  WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL

  UNION ALL
  SELECT 'policy', format('%I.%I.%I', p.schemaname, p.tablename, p.policyname),
    jsonb_build_object('command', p.cmd, 'roles', p.roles, 'mode', p.permissive,
      'using', p.qual, 'with_check', p.with_check)
  FROM pg_policies p JOIN review_relations c ON (p.schemaname, p.tablename) = (c.nspname, c.relname)

  UNION ALL
  SELECT 'routine', format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)),
    jsonb_build_object('owner', pg_get_userbyid(p.proowner), 'security_definer', p.prosecdef,
      'search_path', (SELECT opt FROM unnest(p.proconfig) opt WHERE opt LIKE 'search_path=%' LIMIT 1),
      'acl', coalesce(p.proacl, acldefault('f', p.proowner)))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
      AND d.objid = p.oid AND d.deptype = 'e')

  UNION ALL
  SELECT 'default_grant', format('%s / %s / %s', pg_get_userbyid(d.defaclrole),
      coalesce(n.nspname, '(global)'), d.defaclobjtype), jsonb_build_object('acl', d.defaclacl)
  FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
  WHERE d.defaclnamespace = 0 OR n.nspname IN ('public', 'storage')

  UNION ALL
  SELECT 'role', r.rolname, jsonb_build_object('login', r.rolcanlogin, 'inherits', r.rolinherit,
    'superuser', r.rolsuper, 'bypasses_rls', r.rolbypassrls, 'can_create_roles', r.rolcreaterole)
  FROM pg_roles r WHERE r.rolname !~ '^pg_'

  UNION ALL
  SELECT 'membership', format('%I belongs to %I', member_role.rolname, granted_role.rolname),
    jsonb_strip_nulls(jsonb_build_object('admin_option', m.admin_option,
      'inherit_option', to_jsonb(m)->'inherit_option', 'set_option', to_jsonb(m)->'set_option'))
  FROM pg_auth_members m
  JOIN pg_roles member_role ON member_role.oid = m.member
  JOIN pg_roles granted_role ON granted_role.oid = m.roleid
  WHERE member_role.rolname !~ '^pg_'

  UNION ALL
  SELECT 'auth_user_trigger', t.tgname, jsonb_build_object('ddl', pg_get_triggerdef(t.oid),
    'enabled', t.tgenabled, 'function_schema', n.nspname, 'function', p.proname)
  FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal

  UNION ALL
  SELECT 'bucket', b.id, jsonb_build_object('public', b.public, 'file_size_limit', b.file_size_limit,
    'allowed_mime_types', b.allowed_mime_types)
  FROM storage.buckets b
)
SELECT section, item, settings FROM inventory ORDER BY section, item;
