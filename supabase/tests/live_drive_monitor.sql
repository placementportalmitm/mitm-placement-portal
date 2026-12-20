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
        PERFORM public.live_drive_monitor(current_setting('qa.drive')::uuid);
        RAISE EXCEPTION 'Anonymous access to board signal';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $board$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    a uuid; b uuid; other_drive uuid:=gen_random_uuid(); snapshot jsonb;
    rev bigint;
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
    SELECT revision INTO STRICT rev FROM public.recruitment_board_updates WHERE job_id=drive;
    SELECT id INTO STRICT a FROM public.applications WHERE student_id=student AND job_id=drive;
    SELECT id INTO STRICT b FROM public.applications WHERE student_id=current_setting('qa.s2')::uuid AND job_id=drive;
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES(other_drive,hr,'Second drive','SQL',6,'Mass','{CSE}',now()+interval '1 day');
    ASSERT public.live_drive_monitor(other_drive)->'students'='[]';
    ASSERT public.live_drive_monitor(drive)->>'eligible' IS NULL;
    ASSERT public.mark_drive_attendance(drive,a,'checkin','present',0)=1;
    ASSERT (SELECT revision FROM public.recruitment_board_updates WHERE job_id=drive)=rev+1;
    BEGIN
        PERFORM public.mark_drive_attendance(other_drive,a,'checkin','absent',1);
        ASSERT false,'Cross-drive mark';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    FOREACH person IN ARRAY ARRAY[student,other_hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.live_drive_monitor(drive);
            ASSERT false,'Unauthorized monitoring';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.mark_drive_attendance(drive,b,'technical','present',0);
            ASSERT false,'Unauthorized attendance';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM 1 FROM recruvia_private.drive_attendance;
            ASSERT false,'Direct attendance access';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    snapshot:=public.live_drive_monitor(drive);
    ASSERT snapshot->>'total'='2' AND snapshot->>'eligible'='2' AND snapshot->>'eligible_applied'='2';
    ASSERT snapshot#>>'{students,0,attendance,checkin,mark}'='present';
    ASSERT snapshot::text !~ 'interview_url|interview_note|phone_number|remarks|tpo_notes|@example|resume_url|recorded_by|student_id';
    ASSERT public.mark_drive_attendance(drive,b,'checkin','absent',0)=1;
    ASSERT public.mark_drive_attendance(drive,a,'aptitude','present',0)=1;
    ASSERT public.mark_drive_attendance(drive,a,'checkin','unmarked',1)=2;
    BEGIN
        PERFORM public.mark_drive_attendance(drive,a,'checkin','absent',1);
        ASSERT false,'Stale update';
    EXCEPTION WHEN SQLSTATE 'PAT01' THEN NULL; END;
    BEGIN
        PERFORM public.mark_drive_attendance(drive,a,'other','absent',0);
        ASSERT false,'Invalid round';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.mark_drive_attendance(drive,a,'hr','offered',0);
        ASSERT false,'Invalid status';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive AND status<>'applied');
    UPDATE public.applications SET status='shortlisted' WHERE job_id=drive;
    UPDATE public.applications SET status='aptitude_cleared' WHERE id=a;
    UPDATE public.applications SET status='interviewing',interview_round='Technical 1',
        interview_at=now()+interval '3 hours',interview_end_at=now()+interval '4 hours',
        interview_location='Room 101',interviewer_name='Test panel',interview_note='Confidential' WHERE id=a;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    snapshot:=public.live_drive_monitor(drive);
    ASSERT snapshot#>>'{students,0,interview_location}'='Room 101' AND snapshot::text NOT LIKE '%Confidential%';
    ASSERT snapshot#>'{students,0,events}' @> '["shortlisted","aptitude_cleared","interviewing"]'::jsonb;
    ASSERT snapshot#>>'{students,0,attendance,aptitude,mark}'='present';
    ASSERT snapshot#>>'{students,1,attendance,checkin,mark}'='absent';
    ASSERT snapshot#>>'{students,1,stage}'='shortlisted';
    PERFORM public.tpo_manage_drive(drive,1,'assign',jsonb_build_object('recruiter_id',other_hr));
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.mark_drive_attendance(drive,b,'hr','absent',0);
        ASSERT false,'Former owner marked attendance';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    ASSERT public.mark_drive_attendance(drive,b,'hr','present',0)=1;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(other_hr,false);
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    BEGIN
        PERFORM public.live_drive_monitor(drive);
        ASSERT false,'Revoked recruiter';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.tpo_manage_drive(drive,2,'cancel','{"reason":"Cancelled test"}');
    BEGIN
        PERFORM public.mark_drive_attendance(drive,a,'checkin','present',2);
        ASSERT false,'Cancelled drive changed';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    ASSERT public.live_drive_monitor(drive)->>'cancelled'='true';
END;
$board$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    BEGIN
        PERFORM public.live_drive_monitor(current_setting('qa.drive')::uuid);
        ASSERT false,'Inactive officer';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$inactive$;
SELECT 'Drive permissions, attendance, handoff, revisions, events, realtime and privacy passed' AS result;
ROLLBACK;
