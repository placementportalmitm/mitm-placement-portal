-- Staging only. Synthetic identities and document metadata roll back.
BEGIN;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY['hr','other_hr','outside','tpo','s1','s2','s3'] LOOP
        person := gen_random_uuid();
        PERFORM set_config('qa.'||actor,person::text,true);
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES (person,person::text||'@example.invalid',
            jsonb_build_object('role',CASE WHEN actor IN ('hr','other_hr','outside') THEN 'hr' ELSE 'student' END));
        IF actor='tpo' THEN
            UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=person;
        ELSIF actor IN ('hr','other_hr','outside') THEN
            INSERT INTO public.recruiters(id,full_name,company_name,designation)
            VALUES (person,actor,CASE WHEN actor='outside' THEN 'Other Company' ELSE 'Fixture Labs' END,'HR');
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
        PERFORM public.tpo_drive_recruiters();
        ASSERT false, 'Anonymous recruiter access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.tpo_manage_drive(gen_random_uuid(),0,'create','{}');
        ASSERT false, 'Anonymous publication';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    drive uuid:=current_setting('qa.drive')::uuid;
    hr uuid:=current_setting('qa.hr')::uuid;
    other_hr uuid:=current_setting('qa.other_hr')::uuid;
    outside_hr uuid:=current_setting('qa.outside')::uuid;
    tpo uuid:=current_setting('qa.tpo')::uuid;
    student uuid:=current_setting('qa.s1')::uuid;
    other_student uuid:=current_setting('qa.s2')::uuid;
    actor uuid;
    result jsonb;
    payload jsonb;
    rules record;
    history jsonb;
    overlap uuid:=gen_random_uuid();
    slot timestamptz:=now()+interval '1 day';
    letter uuid;
