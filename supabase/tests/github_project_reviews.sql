-- Staging only. Synthetic identities and document metadata roll back.
BEGIN;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY['hr','other_hr','tpo','s1','s2','s3'] LOOP
        person := gen_random_uuid();
        PERFORM set_config('qa.'||actor,person::text,true);
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES (person,person::text||'@example.invalid',
            jsonb_build_object('role',CASE WHEN actor IN ('hr','other_hr') THEN 'hr' ELSE 'student' END));
        IF actor='tpo' THEN
            UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=person;
        ELSIF actor IN ('hr','other_hr') THEN
            INSERT INTO public.recruiters(id,full_name,company_name,designation)
            VALUES (person,'QA recruiter','Fixture Labs','HR');
        ELSE
            PERFORM set_config('request.jwt.claim.sub',person::text,true);
            INSERT INTO public.students(id,full_name,usn,department,cgpa,current_semester,tenth_percentage,twelfth_percentage)
            VALUES(person,'Demo Student','4MH23CS08'||right(actor,1),'CSE',8,6,90,92);
            INSERT INTO storage.objects(bucket_id,name,owner_id,metadata)
            SELECT 'student-documents',person||'/'||kind||'/'||person||'.pdf',person::text,
                '{"size":2048,"mimetype":"application/pdf"}'::jsonb
            FROM unnest(ARRAY['resume','tenth','twelfth','degree']) AS f(kind);
            UPDATE public.students SET resume_url=id||'/resume/'||id||'.pdf',
                tenth_marks_url=id||'/tenth/'||id||'.pdf',twelfth_marks_url=id||'/twelfth/'||id||'.pdf',
                degree_marks_url=id||'/degree/'||id||'.pdf' WHERE id=person;
        END IF;
    END LOOP;
    PERFORM set_config('qa.drive',gen_random_uuid()::text,true);
END;
$setup$;

SET LOCAL ROLE anon;
DO $guest$
BEGIN
    BEGIN
        PERFORM public.application_project(gen_random_uuid(),'read');
        RAISE EXCEPTION 'Anonymous access to project';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $projects$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    app uuid;
    second_app uuid;
    original jsonb;
    share jsonb;
    previous uuid;
    stamp text := repeat('a',64);
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(other_hr,true);
    FOR i IN 1..2 LOOP
        PERFORM public.verify_student_academics(current_setting('qa.s'||i)::uuid,'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES (drive,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '1 day');
    FOREACH person IN ARRAY ARRAY[student,current_setting('qa.s2')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,rules.version,rules.rules);
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    SELECT id INTO STRICT app FROM public.applications WHERE job_id=drive AND student_id=student;
    SELECT id INTO STRICT second_app FROM public.applications WHERE job_id=drive AND student_id<>student;
    SELECT to_jsonb(a) INTO original FROM public.applications a WHERE id=app;
    IF public.application_project(app,'read')->>'payload' IS NOT NULL THEN
        RAISE EXCEPTION 'Shared by default';
    END IF;
    FOREACH person IN ARRAY ARRAY[student,hr,tpo,other_hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM 1 FROM recruvia_private.application_projects;
            RAISE EXCEPTION 'Direct read permitted';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM public.application_project(app,'share',NULL,other_hr,'first',stamp);
        RAISE EXCEPTION 'Shared with incorrect recruiter';
    EXCEPTION WHEN SQLSTATE 'PGR01' THEN NULL; END;
    BEGIN
        PERFORM public.application_project(app,'share',NULL,hr,repeat('z',16001),stamp);
        RAISE EXCEPTION 'Oversized snapshot';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    share := public.application_project(app,'share',NULL,hr,'first',stamp);
    previous := (share->>'version')::uuid;
    IF previous IS NULL OR share->>'payload' IS DISTINCT FROM 'first' THEN RAISE EXCEPTION 'Save failed'; END IF;
    share := public.application_project(app,'share',previous,hr,'second',stamp);
    BEGIN
        PERFORM public.application_project(app,'remove',previous);
        RAISE EXCEPTION 'Stale delete succeeded';
    EXCEPTION WHEN SQLSTATE 'PGR01' THEN NULL; END;
    BEGIN
        PERFORM public.application_project(app,'share',NULL,hr,'stale',stamp);
        RAISE EXCEPTION 'Stale replace succeeded';
    EXCEPTION WHEN SQLSTATE 'PGR01' THEN NULL; END;
    FOREACH person IN ARRAY ARRAY[current_setting('qa.s2')::uuid,tpo,other_hr,hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        IF person <> hr THEN
            BEGIN
                PERFORM public.application_project(app,'read');
                RAISE EXCEPTION 'Unauthorized read';
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END IF;
        BEGIN
            PERFORM public.application_project(app,'remove',(share->>'version')::uuid);
            RAISE EXCEPTION 'Unauthorized removal';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.application_project(app,'share',(share->>'version')::uuid,hr,'forged',stamp);
            RAISE EXCEPTION 'Unauthorized sharing';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF public.application_project(app,'read')->>'payload' IS DISTINCT FROM 'second'
        OR public.application_project(second_app,'read')->>'payload' IS NOT NULL THEN
        RAISE EXCEPTION 'Incorrect application isolation';
    END IF;
    IF original IS DISTINCT FROM (SELECT to_jsonb(a) FROM public.applications a WHERE id=app) THEN
        RAISE EXCEPTION 'Project modified applicant record';
    END IF;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.application_project(app,'remove',(share->>'version')::uuid);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF public.application_project(app,'read')->>'payload' IS NOT NULL THEN RAISE EXCEPTION 'Revocation failed'; END IF;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.application_project(app,'share',NULL,hr,'before reassignment',stamp);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.tpo_manage_drive(drive,1,'assign',jsonb_build_object('recruiter_id',other_hr));
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    IF public.application_project(app,'read')->>'payload' IS NOT NULL THEN RAISE EXCEPTION 'Share transferred'; END IF;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF public.application_project(app,'read')->>'version' IS NOT NULL THEN RAISE EXCEPTION 'Old share retained'; END IF;
    share := public.application_project(app,'share',NULL,other_hr,'another',stamp);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(other_hr,false);
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    BEGIN
        PERFORM public.application_project(app,'read');
        RAISE EXCEPTION 'Revoked recruiter retained access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.application_project(app,'remove',(share->>'version')::uuid);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(other_hr,true);
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.application_project(app,'share',NULL,other_hr,'before cancellation',stamp);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.tpo_manage_drive(drive,2,'cancel','{"reason":"Cancelled for project review test"}');
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF public.application_project(app,'read')->>'version' IS NOT NULL THEN RAISE EXCEPTION 'Share survived cancellation'; END IF;
    BEGIN
        PERFORM public.application_project(app,'share',NULL,other_hr,'after cancellation',stamp);
        RAISE EXCEPTION 'Shared on a cancelled drive';
    EXCEPTION WHEN SQLSTATE 'PGR01' THEN NULL; END;
END;
$projects$;
SELECT 'Project consent, permissions, stale snapshots, reassignment and cancellation passed' AS result;
ROLLBACK;
