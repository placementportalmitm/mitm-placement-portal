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
        PERFORM public.suspension_history(current_setting('qa.s1')::uuid);
        RAISE EXCEPTION 'Anonymous access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $discipline$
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
    records jsonb;
    ticket uuid;
    app uuid;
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
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    SELECT * INTO STRICT rules FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
    VALUES(student,drive,rules.version,rules.rules) RETURNING id INTO app;

    FOREACH person IN ARRAY ARRAY[student,second_student,hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.change_suspension(student,'suspend','Not allowed',NULL,NULL);
            ASSERT false,'Non-TPO changed a suspension';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.suspension_history(student);
            ASSERT false,'Non-TPO read disciplinary records';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            UPDATE public.students SET is_blacklisted=false WHERE id=student;
            ASSERT false,'Direct restriction write';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    ASSERT public.suspension_history(student)='[]';
    BEGIN
        PERFORM public.set_student_restriction(student,true,NULL,NULL);
        ASSERT false,'Old toggle still available';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.change_suspension(student,'suspend',E' \t\n',NULL,NULL);
        ASSERT false,'Empty reason';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.change_suspension(student,'suspend',repeat('x',501),NULL,NULL);
        ASSERT false,'Excessive reason';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.change_suspension(student,'suspend','Late',now()-interval '1 day',NULL);
        ASSERT false,'Past deadline';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    records:=public.change_suspension(student,'suspend',' Missed scheduled round ',NULL,NULL);
    ticket:=(records#>>'{0,id}')::uuid;
    ASSERT ticket IS NOT NULL AND records#>>'{0,reason}'='Missed scheduled round' AND records#>>'{0,expires_at}' IS NULL;
    ASSERT public.tpo_eligibility_roster(other_drive)::text LIKE '%Placement restriction%';
    BEGIN
        DELETE FROM recruvia_private.placement_suspensions;
        ASSERT false,'Direct delete';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.change_suspension(student,'suspend','Duplicate',NULL,ticket);
        ASSERT false,'Second suspension';
    EXCEPTION WHEN SQLSTATE 'PSU02' THEN NULL; END;
    BEGIN
        PERFORM public.set_student_restriction(student,NULL,true,'Core');
        ASSERT false,'Manual placement during suspension';
    EXCEPTION WHEN SQLSTATE 'PSU01' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    ASSERT public.my_placement_suspension()->>'reason'='Missed scheduled round';
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE kind='placement' AND job_id IS NULL)=1;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(student,other_drive,rules.version,rules.rules);
        ASSERT false,'Suspended student applied';
    EXCEPTION WHEN SQLSTATE 'PSU01' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',second_student::text,true);
    ASSERT public.my_placement_suspension() IS NULL;
    ASSERT NOT EXISTS (SELECT FROM public.student_notifications WHERE kind='placement');
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT NOT EXISTS (SELECT FROM public.student_notifications WHERE kind='placement');
    ASSERT public.preview_final_selection(drive,1,ARRAY['4MH23CS081'])#>>'{0,problem}' IS NOT NULL;
    BEGIN
        PERFORM public.issue_placement_offer(app,9,pdf,expires);
        ASSERT false,'Offer issued under suspension';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE '%unrestricted%'; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.set_student_restriction(student,false,NULL,NULL);
        ASSERT false,'Unaudited restore';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    records:=public.change_suspension(student,'restore','Appeal accepted',NULL,ticket);
    ASSERT records#>>'{0,resolution}'='restored' AND records#>>'{0,resolution_reason}'='Appeal accepted';
    records:=public.change_suspension(student,'suspend','Temporary review',expires,ticket);
    BEGIN
        PERFORM public.change_suspension(student,'restore','Stale decision',NULL,ticket);
        ASSERT false,'Restored the wrong case';
    EXCEPTION WHEN SQLSTATE 'PSU02' THEN NULL; END;
    PERFORM public.change_suspension(second_student,'suspend','Second case',expires,NULL);
END;
$discipline$;

-- Move only these transaction-local fixtures past their deadlines.
RESET ROLE;
UPDATE recruvia_private.placement_suspensions SET started_at=now()-interval '1 minute',expires_at=now()-interval '1 second'
WHERE student_id IN (current_setting('qa.s1')::uuid,current_setting('qa.s2')::uuid) AND ended_at IS NULL;
SET LOCAL ROLE authenticated;
DO $expiry$
DECLARE
    student uuid:=current_setting('qa.s1')::uuid;
    other_student uuid:=current_setting('qa.s2')::uuid;
    hr uuid:=current_setting('qa.hr')::uuid;
    tpo uuid:=current_setting('qa.tpo')::uuid;
    drive uuid:=current_setting('qa.drive')::uuid;
    rules record;
    records jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    ASSERT public.tpo_eligibility_roster(drive)::text NOT LIKE '%Placement restriction%';
    PERFORM set_config('request.jwt.claim.sub',other_student::text,true);
    SELECT * INTO STRICT rules FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
    VALUES(other_student,drive,rules.version,rules.rules);
    ASSERT public.my_placement_suspension() IS NULL;
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE kind='placement' AND event_kind='expired')=1;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT public.preview_final_selection(drive,1,ARRAY['4MH23CS081'])#>>'{0,problem}' IS NULL;
    PERFORM public.issue_placement_offer((SELECT id FROM public.applications WHERE student_id=student AND job_id=drive),
        9,encode('%PDF-1.4 sample'::bytea,'base64'),now()+interval '1 day');
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    records:=public.suspension_history(student);
    ASSERT jsonb_array_length(records)=2 AND records::text LIKE '%expired%';
    records:=public.change_suspension(student,'suspend','Review',NULL,(records#>>'{0,id}')::uuid);
    PERFORM public.change_suspension(student,'restore','Cleared',NULL,(records#>>'{0,id}')::uuid);
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    ASSERT (SELECT has_pending_offer AND NOT is_blacklisted FROM public.students WHERE id=student);
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE kind='placement')=6;
END;
$expiry$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    BEGIN
        PERFORM public.change_suspension(current_setting('qa.s3')::uuid,'suspend','Unauthorised',NULL,NULL);
        ASSERT false,'Inactive TPO';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$inactive$;
SELECT 'Suspension permissions, expiry, history, notifications, applications and offer locks passed' AS result;
ROLLBACK;
