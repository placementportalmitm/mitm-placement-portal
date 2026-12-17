-- Staging only. Real stage changes, offers, responses and access checks roll back.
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
        PERFORM public.hr_recruitment_funnel();
        RAISE EXCEPTION 'Anonymous access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    second_drive uuid := gen_random_uuid();
    hr uuid := current_setting('qa.hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    applicants uuid[] := ARRAY[current_setting('qa.s1')::uuid,current_setting('qa.s2')::uuid,current_setting('qa.s3')::uuid];
    person uuid;
    rules record;
    report jsonb;
    foreign_job uuid := gen_random_uuid();
    app uuid;
    offer_id uuid;
    letter text := encode('%PDF-1.4 sample'::bytea,'base64');
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(current_setting('qa.other_hr')::uuid,true);
    FOR i IN 1..3 LOOP
        PERFORM public.verify_student_academics(applicants[i],'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    SELECT id,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '1 day'
    FROM unnest(ARRAY[drive,second_drive]) AS j(id);
    report := public.hr_recruitment_funnel(drive);
    IF report->>'total' IS DISTINCT FROM '0' OR report->'branches' IS DISTINCT FROM '[]'::jsonb
        OR report#>>'{progression,applied,reached}' IS DISTINCT FROM '0'
        THEN RAISE EXCEPTION 'Empty analytics mismatch'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.other_hr'),true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES(foreign_job,auth.uid(),'Other','QA',5,'Mass','{CSE}',now()+interval '1 day');
    FOREACH person IN ARRAY applicants LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,rules.version,rules.rules),(person,second_drive,rules.version,rules.rules),
            (person,foreign_job,rules.version,rules.rules);
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF EXISTS (SELECT FROM public.application_events) THEN RAISE EXCEPTION 'Raw timeline visible'; END IF;
    -- One complete path, a skipped round and a direct offer.
    SELECT id INTO STRICT app FROM public.applications WHERE student_id=applicants[1] AND job_id=drive;
    UPDATE public.applications SET status='shortlisted' WHERE job_id=drive AND student_id<>applicants[3];
    UPDATE public.applications SET status='aptitude_cleared' WHERE id=app;
    UPDATE public.applications SET status='interviewing',interview_at=now()+interval '1 day',
        interview_end_at=now()+interval '1 day 30 minutes',interview_round='Technical',interview_location='Test venue'
        WHERE id=app;
    UPDATE public.applications SET interview_note='Private interview details' WHERE id=app;
    UPDATE public.applications SET status='technical_cleared' WHERE id=app;
    UPDATE public.applications SET status='hr_cleared' WHERE id=app;
    -- A visit in reverse order does not count as forward conversion.
    UPDATE public.applications SET status='interviewing' WHERE job_id=second_drive AND student_id=applicants[2];
    UPDATE public.applications SET status='aptitude_cleared' WHERE job_id=second_drive AND student_id=applicants[2];
    UPDATE public.applications SET status='rejected' WHERE job_id=second_drive AND student_id=applicants[2];
    UPDATE public.applications SET status='absent' WHERE job_id=second_drive AND student_id=applicants[3];

    FOR i IN 1..3 LOOP
        SELECT id INTO STRICT app FROM public.applications WHERE student_id=applicants[i] AND job_id=drive;
        offer_id := public.issue_placement_offer(app,6,letter);
        IF i<3 THEN
            PERFORM set_config('request.jwt.claim.sub',applicants[i]::text,true);
            PERFORM public.respond_to_placement_offer(offer_id,i=1);
            PERFORM set_config('request.jwt.claim.sub',hr::text,true);
        END IF;
    END LOOP;
    report := public.hr_recruitment_funnel(drive);
    IF NOT report @> '{
        "total":3,"students":3,"branches":[{"label":"CSE","count":3}],"scores":{"unscored":3},
        "offers":{"accepted":1,"declined":1,"pending":1},
        "current":{"accepted":1,"offered":1,"declined":1},
        "progression":{"applied":{"reached":3},"shortlisted":{"reached":2,"converted":2},
          "aptitude_cleared":{"converted":1},"interviewing":{"reached":1,"converted":1},
          "technical_cleared":{"converted":1},"hr_cleared":{"converted":1},
          "offered":{"reached":3,"converted":1},"accepted":{"converted":1}}
    }'::jsonb THEN RAISE EXCEPTION 'Drive counts mismatch %',report; END IF;
    IF report::text LIKE '%Private interview%' OR report::text LIKE '%'||applicants[1]||'%'
        THEN RAISE EXCEPTION 'Nonaggregate data returned'; END IF;
    report := public.hr_recruitment_funnel();
    IF NOT report @> '{
        "total":6,"students":3,"current":{"applied":1,"absent":1,"rejected":1},
        "progression":{"interviewing":{"reached":2,"converted":1}},
        "offers":{"accepted":1,"declined":1,"pending":1}
    }'::jsonb THEN RAISE EXCEPTION 'All owned drive counts mismatch %',report; END IF;
    FOREACH person IN ARRAY ARRAY[applicants[1],tpo,current_setting('qa.other_hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.hr_recruitment_funnel(drive);
            RAISE EXCEPTION 'Wrong actor saw drive';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        IF person<>current_setting('qa.other_hr')::uuid THEN
            BEGIN
                PERFORM public.hr_recruitment_funnel();
                RAISE EXCEPTION 'Non-HR saw dashboard';
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        ELSIF public.hr_recruitment_funnel()->>'total' IS DISTINCT FROM '3' THEN
            RAISE EXCEPTION 'Wrong recruiter scope';
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.hr_recruitment_funnel();
        RAISE EXCEPTION 'Revoked HR retained analytics';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$checks$;
RESET ROLE;
SELECT 'Recruitment counts, conversion paths, private history, offers and access checks passed' AS result;
ROLLBACK;
