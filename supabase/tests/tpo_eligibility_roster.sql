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
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s3'),true);
    UPDATE public.students SET resume_url=NULL,active_backlogs=3,cgpa=5,department='ECE'
        WHERE id=current_setting('qa.s3')::uuid;
    PERFORM set_config('qa.drive',gen_random_uuid()::text,true);
END;
$setup$;

SET LOCAL ROLE anon;
DO $guest$
BEGIN
    BEGIN
        PERFORM public.tpo_eligibility_roster(current_setting('qa.drive')::uuid);
        RAISE EXCEPTION 'Anonymous roster';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $roster$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    other_drive uuid := gen_random_uuid();
    expires timestamptz := now()+interval '3 days';
    pdf text := encode('%PDF-1.4 fixture'::bytea,'base64');
    roster jsonb;
    offer_id uuid;
    blocked jsonb;
    second_student uuid := current_setting('qa.s2')::uuid;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(other_hr,true);
    FOR i IN 1..2 LOOP
        PERFORM public.verify_student_academics(current_setting('qa.s'||i)::uuid,'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,min_cgpa,max_backlogs_allowed)
    VALUES (drive,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '1 day',8,0),
           (other_drive,hr,'Engineer','SQL',9,'Dream','{CSE}',now()+interval '2 days',7,1);
    FOREACH person IN ARRAY ARRAY[student] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,rules.version,rules.rules);
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,other_drive,rules.version,rules.rules);
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);

    FOREACH person IN ARRAY ARRAY[hr,student] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.tpo_eligibility_roster(drive);
            ASSERT false, 'Non-TPO viewed roster';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    roster := public.tpo_eligibility_roster(drive);
    ASSERT roster->'counts'='{"total":3,"eligible":2,"ineligible":1,"applied":1,"eligible_applied":1,"outstanding":1}'::jsonb,
        'Unexpected counts ' || (roster->'counts')::text;
    ASSERT roster#>>'{drive,state}'='Open';
    ASSERT roster::text !~ 'student-documents|resume_url|marks_url|@example|student_id|[.]pdf|interview_note';
    SELECT r INTO STRICT blocked FROM jsonb_array_elements(roster->'students') r WHERE r->>'usn'='4MH23CS083';
    ASSERT blocked->'reasons' @> '["Missing or invalid Résumé","Academics awaiting verification","Branch not eligible","Backlogs exceed 0"]'::jsonb
        AND (blocked->'reasons')::text LIKE '%CGPA below 8%', 'Missing rejection reasons ' || (blocked->'reasons')::text;
    -- Missing mandatory résumé is sufficient on its own to block both views.
    PERFORM set_config('request.jwt.claim.sub',second_student::text,true);
    UPDATE public.students SET resume_url=NULL WHERE id=second_student;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(second_student,drive,rules.version,rules.rules);
        ASSERT false, 'Incomplete student applied';
    EXCEPTION WHEN SQLSTATE 'PPC01' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    roster := public.tpo_eligibility_roster(drive);
    ASSERT roster#>>'{counts,outstanding}'='0';
    PERFORM set_config('request.jwt.claim.sub',second_student::text,true);
    UPDATE public.students SET resume_url=id||'/resume/'||id||'.pdf' WHERE id=second_student;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.change_suspension(second_student,'suspend','Attendance review',NULL,NULL);
    roster := public.tpo_eligibility_roster(drive);
    ASSERT roster#>>'{counts,outstanding}'='0' AND roster::text LIKE '%Placement restriction%';
    PERFORM public.change_suspension(second_student,'restore','Review complete',NULL,
        (public.suspension_history(second_student)#>>'{0,id}')::uuid);

    -- An offer for another job changes today's qualification without erasing an application.
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    SELECT public.issue_placement_offer(id,9,pdf,expires) INTO STRICT offer_id FROM public.applications
        WHERE student_id=student AND job_id=other_drive;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    roster := public.tpo_eligibility_roster(drive);
    ASSERT roster->'counts'='{"total":3,"eligible":1,"ineligible":2,"applied":1,"eligible_applied":0,"outstanding":1}'::jsonb;
    ASSERT roster::text LIKE '%Pending offer%';
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.respond_to_placement_offer(offer_id,true);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    ASSERT public.tpo_eligibility_roster(drive)::text LIKE '%Already placed%';
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    PERFORM public.manage_campus_drive(drive,1,'close','{}');
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    roster := public.tpo_eligibility_roster(drive);
    ASSERT roster#>>'{drive,state}'='Closed' AND roster#>>'{counts,applied}'='1';
END;
$roster$;

RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.s2')::uuid;
DO $check_student$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    ASSERT public.tpo_eligibility_roster(current_setting('qa.drive')::uuid)::text LIKE '%Inactive student account%';
END;
$check_student$;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    BEGIN
        PERFORM public.tpo_eligibility_roster(current_setting('qa.drive')::uuid);
        ASSERT false, 'Inactive TPO still has access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$inactive$;
SELECT 'TPO roster permissions, qualification reasons, counts, drive closure and offer locks passed' AS result;
ROLLBACK;