BEGIN
    payload:=jsonb_build_object('recruiter_id',hr,'title','Analyst','description','Write SQL','location','Mysuru',
        'ctc_lpa',8,'tier','Core','min_cgpa',8,'max_backlogs_allowed',0,'allowed_departments',ARRAY['CSE'],
        'required_skills',ARRAY['SQL'],'deadline',now()+interval '4 days');
    FOREACH actor IN ARRAY ARRAY[student,hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        BEGIN
            PERFORM public.tpo_manage_drive(drive,0,'create',payload);
            ASSERT false,'Non-TPO created drive';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.tpo_drive_history(drive);
            ASSERT false,'Non-TPO read history';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM recruvia_private.apply_drive_change(drive,0,'create',payload,true);
            ASSERT false,'Internal routine exposed';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    ASSERT public.tpo_drive_recruiters()='[]';
    BEGIN
        PERFORM public.tpo_manage_drive(drive,0,'create',payload);
        ASSERT false,'Unapproved owner';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(other_hr,true);
    PERFORM public.review_recruiter(outside_hr,true);
    PERFORM set_config('request.jwt.claim.sub',outside_hr::text,true);
    BEGIN
        UPDATE public.recruiters SET company_name='Fixture Labs' WHERE id=outside_hr;
        ASSERT false,'Approved HR relabelled their company';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    ASSERT jsonb_array_length(public.tpo_drive_recruiters())=3;
    PERFORM public.verify_student_academics(student,'4MH23CS081',8,0,'CSE');
    PERFORM public.verify_student_academics(other_student,'4MH23CS082',8,0,'CSE');
    BEGIN
        INSERT INTO public.jobs(recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
        VALUES(hr,'Direct','QA',5,'Core','{CSE}',now()+interval '2 days');
        ASSERT false, 'TPO bypassed creation validation';
    EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'PHR01' THEN NULL; END;
    FOREACH result IN ARRAY ARRAY['{"min_cgpa":11}'::jsonb,'{"required_skills":[]}'::jsonb,'{"allowed_departments":[]}'::jsonb,
        '{"revision":10}'::jsonb,'{"deadline":"2020-01-01T00:00:00Z"}'::jsonb,'{"max_backlogs_allowed":-1}'::jsonb] LOOP
        BEGIN
            PERFORM public.tpo_manage_drive(drive,0,'create',payload||result);
            ASSERT false, 'Invalid details';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END LOOP;
    result:=public.tpo_manage_drive(drive,0,'create',payload);
    ASSERT result->>'notified'='2' AND result->>'revision'='1' AND (result->>'id')::uuid=drive;
    ASSERT public.tpo_drive_history(drive)#>>'{0,actor_role}'='tpo';

    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT recruvia_private.approved_drive_owner(drive);
    BEGIN
        PERFORM public.manage_campus_drive(drive,1,'assign',jsonb_build_object('recruiter_id',other_hr));
        ASSERT false,'HR transferred a drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM public.manage_campus_drive(drive,1,'edit','{"location":"Remote"}');
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.tpo_manage_drive(drive,1,'close','{}');
        ASSERT false,'Stale edit';
    EXCEPTION WHEN SQLSTATE 'PDC02' THEN NULL; END;
    BEGIN
        PERFORM public.tpo_manage_drive(drive,2,'assign',jsonb_build_object('recruiter_id',outside_hr));
        ASSERT false,'Cross-company assignment';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.review_recruiter(other_hr,false);
    BEGIN
        PERFORM public.tpo_manage_drive(drive,2,'assign',jsonb_build_object('recruiter_id',other_hr));
        ASSERT false,'Revoked assignment';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.review_recruiter(other_hr,true);
    PERFORM public.tpo_manage_drive(overlap,0,'create',payload||jsonb_build_object('recruiter_id',other_hr));
    FOREACH actor IN ARRAY ARRAY[student,other_student] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(actor,CASE WHEN actor=student THEN drive ELSE overlap END,rules.version,rules.rules);
        PERFORM set_config('request.jwt.claim.sub',(CASE WHEN actor=student THEN hr ELSE other_hr END)::text,true);
        UPDATE public.applications SET status='interviewing',interview_at=slot,interview_end_at=slot+interval '30 minutes',
            interview_round='Panel',interviewer_name='Panel A',interview_location='Hall' WHERE student_id=actor;
        ASSERT FOUND;
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.tpo_manage_drive(drive,2,'assign',jsonb_build_object('recruiter_id',other_hr));
        ASSERT false,'Conflicting handoff';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    ASSERT jsonb_array_length(public.tpo_drive_history(drive))=2;
    PERFORM public.tpo_manage_drive(overlap,1,'cancel','{"reason":"Duplicate drive"}');
    PERFORM public.review_recruiter(hr,false);
    BEGIN
        PERFORM public.tpo_manage_drive(drive,2,'extend',jsonb_build_object('deadline',now()+interval '10 days'));
        ASSERT false,'Revoked owner extended';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    result:=public.tpo_manage_drive(drive,2,'assign',jsonb_build_object('recruiter_id',other_hr));
    ASSERT result->>'revision'='3' AND result->>'notified'='2';
    PERFORM public.review_recruiter(hr,true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT NOT recruvia_private.approved_drive_owner(drive);
    BEGIN
        PERFORM public.manage_campus_drive(drive,3,'close','{}');
        ASSERT false,'Old owner changed drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    ASSERT recruvia_private.approved_drive_owner(drive);
    ASSERT EXISTS(SELECT FROM public.applications WHERE job_id=drive AND interview_owner=other_hr AND interview_at=slot);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.tpo_manage_drive(drive,3,'edit','{"min_cgpa":9,"max_backlogs_allowed":1,"required_skills":["SQL","React"]}');
    PERFORM public.tpo_manage_drive(drive,4,'extend',jsonb_build_object('deadline',now()+interval '6 days'));
    PERFORM public.tpo_manage_drive(drive,5,'close','{}');
    PERFORM public.tpo_manage_drive(drive,6,'reopen',jsonb_build_object('deadline',now()+interval '7 days'));
    history:=public.tpo_drive_history(drive);
    ASSERT jsonb_array_length(history)=7 AND history#>>'{0,action}'='reopen' AND history#>>'{5,actor_role}'='hr';
    ASSERT (history#>>'{3,changes,min_cgpa,after}')::numeric=9 AND history#>>'{4,changes,recruiter,before,name}'='hr';
    ASSERT history::text NOT LIKE '%requirement_embedding%';
    BEGIN
        DELETE FROM recruvia_private.drive_changes WHERE job_id=drive;
        ASSERT false,'TPO modified audit records';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    SELECT public.issue_placement_offer(id,8,encode('%PDF-1.4 test'::bytea,'base64'),now()+interval '3 days')
    INTO STRICT letter FROM public.applications WHERE job_id=drive;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.tpo_manage_drive(drive,7,'cancel','{"reason":"Cannot cancel"}');
        ASSERT false,'Cancelled pending offer';
    EXCEPTION WHEN SQLSTATE 'PDC03' THEN NULL; END;
END;
$checks$;
RESET ROLE;
DO $receipts$
BEGIN
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE job_id=current_setting('qa.drive')::uuid
        AND kind='drive_update' AND student_id=current_setting('qa.s1')::uuid)=6;
    ASSERT NOT EXISTS(SELECT FROM public.student_notifications WHERE student_id=current_setting('qa.s3')::uuid);
END;
$receipts$;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    BEGIN
        PERFORM public.tpo_manage_drive(current_setting('qa.drive')::uuid,7,'close','{}');
        ASSERT false,'Inactive TPO access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$inactive$;
SELECT 'TPO publication, validation, assignment, calendar locks, history, notices and offer protection passed' AS result;
ROLLBACK;
