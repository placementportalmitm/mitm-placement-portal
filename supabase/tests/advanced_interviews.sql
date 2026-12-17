-- Staging regression. All users, document metadata and decisions roll back.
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
        PERFORM public.schedule_drive_interviews(NULL,'[]',now(),30,0,'QA','Panel','Lab',NULL,NULL);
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
    pair jsonb;
    other jsonb;
    starts timestamptz := date_trunc('minute',now()) + interval '20 minutes';
    candidate uuid;
    alternatives integer;
    bad jsonb;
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
    FOREACH person IN ARRAY applicants LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,rules.version,rules.rules),(person,second_drive,rules.version,rules.rules);
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    SELECT jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) ORDER BY student_id) INTO pair
    FROM public.applications WHERE job_id=drive AND student_id<>applicants[3];
    SELECT jsonb_build_object('id',id,'updated_at',updated_at) INTO STRICT other
    FROM public.applications WHERE job_id=second_drive AND student_id=applicants[1];
    SELECT id INTO STRICT candidate FROM public.applications WHERE job_id=drive AND student_id=applicants[3];
    FOREACH person IN ARRAY ARRAY[applicants[1],tpo,current_setting('qa.other_hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.schedule_drive_interviews(drive,pair,starts,15,5,'QA','Panel','Lab',NULL,NULL);
            RAISE EXCEPTION 'Non-owner scheduled';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM recruvia_private.send_interview_reminders();
            RAISE EXCEPTION 'Reminder job exposed';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    FOREACH bad IN ARRAY ARRAY[pair||other,pair||(pair->0),jsonb_set(pair,'{1,updated_at}',to_jsonb(now()-interval '1 day'))] LOOP
        BEGIN
            PERFORM public.schedule_drive_interviews(drive,bad,starts,15,5,'QA','Panel','Lab',NULL,NULL);
            RAISE EXCEPTION 'Stale, duplicate or foreign selection accepted';
        EXCEPTION WHEN SQLSTATE 'PBK01' THEN NULL; END;
    END LOOP;
    BEGIN
        PERFORM public.schedule_drive_interviews(drive,pair,starts,15,5,'QA','Panel','Lab','javascript:alert(1)',NULL);
        RAISE EXCEPTION 'Unsafe link accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    -- A conflict on the second slot must not leave the first student booked.
    UPDATE public.applications SET status='interviewing',interviewer_name='Panel',
        interview_round='QA',interview_at=starts+interval '20 minutes',
        interview_end_at=starts+interval '35 minutes',interview_location='Lab' WHERE id=candidate;
    BEGIN
        PERFORM public.schedule_drive_interviews(drive,pair,starts,15,5,'QA',' panel ','Lab',NULL,NULL);
        RAISE EXCEPTION 'Overlapping interviewer';
    EXCEPTION WHEN exclusion_violation THEN NULL; END;
    IF EXISTS (SELECT FROM public.applications WHERE job_id=drive AND id<>candidate AND interview_at IS NOT NULL)
        THEN RAISE EXCEPTION 'Partial booking'; END IF;
    SELECT count(*) INTO alternatives FROM public.interview_alternatives(
        (pair->0->>'id')::uuid,starts+interval '20 minutes',starts+interval '35 minutes','Panel')
        WHERE slot_start>=starts+interval '35 minutes';
    IF alternatives<>3 THEN RAISE EXCEPTION 'Panel conflict alternatives'; END IF;
    UPDATE public.applications SET status='shortlisted' WHERE id=candidate;
    IF public.schedule_drive_interviews(drive,pair,starts,15,5,'Technical','Panel',NULL,'https://example.org/room','Prepare')<>2
        THEN RAISE EXCEPTION 'Batch failed'; END IF;
    IF NOT EXISTS(SELECT FROM public.applications WHERE id=(pair->1->>'id')::uuid
        AND interview_at=starts+interval '20 minutes' AND interview_end_at=starts+interval '35 minutes'
        AND interview_url='https://example.org/room' AND interviewer_name='Panel' AND interview_location='Online')
        THEN RAISE EXCEPTION 'Order or slot details'; END IF;
    BEGIN
        PERFORM public.schedule_drive_interviews(second_drive,jsonb_build_array(other),starts,45,0,'HR','Other','Lab',NULL,NULL);
        RAISE EXCEPTION 'Student overlap';
    EXCEPTION WHEN exclusion_violation THEN NULL; END;
    UPDATE public.applications SET interview_at=now()+interval '3 hours',interview_end_at=now()+interval '4 hours'
        WHERE id=(pair->1->>'id')::uuid;
    PERFORM set_config('request.jwt.claim.sub',applicants[1]::text,true);
    IF (SELECT count(*) FROM public.applications WHERE interview_url IS NOT NULL)<>1
        OR NOT EXISTS(SELECT FROM public.application_events WHERE interviewer_name='Panel')
        THEN RAISE EXCEPTION 'Student schedule visibility'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.other_hr'),true);
    IF EXISTS (SELECT FROM public.applications WHERE job_id=drive) THEN RAISE EXCEPTION 'Other HR saw meeting'; END IF;
END;
$checks$;
RESET ROLE;
SELECT recruvia_private.send_interview_reminders();
SELECT recruvia_private.send_interview_reminders();
DO $reminders$
DECLARE drive uuid := current_setting('qa.drive')::uuid;
BEGIN
    IF (SELECT count(*) FROM public.student_notifications WHERE job_id=drive AND event_kind='reminder_hour')<>1
       OR (SELECT count(*) FROM public.student_notifications WHERE job_id=drive AND event_kind='reminder_day')<>1
       THEN RAISE EXCEPTION 'Duplicate or missing reminder'; END IF;
    UPDATE public.applications SET status='rejected' WHERE job_id=drive AND interview_at IS NOT NULL;
    PERFORM recruvia_private.send_interview_reminders();
    IF EXISTS (SELECT FROM public.applications WHERE job_id=drive AND (interview_url IS NOT NULL OR interviewer_name IS NOT NULL))
       OR EXISTS (SELECT FROM public.student_notifications WHERE job_id=drive AND event_kind IN ('reminder_day','reminder_hour'))
       THEN RAISE EXCEPTION 'Obsolete meeting or reminder'; END IF;
END;
$reminders$;
SELECT 'Batch, privacy, clashes, suggestions, links, reminders and cancellation passed' AS result;
ROLLBACK;
