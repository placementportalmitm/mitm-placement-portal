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
        PERFORM public.manage_campus_drive(current_setting('qa.drive')::uuid,1,'close','{}');
        RAISE EXCEPTION 'Anonymous drive management';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $drives$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    second uuid:=gen_random_uuid();
    offer uuid;
    count_sent int;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(other_hr,true);
    FOR i IN 1..2 LOOP
        PERFORM public.verify_student_academics(current_setting('qa.s'||i)::uuid,'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,location,required_skills)
    VALUES (drive,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '3 days','Mysuru','{SQL}'),
        (second,hr,'Developer','Java',12,'Dream','{CSE}',now()+interval '2 days','Mysuru','{Java}');
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    SELECT * INTO STRICT rules FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(student,drive,rules.version,rules.rules),(student,second,rules.version,rules.rules);
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s2'),true);
    INSERT INTO public.drive_bookmarks(job_id) VALUES(drive);

    FOREACH person IN ARRAY ARRAY[student,other_hr,tpo] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.manage_campus_drive(drive,1,'cancel','{"reason":"Invalid access"}');
            RAISE EXCEPTION 'Unauthorized cancellation';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        UPDATE public.jobs SET is_active=false WHERE id=drive;
        RAISE EXCEPTION 'Direct writes allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.manage_campus_drive(drive,1,'extend',jsonb_build_object('deadline',now()+interval '1 day'));
        RAISE EXCEPTION 'Extension shortened a deadline';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.manage_campus_drive(drive,1,'edit','{"min_cgpa":12}');
        RAISE EXCEPTION 'Invalid CGPA saved';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    count_sent:=public.manage_campus_drive(drive,1,'edit','{"location":"Remote","description":"New role","required_skills":["React","SQL"],"ctc_lpa":7.5,"min_cgpa":9}');
    IF count_sent<>2 OR NOT EXISTS (SELECT FROM public.jobs WHERE id=drive AND revision=2 AND location='Remote' AND ctc_lpa=7.5)
        THEN RAISE EXCEPTION 'Editing or notification failed'; END IF;
    BEGIN
        PERFORM public.manage_campus_drive(drive,1,'close','{}');
        RAISE EXCEPTION 'Stale change allowed';
    EXCEPTION WHEN SQLSTATE 'PDC02' THEN NULL; END;
    PERFORM public.manage_campus_drive(drive,2,'extend',jsonb_build_object('deadline',now()+interval '5 days'));
    UPDATE public.applications SET status='interviewing',interview_at=now()+interval '1 day',
        interview_end_at=now()+interval '1 day 30 minutes',interview_round='Panel',interviewer_name='QA',
        interview_location='Hall' WHERE job_id=drive;
    PERFORM public.manage_campus_drive(drive,3,'close','{}');
    IF NOT EXISTS (SELECT FROM public.applications WHERE job_id=drive AND interview_at IS NOT NULL)
        THEN RAISE EXCEPTION 'Closing applications removed an interview'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s2'),true);
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(auth.uid(),drive,rules.version,rules.rules);
        RAISE EXCEPTION 'Application allowed after close';
    EXCEPTION WHEN SQLSTATE 'PJD01' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    PERFORM public.manage_campus_drive(drive,4,'reopen',jsonb_build_object('deadline',now()+interval '6 days'));
    BEGIN
        PERFORM public.manage_campus_drive(drive,5,'cancel','{"reason":"  "}');
        RAISE EXCEPTION 'Missing cancellation reason';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.manage_campus_drive(drive,5,'cancel','{"reason":"Hiring paused"}');
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive AND status='drive_cancelled' AND interview_at IS NULL)
        THEN RAISE EXCEPTION 'Cancellation failed to free the slot'; END IF;
    UPDATE public.applications SET status='applied' WHERE job_id=drive;
    IF FOUND THEN RAISE EXCEPTION 'Restarted cancelled application'; END IF;
    BEGIN
        PERFORM public.manage_campus_drive(drive,6,'reopen',jsonb_build_object('deadline',now()+interval '7 days'));
        RAISE EXCEPTION 'Cancelled drive reopened';
    EXCEPTION WHEN SQLSTATE 'PDC01' THEN NULL; END;
    FOREACH person IN ARRAY ARRAY[student,current_setting('qa.s2')::uuid,current_setting('qa.s3')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        IF (SELECT count(*) FROM public.student_notifications WHERE job_id=drive AND kind='drive_update')
            <> (CASE WHEN person=current_setting('qa.s3')::uuid THEN 0 ELSE 5 END)
            THEN RAISE EXCEPTION 'Wrong audience or duplicate notices'; END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF NOT EXISTS (SELECT FROM public.student_campus_drives() WHERE id=drive AND cancellation_reason='Hiring paused')
        THEN RAISE EXCEPTION 'Missing student history'; END IF;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    offer:=public.issue_placement_offer((SELECT id FROM public.applications WHERE job_id=second),12,encode('%PDF-1.4 test'::bytea,'base64'));
    BEGIN
        PERFORM public.manage_campus_drive(second,1,'cancel','{"reason":"Test"}');
        RAISE EXCEPTION 'Cancelled pending offer';
    EXCEPTION WHEN SQLSTATE 'PDC03' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.respond_to_placement_offer(offer,true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.manage_campus_drive(second,1,'cancel','{"reason":"Test"}');
        RAISE EXCEPTION 'Cancelled accepted offer';
    EXCEPTION WHEN SQLSTATE 'PDC03' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.manage_campus_drive(second,1,'close','{}');
        RAISE EXCEPTION 'Revoked recruiter changed drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$drives$;
SELECT 'Drive ownership, changes, receipts, cancellation, interviews and offer protection passed' AS result;
ROLLBACK;
