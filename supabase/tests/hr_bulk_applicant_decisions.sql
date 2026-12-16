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
        PERFORM public.bulk_decide_applications(current_setting('qa.drive')::uuid,'shortlisted','[]');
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
    stale jsonb;
    bad jsonb;
    choice text;
    offered_id uuid;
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
    SELECT jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)) INTO pair
    FROM public.applications WHERE job_id=drive AND student_id<>applicants[3];
    SELECT jsonb_build_object('id',id,'updated_at',updated_at) INTO STRICT other
    FROM public.applications WHERE job_id=second_drive AND student_id=applicants[1];
    FOREACH person IN ARRAY ARRAY[applicants[1],tpo,current_setting('qa.other_hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.bulk_decide_applications(drive,'shortlisted',pair);
            RAISE EXCEPTION 'Wrong actor accepted';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.bulk_decide_applications(drive,'shortlisted',pair);
        RAISE EXCEPTION 'Revoked recruiter accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);

    FOREACH choice IN ARRAY ARRAY['offered','accepted','applied',NULL] LOOP
        BEGIN
            PERFORM public.bulk_decide_applications(drive,choice,pair);
            RAISE EXCEPTION 'Unexpected decision accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END LOOP;
    BEGIN
        PERFORM public.bulk_decide_applications(drive,'shortlisted','[]');
        RAISE EXCEPTION 'Empty batch';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    FOREACH bad IN ARRAY ARRAY[pair||other, pair||(pair->0), pair||'{}'::jsonb,
        jsonb_set(pair,'{0,updated_at}',to_jsonb(now()-interval '1 day'))] LOOP
        BEGIN
            PERFORM public.bulk_decide_applications(drive,'shortlisted',bad);
            RAISE EXCEPTION 'Wrong drive, duplicate, incomplete or stale batch accepted';
        EXCEPTION WHEN SQLSTATE 'PBK01' THEN NULL; END;
    END LOOP;
    IF EXISTS(SELECT FROM public.applications WHERE job_id=drive AND status<>'applied')
        THEN RAISE EXCEPTION 'Partial update'; END IF;
    IF public.bulk_decide_applications(drive,'shortlisted',pair)<>2 THEN RAISE EXCEPTION 'Shortlist count'; END IF;
    stale := pair;
    UPDATE public.applications SET status='interviewing',interview_round='Technical',interview_location='Lab',
        interview_at=now()+interval '2 days',interview_end_at=now()+interval '2 days 30 minutes'
    WHERE job_id=drive AND student_id=applicants[1];
    SELECT jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)) INTO pair
    FROM public.applications WHERE job_id=drive AND student_id<>applicants[3];
    BEGIN
        PERFORM public.bulk_decide_applications(drive,'rejected',stale);
        RAISE EXCEPTION 'Stale decision';
    EXCEPTION WHEN SQLSTATE 'PBK01' THEN NULL; END;
    BEGIN
        PERFORM public.bulk_decide_applications(drive,'shortlisted',pair);
        RAISE EXCEPTION 'Stage regression';
    EXCEPTION WHEN SQLSTATE 'PBK01' THEN NULL; END;
    SELECT id INTO STRICT offered_id FROM public.applications WHERE job_id=drive AND student_id=applicants[3];
    PERFORM public.issue_placement_offer(offered_id,6,encode('%PDF-1.4 fixture'::bytea,'base64'));
    SELECT jsonb_build_object('id',id,'updated_at',updated_at) INTO STRICT other FROM public.applications WHERE id=offered_id;
    BEGIN
        PERFORM public.bulk_decide_applications(drive,'rejected',pair||other);
        RAISE EXCEPTION 'Rejected a pending offer';
    EXCEPTION WHEN SQLSTATE 'PBK01' THEN NULL; END;
    IF public.bulk_decide_applications(drive,'rejected',pair)<>2
        THEN RAISE EXCEPTION 'Reject count'; END IF;
    IF (SELECT count(*) FROM public.applications WHERE job_id=drive AND status='rejected' AND interview_at IS NULL)<>2
        OR (SELECT count(*) FROM public.applications WHERE job_id=second_drive AND status='applied')<>3
        OR NOT EXISTS (SELECT FROM public.applications WHERE id=offered_id AND status='offered')
        THEN RAISE EXCEPTION 'Unexpected collateral changes'; END IF;
END;
$checks$;
RESET ROLE;
DO $events$
BEGIN
    IF (SELECT count(*) FROM public.student_notifications WHERE job_id=current_setting('qa.drive')::uuid
        AND stage IN ('shortlisted','rejected'))<>4 OR
       (SELECT count(*) FROM public.application_events e JOIN public.applications a ON a.id=e.application_id
        WHERE a.job_id=current_setting('qa.drive')::uuid AND e.status IN ('shortlisted','rejected'))<>4
        THEN RAISE EXCEPTION 'Missing or duplicated notifications or timeline events'; END IF;
END;
$events$;
SELECT 'Bulk decisions, stale batches, roles, offers, schedule and notifications passed' AS result;
ROLLBACK;
