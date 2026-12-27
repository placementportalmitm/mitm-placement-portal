-- Run only with scripts/staging-demo.mjs fixtures, as the SQL editor role.
BEGIN;
DO $$
DECLARE
    student uuid;
    other_student uuid;
    hr uuid;
    other_hr uuid;
    app uuid;
    job uuid;
    other_job uuid;
    snapshot jsonb;
    shared jsonb;
    result jsonb;
    project text;
    vec extensions.vector := array_fill(0.01::real,array[3072])::extensions.vector;
BEGIN
    IF NOT EXISTS (SELECT FROM recruvia_private.push_config WHERE project_ref='anonuecqvezwckbrriap') THEN
        RAISE EXCEPTION 'Staging only';
    END IF;
    SELECT id INTO STRICT student FROM auth.users WHERE email='recruvia-classroom-interview@example.invalid';
    SELECT id INTO STRICT other_student FROM auth.users WHERE email='recruvia-classroom-offer@example.invalid';
    SELECT id INTO STRICT hr FROM auth.users WHERE email='recruvia-classroom-north@example.invalid';
    SELECT id INTO STRICT other_hr FROM auth.users WHERE email='recruvia-classroom-south@example.invalid';
    SELECT a.id,a.job_id INTO STRICT app,job FROM public.applications a JOIN public.jobs j ON j.id=a.job_id
        WHERE a.student_id=student AND j.recruiter_id=hr;
    SELECT id INTO STRICT other_job FROM public.jobs WHERE recruiter_id=other_hr;
    INSERT INTO public.student_professional_profiles(student_id,projects)
        VALUES(student,'[{"title":"Rainwater survey","description":"Prepared an AutoCAD drainage plan."}]')
        ON CONFLICT(student_id) DO UPDATE SET projects=excluded.projects;
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    IF public.discover_applicants(job,'AutoCAD')->'hits'<>'[]'::jsonb THEN RAISE EXCEPTION 'Unshared project leaked'; END IF;
    PERFORM set_config('request.jwt.claim.sub', student::text, true);
    snapshot := public.application_sharing(app);
    project := snapshot->'projects'->>0;
    IF project IS NULL OR snapshot->>'version' IS NOT NULL THEN RAISE EXCEPTION 'Expected fresh project'; END IF;
    BEGIN
        PERFORM public.application_sharing(app,'save',NULL,hr,snapshot->>'company',snapshot->>'path',ARRAY['Surveying'],ARRAY[project],false);
        RAISE EXCEPTION 'Missing confirmation accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.application_sharing(app,'save',NULL,hr,snapshot->>'company',NULL,'{}',ARRAY['Wrong project'],true);
        RAISE EXCEPTION 'Unknown project accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.application_sharing(app,'save',NULL,hr,snapshot->>'company','stale',ARRAY['Surveying'],'{}',true);
        RAISE EXCEPTION 'Wrong file accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    shared := public.application_sharing(app,'save',NULL,hr,snapshot->>'company',snapshot->>'path',ARRAY['Surveying'],ARRAY[project],true,vec);
    BEGIN
        PERFORM public.application_sharing(app,'remove');
        RAISE EXCEPTION 'Stale version accepted';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',other_student::text,true);
    BEGIN
        PERFORM public.application_sharing(app);
        RAISE EXCEPTION 'Other student allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    BEGIN
        PERFORM public.discover_applicants(job,'AutoCAD');
        RAISE EXCEPTION 'Other recruiter allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF public.discover_applicants(other_job,'AutoCAD')->'hits'<>'[]'::jsonb THEN RAISE EXCEPTION 'Cross-drive leak'; END IF;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    result := public.discover_applicants(job,'AutoCAD Surveying',vec)->'hits'->0;
    IF result->>'id' IS DISTINCT FROM app::text OR result->'project_matches'->>0 IS DISTINCT FROM project
        OR result->'resume_matches'->>0 IS DISTINCT FROM 'Surveying' OR result->>'semantic_source' IS DISTINCT FROM 'confirmed evidence'
        OR abs((result->>'score')::float8-2.0/61)>0.000001 THEN RAISE EXCEPTION 'Unexpected fusion result %',result; END IF;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.application_sharing(app,'remove',(shared->>'version')::uuid);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF public.discover_applicants(job,'AutoCAD Surveying')->'hits'<>'[]'::jsonb THEN RAISE EXCEPTION 'Withdrawal failed'; END IF;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.application_sharing(app,'save',NULL,hr,snapshot->>'company',NULL,'{}',ARRAY[project],true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF public.discover_applicants(job,'AutoCAD')->'hits'->0->>'id' IS DISTINCT FROM app::text THEN RAISE EXCEPTION 'FTS fallback failed'; END IF;
    RESET ROLE;
    UPDATE public.student_professional_profiles SET projects='[]' WHERE student_id=student;
    IF EXISTS (SELECT FROM recruvia_private.application_evidence WHERE application_id=app) THEN RAISE EXCEPTION 'Stale project'; END IF;
END;
$$;
ROLLBACK;
