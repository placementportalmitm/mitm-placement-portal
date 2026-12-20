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
    UPDATE public.students SET resume_url=NULL,current_semester=4,active_backlogs=3,cgpa=5,department='ECE'
        WHERE id=current_setting('qa.s3')::uuid;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s2'),true);
    UPDATE public.students SET current_semester=4 WHERE id=current_setting('qa.s2')::uuid;
    PERFORM set_config('qa.drive',gen_random_uuid()::text,true);
END;
$setup$;

SET LOCAL ROLE anon;
DO $guest$
BEGIN
    BEGIN
        PERFORM public.announcement_report(0);
        RAISE EXCEPTION 'Anonymous report';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $messages$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    other_drive uuid := gen_random_uuid();
    scheduled timestamptz := now()+interval '3 hours';
    first_id uuid := gen_random_uuid();
    stopped uuid := gen_random_uuid();
    report jsonb;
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
    VALUES(student,drive,rules.version,rules.rules);
    PERFORM public.student_alert_device('https://fcm.googleapis.com/fcm/send/announcement-test-only',true);
    FOREACH person IN ARRAY ARRAY[hr,student] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.prepare_announcement(first_id,'A','B','all','{}','{}',NULL,NULL,3);
            ASSERT false,'Non-TPO published';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.announcement_report(0);
            ASSERT false,'Non-TPO read report';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.cancel_announcement(first_id);
            ASSERT false,'Non-TPO cancelled';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    ASSERT public.prepare_announcement(first_id,'A','B','all','{}','{}',NULL,NULL,NULL)=3;
    ASSERT public.prepare_announcement(first_id,'A','B','eligible','{}','{}',drive,NULL,NULL)=2;
    ASSERT public.prepare_announcement(first_id,'A','B','outstanding','{}','{}',drive,NULL,NULL)=1;
    ASSERT public.prepare_announcement(first_id,'A','B','filtered','{CSE,ECE}','{4}',NULL,NULL,NULL)=2;
    ASSERT public.prepare_announcement(first_id,'A','B','eligible','{CSE}','{6}',drive,NULL,NULL)=1;
    ASSERT public.prepare_announcement(first_id,'A','B','filtered','{cse}','{4,6}',NULL,NULL,NULL)=2;
    ASSERT public.announcement_report(0)->>'total'='0';
    BEGIN
        PERFORM public.prepare_announcement(first_id,'A','B','filtered','{}','{}',NULL,NULL,3);
        ASSERT false,'Empty filter broadened';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.prepare_announcement(first_id,'A','B','filtered','{}','{0,9}',NULL,NULL,3);
        ASSERT false,'Invalid semester';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.prepare_announcement(first_id,'A','B','all','{}','{}',NULL,now()-interval '1 day',3);
        ASSERT false,'Invalid schedule';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.prepare_announcement(first_id,'A','B','eligible','{}','{}',drive,now()+interval '3 days',2);
        ASSERT false,'Schedule after deadline';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.prepare_announcement(first_id,'A','B','all','{}','{}',NULL,NULL,2);
        ASSERT false,'Stale preview';
    EXCEPTION WHEN SQLSTATE 'PAN01' THEN NULL; END;
    ASSERT public.prepare_announcement(first_id,'Workshop','Bring ID','filtered','{CSE}','{6}',NULL,NULL,1)=1;
    BEGIN
        PERFORM public.prepare_announcement(first_id,'Workshop','Bring ID','filtered','{CSE}','{6}',NULL,NULL,1);
        ASSERT false,'Duplicate submission';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    ASSERT public.announcement_report(0)#>>'{items,0,unread}'='1';
    -- No other event may account for the wake-up after device registration.
    EXECUTE 'RESET ROLE';
    ASSERT EXISTS(SELECT FROM recruvia_private.push_devices WHERE student_id=student AND pending IS NOT NULL);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claim.sub',second_student::text,true);
    ASSERT NOT EXISTS(SELECT FROM public.student_notifications WHERE announcement_id=first_id);
    UPDATE public.student_notifications SET is_read=true WHERE announcement_id=first_id;
    ASSERT NOT FOUND;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE announcement_id=first_id AND NOT is_read)=1;
    UPDATE public.student_notifications SET is_read=true WHERE announcement_id=first_id;
    ASSERT FOUND;
    BEGIN
        UPDATE public.student_notifications SET announcement_body='Forged' WHERE announcement_id=first_id;
        ASSERT false,'Message changed by student';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    report:=public.announcement_report(0);
    ASSERT report#>>'{items,0,read}'='1' AND report#>>'{items,0,unread}'='0';
    ASSERT report::text NOT LIKE '%'||student::text||'%';
    PERFORM public.prepare_announcement(stopped,'Cancelled','Stop','all','{}','{}',NULL,scheduled,3);
    PERFORM public.cancel_announcement(stopped);
    PERFORM public.prepare_announcement(gen_random_uuid(),'Later','Recheck','eligible','{}','{}',drive,scheduled,2);
    PERFORM public.prepare_announcement(gen_random_uuid(),'Unavailable','Closed','eligible','{}','{}',other_drive,scheduled,2);
    PERFORM public.prepare_announcement(gen_random_uuid(),'Everyone','Update','all','{}','{}',NULL,scheduled,3);
    PERFORM public.change_suspension(second_student,'suspend','Temporary review',NULL,NULL);
    PERFORM public.tpo_manage_drive(other_drive,1,'close','{}');
    BEGIN
        PERFORM recruvia_private.dispatch_announcements();
        ASSERT false,'TPO bypassed scheduler';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$messages$;
RESET ROLE;
DO $offline$
BEGIN
    ASSERT NOT EXISTS(SELECT FROM public.student_notifications WHERE announcement_title IN ('Later','Cancelled','Unavailable','Everyone'));
    UPDATE public.users SET is_active=false WHERE id=current_setting('qa.s3')::uuid;
    UPDATE recruvia_private.announcements SET send_at=now()-interval '1 minute'
        WHERE author_id=current_setting('qa.tpo')::uuid AND state='scheduled';
    ASSERT recruvia_private.dispatch_announcements()=3;
    ASSERT recruvia_private.dispatch_announcements()=0;
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE announcement_title='Everyone')=2;
    ASSERT (SELECT count(*) FROM public.student_notifications WHERE announcement_title='Later')=1;
    ASSERT NOT EXISTS(SELECT FROM public.student_notifications WHERE announcement_title IN ('Cancelled','Unavailable'));
    ASSERT EXISTS(SELECT FROM recruvia_private.announcements WHERE title='Unavailable' AND state='skipped');
    PERFORM public.prepare_announcement(gen_random_uuid(),'Revoked','Stop','all','{}','{}',NULL,now()+interval '1 hour',2);
    UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
    UPDATE recruvia_private.announcements SET send_at=now()-interval '1 minute'
        WHERE author_id=current_setting('qa.tpo')::uuid AND state='scheduled';
    ASSERT recruvia_private.dispatch_announcements()=0;
    ASSERT EXISTS(SELECT FROM recruvia_private.announcements WHERE title='Revoked' AND state='skipped');
END;
$offline$;
SELECT 'Targeting, privacy, scheduling, cancellation, device queue, read counts and duplicate protection passed' AS result;
ROLLBACK;
