-- Staging only. Synthetic identities and document metadata roll back.
BEGIN;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY['hr','other_hr','tpo','s1','s2','s3','s4'] LOOP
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
            IF actor='s4' THEN CONTINUE; END IF;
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
DO $$ BEGIN
    BEGIN PERFORM public.tpo_support(); RAISE EXCEPTION 'Anonymous access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
DO $tests$
DECLARE
    drive uuid:=current_setting('qa.drive')::uuid;
    hr uuid:=current_setting('qa.hr')::uuid;
    officer uuid:=current_setting('qa.tpo')::uuid;
    student uuid:=current_setting('qa.s1')::uuid;
    other uuid:=current_setting('qa.s2')::uuid;
    pending uuid:=current_setting('qa.s3')::uuid;
    incomplete uuid:=current_setting('qa.s4')::uuid;
    who uuid;
    missing text;
    current_case jsonb;
    report jsonb;
    request_id uuid;
    today date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
    rules record;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',officer::text,true);
    PERFORM public.review_recruiter(hr,true);
    FOR i IN 1..2 LOOP
        PERFORM public.verify_student_academics(current_setting('qa.s'||i)::uuid,'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,required_skills)
    VALUES(drive,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '5 days','{SQL}');
    FOREACH who IN ARRAY ARRAY[student,hr,other] LOOP
        PERFORM set_config('request.jwt.claim.sub',who::text,true);
        BEGIN PERFORM public.tpo_support(); RAISE EXCEPTION 'Unauthorized list';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN PERFORM public.tpo_support('send',student,'drive:'||drive); RAISE EXCEPTION 'Unauthorized action';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN PERFORM 1 FROM recruvia_private.support_cases; RAISE EXCEPTION 'Direct case access';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN PERFORM public.my_support('request',drive,'Bogus'); RAISE EXCEPTION 'Unlisted skill';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    request_id:=(public.my_support('request',drive,'SQL')->>'request')::uuid;
    IF request_id IS NULL THEN RAISE EXCEPTION 'Skill request failed'; END IF;
    PERFORM set_config('request.jwt.claim.sub',other::text,true);
    IF public.my_support()->>'skill' IS NOT NULL THEN RAISE EXCEPTION 'Other request visible'; END IF;
    PERFORM set_config('request.jwt.claim.sub',officer::text,true);
    report:=public.tpo_support();
    IF NOT EXISTS(SELECT FROM jsonb_array_elements(report->'rows') r WHERE r->>'id'=student::text
        AND r->>'eligible'='1' AND r->>'applications'='0' AND r->'signals' @> '[{"kind":"drive"},{"kind":"skill"}]')
        THEN RAISE EXCEPTION 'Eligible student missing'; END IF;
    IF EXISTS(SELECT FROM jsonb_array_elements(report->'rows') r WHERE r->>'id' IN (pending::text,incomplete::text)
        AND r->>'eligible'<>'0') THEN RAISE EXCEPTION 'Blocked student invited'; END IF;
    SELECT s->>'key' INTO STRICT missing FROM jsonb_array_elements(report->'rows') r,
        jsonb_array_elements(r->'signals') s WHERE r->>'id'=incomplete::text AND s->>'kind'='profile';
    PERFORM public.tpo_support('send',incomplete,missing);
    BEGIN PERFORM public.tpo_support('send',incomplete,missing); RAISE EXCEPTION 'Stale change';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    SELECT s INTO STRICT current_case FROM jsonb_array_elements(public.tpo_support()->'rows') r,
        jsonb_array_elements(r->'signals') s WHERE r->>'id'=incomplete::text AND s->>'key'=missing;
    BEGIN PERFORM public.tpo_support('send',incomplete,missing,(current_case->>'version')::uuid); RAISE EXCEPTION 'Duplicate';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    PERFORM public.tpo_support('resolve',incomplete,missing,(current_case->>'version')::uuid);
    IF jsonb_array_length(public.tpo_support('history',incomplete,missing))<>2 THEN RAISE EXCEPTION 'Audit missing'; END IF;
    PERFORM public.tpo_support('schedule',student,'drive:'||drive,NULL,today+1);
    PERFORM public.tpo_support('schedule',other,'drive:'||drive,NULL,today+1);
    PERFORM public.tpo_support('schedule',student,'skill:'||request_id,NULL,today+1);
    PERFORM public.tpo_support('schedule',pending,'verification',NULL,today+1);
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.my_support('withdraw',NULL,NULL,request_id);
    SELECT * INTO STRICT rules FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(student,drive,rules.version,rules.rules);
    IF public.my_support()->'signals'<>'[]'::jsonb THEN RAISE EXCEPTION 'Stale signal'; END IF;
    PERFORM set_config('request.jwt.claim.sub',other::text,true);
    SELECT s INTO STRICT current_case FROM jsonb_array_elements(public.my_support()->'signals') s WHERE s->>'job'=drive::text;
    PERFORM public.my_support('dismiss',drive,NULL,(current_case->>'version')::uuid);
    PERFORM set_config('request.jwt.claim.sub',officer::text,true);
    BEGIN PERFORM public.tpo_support('send',other,'drive:'||drive,NULL); RAISE EXCEPTION 'Dismissal ignored';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    BEGIN PERFORM recruvia_private.deliver_support(); RAISE EXCEPTION 'Manual dispatch';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $tests$;
RESET ROLE;
UPDATE recruvia_private.support_cases SET due=current_date-2
    WHERE student_id IN (current_setting('qa.s1')::uuid,current_setting('qa.s2')::uuid,current_setting('qa.s3')::uuid);
DO $$ BEGIN
    IF recruvia_private.deliver_support()<>1 OR recruvia_private.deliver_support()<>0 THEN RAISE EXCEPTION 'Scheduling failed'; END IF;
    IF (SELECT count(*) FROM public.student_notifications WHERE kind='support' AND student_id IN
        (current_setting('qa.s3')::uuid,current_setting('qa.s4')::uuid))<>2 OR EXISTS
        (SELECT FROM public.student_notifications WHERE kind='support' AND student_id IN
        (current_setting('qa.s1')::uuid,current_setting('qa.s2')::uuid)) THEN RAISE EXCEPTION 'Wrong notification recipients'; END IF;
END $$;
SELECT 'Support permissions, profile gaps, consent, participation, follow-up, dismissal, withdrawal and scheduling passed' AS result;
ROLLBACK;
