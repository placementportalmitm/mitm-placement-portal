-- Staging only. Run after private_drive_bookmarks, with all test records rolled back.
BEGIN;
DO $setup$
DECLARE
    who text;
    account uuid;
BEGIN
    FOREACH who IN ARRAY ARRAY['student','peer','hr','other_hr','tpo'] LOOP
        account := gen_random_uuid();
        PERFORM set_config('qa.' || who, account::text, true);
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES(account,account::text || '@example.invalid',
            jsonb_build_object('role',CASE WHEN who IN ('hr','other_hr') THEN 'hr' ELSE 'student' END));
        IF who = 'tpo' THEN
            UPDATE public.users SET role='tpo', tpo_approved_at=now() WHERE id=account;
        ELSIF who IN ('hr','other_hr') THEN
            INSERT INTO public.recruiters(id,full_name,company_name,designation,company_website)
            VALUES(account,'QA Recruiter','Fixture Company','HR','https://example.org/careers');
        ELSE
            INSERT INTO public.students(id,full_name,usn,department,cgpa,skills_embedding)
            VALUES(account,'Fixture Student',CASE WHEN who='student' THEN '4MH23CS091' ELSE '4MH23CS092' END,
                'CSE',8,array_fill(1::real,ARRAY[3072])::extensions.vector);
        END IF;
    END LOOP;
    PERFORM set_config('qa.drive', gen_random_uuid()::text,true);
    PERFORM set_config('qa.hidden', gen_random_uuid()::text,true);
    -- Synthetic Storage metadata only, rolled back with the QA accounts.
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.student'),true);
    INSERT INTO storage.objects(bucket_id,name,owner_id,metadata)
    SELECT 'student-documents',current_setting('qa.student')||'/'||kind||'/'||current_setting('qa.student')||'.pdf',
           current_setting('qa.student'),'{"size":2048,"mimetype":"application/pdf"}'::jsonb
    FROM unnest(ARRAY['resume','tenth','twelfth','degree']) AS f(kind);
    UPDATE public.students SET current_semester=6,tenth_percentage=90,twelfth_percentage=85,
        resume_url=id::text||'/resume/'||id::text||'.pdf',
        tenth_marks_url=id::text||'/tenth/'||id::text||'.pdf',
        twelfth_marks_url=id::text||'/twelfth/'||id::text||'.pdf',
        degree_marks_url=id::text||'/degree/'||id::text||'.pdf'
    WHERE id=current_setting('qa.student')::uuid;
    -- Check for stale links and invalid file metadata after an otherwise valid save.
    BEGIN
        UPDATE storage.objects SET metadata='{"size":5242881,"mimetype":"application/pdf"}'::jsonb
            WHERE bucket_id='student-documents' AND owner_id=current_setting('qa.student') AND name LIKE '%/tenth/%';
        UPDATE storage.objects SET metadata='{"size":80,"mimetype":"text/plain"}'::jsonb
            WHERE bucket_id='student-documents' AND owner_id=current_setting('qa.student') AND name LIKE '%/twelfth/%';
        UPDATE storage.objects SET owner_id=current_setting('qa.peer')
            WHERE bucket_id='student-documents' AND owner_id=current_setting('qa.student') AND name LIKE '%/degree/%';
        UPDATE storage.objects SET name=name||'.moved'
            WHERE bucket_id='student-documents' AND owner_id=current_setting('qa.student') AND name LIKE '%/resume/%';
        IF public.student_application_gaps() IS DISTINCT FROM ARRAY[
            'Class 10 marks card','Class 12 marks card','Degree marks cards','Résumé'
        ] THEN RAISE EXCEPTION 'Invalid or stale PDFs counted as complete'; END IF;
        RAISE SQLSTATE 'PQA01';
    EXCEPTION WHEN SQLSTATE 'PQA01' THEN NULL; END;
END;
$setup$;

SET LOCAL ROLE anon;
DO $anonymous$
BEGIN
    BEGIN
        PERFORM public.student_application_gaps();
        RAISE EXCEPTION 'Anonymous profile check allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM job_id FROM public.drive_bookmarks;
        RAISE EXCEPTION 'Anonymous bookmark access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM * FROM public.student_campus_drives();
        RAISE EXCEPTION 'Signed-out company lookup';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM id FROM public.jobs;
        RAISE EXCEPTION 'Anonymous drive reads are allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$anonymous$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    policy record;
    hr uuid := current_setting('qa.hr')::uuid;
    student uuid := current_setting('qa.student')::uuid;
    drive uuid := current_setting('qa.drive')::uuid;
    hidden uuid := current_setting('qa.hidden')::uuid;
    score numeric;
    item record;
BEGIN
    SELECT * INTO STRICT policy FROM public.current_placement_rules();
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.tpo'),true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(current_setting('qa.other_hr')::uuid,true);
    PERFORM public.verify_student_academics(student,'4MH23CS091',8,0,'CSE');
    PERFORM public.verify_student_academics(current_setting('qa.peer')::uuid,'4MH23CS092',8,0,'CSE');
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,is_active,location,required_skills,requirement_embedding)
    VALUES(drive,hr,'Example','QA',5,'Mass','{CSE}',now()+interval '1 day',true,'Mysuru','{SQL,React}',array_fill(1::real,ARRAY[3072])::extensions.vector),
          (hidden,hr,'Closed','QA',5,'Mass','{CSE}',now()+interval '1 day',false,null,'{}',null);
    -- A new listing with several days left is distinct from a final-day reminder.
    -- No alerts for the wrong branch, inadequate CGPA, or an incomplete profile.
    INSERT INTO public.jobs(recruiter_id,title,description,ctc_lpa,tier,allowed_departments,min_cgpa,deadline,is_active)
    VALUES (hr,'Good match','QA',6,'Mass','{CSE}',7,now()+interval '3 days',true),
           (hr,'Wrong branch','QA',6,'Mass','{ISE}',7,now()+interval '3 days',true),
           (hr,'Too high','QA',6,'Mass','{CSE}',9,now()+interval '3 days',true);
    IF (SELECT count(*) FROM public.jobs WHERE id IN (drive,hidden)) <> 2 THEN RAISE EXCEPTION 'Owner drive access'; END IF;

    IF EXISTS(SELECT FROM public.student_campus_drives()) THEN RAISE EXCEPTION 'HR can use student directory'; END IF;

    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF NOT EXISTS(SELECT FROM public.student_campus_drives() d WHERE d.id=drive AND d.company_name='Fixture Company'
        AND d.company_website='https://example.org/careers' AND d.title='Example' AND d.description='QA'
        AND d.location='Mysuru' AND d.required_skills=ARRAY['SQL','React'] AND d.ctc_lpa=5 AND d.tier='Mass'
        AND d.allowed_departments=ARRAY['CSE'] AND d.min_cgpa IS NOT NULL AND d.max_backlogs_allowed IS NOT NULL
        AND d.is_active AND d.deadline>now() AND d.application_status IS NULL)
        THEN RAISE EXCEPTION 'Incomplete listing'; END IF;
    IF EXISTS(SELECT FROM public.student_campus_drives() WHERE id=hidden)
        OR EXISTS(SELECT FROM recruvia_private.drive_company(hidden)) THEN RAISE EXCEPTION 'Hidden company disclosed'; END IF;
    IF NOT EXISTS(SELECT FROM public.jobs WHERE id=drive) OR EXISTS(SELECT FROM public.jobs WHERE id=hidden)
        OR EXISTS(SELECT FROM public.recruiters WHERE id=hr) THEN RAISE EXCEPTION 'Student drive visibility'; END IF;
    IF public.student_application_gaps() IS DISTINCT FROM '{}'::text[] THEN
        RAISE EXCEPTION 'A complete profile was blocked';
    END IF;
    IF (SELECT count(*) FROM public.student_notifications WHERE kind='drive') <> 1
        THEN RAISE EXCEPTION 'Drive eligibility mismatch'; END IF;
    IF (SELECT count(*) FROM public.student_notifications WHERE job_id=drive AND kind='deadline' AND NOT is_read) <> 1
        THEN RAISE EXCEPTION 'Missing final-day alert'; END IF;
    IF EXISTS (SELECT FROM public.student_notifications WHERE job_id=hidden) THEN RAISE EXCEPTION 'Closed job alerted'; END IF;
    BEGIN
        UPDATE public.student_notifications SET kind='offer';
        RAISE EXCEPTION 'Forged offer notification';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.student_alert_device('https://example.org/blocked',true);
        RAISE SQLSTATE 'PQA02';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
    -- Saving is personal and does not apply to a drive or grant new visibility.
    INSERT INTO public.drive_bookmarks(job_id) VALUES(drive);
    IF NOT EXISTS (SELECT FROM public.drive_bookmarks WHERE student_id=student AND job_id=drive)
        OR EXISTS (SELECT FROM public.applications WHERE job_id=drive) THEN RAISE EXCEPTION 'Bookmark created an application or missing'; END IF;
    BEGIN
        INSERT INTO public.drive_bookmarks(job_id) VALUES(drive);
        RAISE EXCEPTION 'Duplicate bookmark';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        INSERT INTO public.drive_bookmarks(job_id) VALUES(hidden);
        RAISE EXCEPTION 'Hidden drive bookmarked';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        INSERT INTO public.drive_bookmarks(student_id,job_id) VALUES(current_setting('qa.peer')::uuid,drive);
        RAISE EXCEPTION 'Forged bookmark owner';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    DELETE FROM public.drive_bookmarks WHERE job_id=drive;
    IF NOT FOUND THEN RAISE EXCEPTION 'Owner could not unsave drive'; END IF;
    INSERT INTO public.drive_bookmarks(job_id) VALUES(drive);
    -- Roll back each edit independently so the next case starts complete.
    FOR item IN SELECT * FROM (VALUES
        ('current_semester',NULL,'Current semester'), ('current_semester',9,'Current semester'),
        ('tenth_percentage',NULL,'Class 10 percentage'), ('tenth_percentage',-1,'Class 10 percentage'),
        ('twelfth_percentage',NULL,'Class 12 percentage'), ('twelfth_percentage',101,'Class 12 percentage'),
        ('tenth_marks_url',NULL,'Class 10 marks card'), ('twelfth_marks_url',NULL,'Class 12 marks card'),
        ('degree_marks_url',NULL,'Degree marks cards'), ('resume_url',NULL,'Résumé')
    ) AS examples(field, value, label)
    LOOP
        BEGIN
            EXECUTE format('UPDATE public.students SET %I = %L WHERE id = $1',item.field,item.value) USING student;
            IF public.student_application_gaps() IS DISTINCT FROM ARRAY[item.label] THEN
                RAISE EXCEPTION 'Incorrect checklist for %',item.field;
            END IF;
            INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,drive,policy.version,policy.rules);
            RAISE EXCEPTION 'Incomplete application accepted: %',item.field;
        EXCEPTION
            WHEN SQLSTATE 'PPC01' THEN
                IF item.field NOT IN ('current_semester','resume_url') THEN RAISE; END IF;
            WHEN SQLSTATE 'PJV01' THEN
                IF item.field IN ('current_semester','resume_url') THEN RAISE; END IF;
        END;
    END LOOP;
    BEGIN
        UPDATE public.students SET resume_url=tenth_marks_url WHERE id=student;
        RAISE EXCEPTION 'Wrong document category accepted';
    EXCEPTION WHEN SQLSTATE 'PDC01' THEN NULL; END;
    BEGIN
        UPDATE public.students SET resume_url=current_setting('qa.peer')||'/resume/'||student::text||'.pdf' WHERE id=student;
        RAISE EXCEPTION 'Foreign PDF accepted';
    EXCEPTION WHEN SQLSTATE 'PDC01' THEN NULL; END;
    BEGIN
        UPDATE public.students SET usn=' ' WHERE id=student;
        IF NOT ('Valid USN'=ANY(public.student_application_gaps())) THEN RAISE EXCEPTION 'Blank USN accepted'; END IF;
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,drive,policy.version,policy.rules);
        RAISE EXCEPTION 'Unverified edit accepted';
    EXCEPTION WHEN SQLSTATE 'PJV01' THEN NULL; END;
    UPDATE public.students SET current_semester=8,tenth_percentage=0,twelfth_percentage=100 WHERE id=student;
    IF EXISTS(SELECT FROM public.students WHERE id=student AND academic_verified_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Changed school marks kept the old approval';
    END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    PERFORM public.verify_student_academics(student,'4MH23CS091',8,0,'CSE');
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    -- A complete, verified and eligible student must still accept this drive's current checklist.
    BEGIN
        INSERT INTO public.applications(student_id,job_id) VALUES(student,drive);
        RAISE EXCEPTION 'Application without acknowledgement accepted';
    EXCEPTION WHEN SQLSTATE 'PRA01' THEN NULL; END;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(student,drive,policy.version,policy.rules[1:1]);
        RAISE EXCEPTION 'Partial acknowledgement accepted';
    EXCEPTION WHEN SQLSTATE 'PRA02' THEN NULL; END;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(student,drive,policy.version+1,policy.rules);
        RAISE EXCEPTION 'Wrong policy version accepted';
    EXCEPTION WHEN SQLSTATE 'PRA02' THEN NULL; END;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules,rules_accepted_at)
        VALUES(student,drive,policy.version,policy.rules,now()-interval '1 year');
        RAISE EXCEPTION 'Student could supply the timestamp';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF EXISTS(SELECT FROM public.applications WHERE job_id=drive) OR EXISTS(SELECT FROM public.application_events WHERE student_id=student)
        THEN RAISE EXCEPTION 'Rejected consent created an application or event'; END IF;
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,drive,policy.version,policy.rules) RETURNING match_score INTO score;
    IF NOT EXISTS (SELECT FROM public.applications WHERE student_id=student AND job_id=drive
        AND rules_accepted_at=statement_timestamp() AND rules_version=policy.version AND accepted_rules=policy.rules)
        THEN RAISE EXCEPTION 'Missing or inaccurate rules receipt'; END IF;
    BEGIN
        UPDATE public.applications SET rules_accepted_at=NULL WHERE job_id=drive;
        RAISE EXCEPTION 'Student rewrote the timestamp';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF EXISTS(SELECT FROM public.student_notifications WHERE job_id=drive AND NOT is_read)
        THEN RAISE EXCEPTION 'Application kept a reminder unread'; END IF;
    -- Isolate two approved employers interviewing the same student, then undo
    -- this scenario so the existing application history tests start unchanged.
    DECLARE
        other_hr uuid := current_setting('qa.other_hr')::uuid;
        other_drive uuid := gen_random_uuid();
        first_app uuid;
        second_app uuid;
        start_at timestamptz := date_trunc('minute',now())+interval '3 days';
        next_at timestamptz := start_at+interval '30 minutes';
        slot record;
        pick integer := 0;
    BEGIN
        SELECT id INTO STRICT first_app FROM public.applications WHERE job_id=drive;
        PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
        INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,is_active)
        VALUES(other_drive,other_hr,'Second company','QA',5,'Mass','{CSE}',now()+interval '2 days',true);
        PERFORM set_config('request.jwt.claim.sub',student::text,true);
        BEGIN
            INSERT INTO public.applications(student_id,job_id) VALUES(student,other_drive);
            RAISE EXCEPTION 'Other drive reused previous acceptance';
        EXCEPTION WHEN SQLSTATE 'PRA01' THEN NULL; END;
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,other_drive,policy.version,policy.rules) RETURNING id INTO second_app;
        BEGIN
            PERFORM * FROM public.interview_alternatives(second_app,start_at,next_at);
            RAISE EXCEPTION 'Student could request suggestions';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        PERFORM set_config('request.jwt.claim.sub',hr::text,true);
        BEGIN
            UPDATE public.applications SET accepted_rules='{}' WHERE id=first_app;
            RAISE EXCEPTION 'HR modified rules evidence';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        UPDATE public.applications SET status='interviewing',interview_round='Technical',interview_location='A',
            interview_at=start_at, interview_end_at=next_at WHERE id=first_app;
        IF NOT FOUND THEN RAISE EXCEPTION 'First booking missing'; END IF;
        BEGIN
            UPDATE public.applications SET interview_end_at=NULL WHERE id=first_app;
            RAISE EXCEPTION 'Missing end accepted';
        EXCEPTION WHEN SQLSTATE 'PIT02' THEN NULL; END;
        BEGIN
            UPDATE public.applications SET interview_end_at=start_at WHERE id=first_app;
            RAISE EXCEPTION 'Empty range accepted';
        EXCEPTION WHEN SQLSTATE 'PIT02' THEN NULL; END;
        PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
        BEGIN
            PERFORM * FROM public.interview_alternatives(first_app,start_at,next_at);
            RAISE EXCEPTION 'Wrong employer could request suggestions';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        FOR slot IN SELECT * FROM (VALUES
            (start_at,next_at),(start_at-interval '5 minutes',next_at+interval '10 minutes'),
            (start_at+interval '5 minutes',next_at-interval '5 minutes'),
            (start_at+interval '15 minutes',next_at+interval '15 minutes')
        ) AS cases(begins,ends) LOOP
            BEGIN
                UPDATE public.applications SET status='interviewing',interview_round='HR',interview_location='B',
                    interview_at=slot.begins,interview_end_at=slot.ends WHERE id=second_app;
                RAISE EXCEPTION 'Overlapping interview accepted';
            EXCEPTION WHEN exclusion_violation THEN NULL; END;
        END LOOP;
        FOR slot IN SELECT * FROM public.interview_alternatives(second_app,start_at,next_at) LOOP
            IF slot.slot_start <> next_at + pick*interval '30 minutes' OR slot.slot_end-slot.slot_start<>interval '30 minutes'
                THEN RAISE EXCEPTION 'Invalid alternative time'; END IF;
            pick := pick+1;
        END LOOP;
        IF pick<>3 THEN RAISE EXCEPTION 'Expected three alternatives'; END IF;
        UPDATE public.applications SET status='interviewing',interview_round='HR',interview_location='B',
            interview_at=next_at,interview_end_at=next_at+interval '30 minutes' WHERE id=second_app;
        IF NOT FOUND THEN RAISE EXCEPTION 'Back-to-back slot not saved'; END IF;
        PERFORM set_config('request.jwt.claim.sub',hr::text,true);
        BEGIN
            UPDATE public.applications SET interview_end_at=next_at+interval '1 minute' WHERE id=first_app;
            RAISE EXCEPTION 'Extension over next interview accepted';
        EXCEPTION WHEN exclusion_violation THEN NULL; END;
        UPDATE public.applications SET interview_end_at=next_at-interval '1 minute' WHERE id=first_app;
        PERFORM set_config('request.jwt.claim.sub',student::text,true);
        IF (SELECT count(*) FROM public.student_notifications WHERE kind='interview')<>3 OR
            NOT EXISTS (SELECT FROM public.application_events WHERE application_id=first_app AND kind='rescheduled'
                AND interview_end_at=next_at-interval '1 minute') THEN RAISE EXCEPTION 'Invalid event history after conflict'; END IF;
        PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
        UPDATE public.applications SET interview_at=NULL,interview_end_at=NULL,interview_round=NULL,
            interview_location=NULL WHERE id=second_app;
        PERFORM set_config('request.jwt.claim.sub',hr::text,true);
        UPDATE public.applications SET interview_end_at=next_at+interval '10 minutes' WHERE id=first_app;
        UPDATE public.applications SET status='technical_cleared' WHERE id=first_app;
        IF EXISTS (SELECT FROM public.applications WHERE id=first_app AND (interview_at IS NOT NULL OR interview_end_at IS NOT NULL))
            THEN RAISE EXCEPTION 'Completed interview retained a reservation'; END IF;
        RAISE SQLSTATE 'PQA09';
    EXCEPTION WHEN SQLSTATE 'PQA09' THEN NULL; END;
    IF score IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'Vector scoring failed: %',score; END IF;
    IF (SELECT count(*) FROM public.application_events WHERE student_id=student AND kind='submitted') <> 1
        THEN RAISE EXCEPTION 'No submission event'; END IF;
    BEGIN
        INSERT INTO public.application_events(application_id,student_id,status,kind)
            SELECT id,student,'accepted','stage' FROM public.applications WHERE job_id=drive;
        RAISE EXCEPTION 'Student forged history';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    UPDATE public.applications SET status='interviewing' WHERE job_id=drive;
    IF FOUND THEN RAISE EXCEPTION 'Student changed stage'; END IF;
    -- Completing a new application must not freeze or delete previous applications.
    UPDATE public.students SET skills_embedding=NULL, resume_url=NULL WHERE id=student;
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive AND match_score IS NULL) THEN RAISE EXCEPTION 'Match refresh'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.peer'),true);
    DELETE FROM public.drive_bookmarks WHERE job_id=drive;
    IF FOUND OR EXISTS(SELECT FROM public.drive_bookmarks) THEN RAISE EXCEPTION 'Peer bookmark access'; END IF;
    INSERT INTO public.drive_bookmarks(job_id) VALUES(drive);
    UPDATE public.student_notifications SET is_read=true WHERE student_id=student;
    IF FOUND OR EXISTS(SELECT FROM public.student_notifications) THEN RAISE EXCEPTION 'Peer notification privacy or incomplete profile'; END IF;
    IF EXISTS(SELECT FROM public.application_events WHERE student_id=student) THEN RAISE EXCEPTION 'Peer can read timeline'; END IF;
    IF EXISTS(SELECT FROM public.applications WHERE job_id=drive) OR EXISTS(SELECT FROM public.students WHERE id=student)
        THEN RAISE EXCEPTION 'Peer data exposed'; END IF;

    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.other_hr'),true);
    IF EXISTS(SELECT FROM public.jobs WHERE id=drive) OR EXISTS(SELECT FROM public.applications WHERE job_id=drive)
        OR EXISTS(SELECT FROM public.students WHERE id=student) THEN RAISE EXCEPTION 'Cross-company disclosure'; END IF;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive)
        OR NOT EXISTS(SELECT FROM public.students WHERE id=student)
        OR EXISTS(SELECT FROM public.students WHERE id=current_setting('qa.peer')::uuid) THEN RAISE EXCEPTION 'Applicant scope'; END IF;
    IF EXISTS(SELECT FROM public.drive_bookmarks) THEN RAISE EXCEPTION 'HR can see student bookmarks'; END IF;
    BEGIN
        INSERT INTO public.drive_bookmarks(job_id) VALUES(drive);
        RAISE EXCEPTION 'HR saved a drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF EXISTS(SELECT FROM public.application_events WHERE student_id=student) THEN RAISE EXCEPTION 'Timeline exposed to HR'; END IF;
    BEGIN
        UPDATE public.applications SET status='interviewing',interview_round='Technical',interview_location='Room 2',
            interview_at=now()-interval '1 hour' WHERE job_id=drive;
        RAISE EXCEPTION 'Past appointment allowed';
    EXCEPTION WHEN SQLSTATE 'PIT01' THEN NULL; END;
    UPDATE public.applications SET status='shortlisted' WHERE job_id=drive;
    UPDATE public.applications SET status='interviewing',interview_round='Technical',interview_location='Room 2',
        interview_at=now()+interval '1 day',interview_end_at=now()+interval '1 day 30 minutes' WHERE job_id=drive;
    UPDATE public.applications SET interview_at=now()+interval '2 days',interview_end_at=now()+interval '2 days 30 minutes' WHERE job_id=drive;
    UPDATE public.applications SET interview_location='Room 3' WHERE job_id=drive;
    UPDATE public.applications SET interview_location='Room 3' WHERE job_id=drive;
    UPDATE public.applications SET interview_at=NULL,interview_end_at=NULL,interview_round=NULL,interview_location=NULL WHERE job_id=drive;
    UPDATE public.applications SET status='applied' WHERE job_id=drive;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF (SELECT count(*) FROM public.student_notifications WHERE kind='interview' AND NOT is_read)<>4
        OR (SELECT count(*) FROM public.student_notifications WHERE kind='shortlist')<>1
        THEN RAISE EXCEPTION 'Missing or duplicate interview or shortlist notifications'; END IF;
    UPDATE public.student_notifications SET is_read=true WHERE NOT is_read;
    IF EXISTS(SELECT FROM public.student_notifications WHERE NOT is_read) THEN RAISE EXCEPTION 'Read state not saved'; END IF;
    IF (SELECT array_agg(kind ORDER BY id) FROM public.application_events WHERE student_id=student)
        IS DISTINCT FROM ARRAY['submitted','stage','scheduled','rescheduled','updated','cancelled','stage']
        THEN RAISE EXCEPTION 'Interview history mismatch'; END IF;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.review_recruiter(hr,true);
        RAISE EXCEPTION 'HR self-approval';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        INSERT INTO storage.objects(bucket_id,name) VALUES ('offers','qa-'||drive::text||'.pdf');
        RAISE EXCEPTION 'Retired bucket accepts uploads';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    IF NOT EXISTS(SELECT FROM public.jobs WHERE id=hidden) OR NOT EXISTS(SELECT FROM public.students WHERE id=student)
        THEN RAISE EXCEPTION 'TPO lost oversight'; END IF;
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF EXISTS(SELECT FROM public.jobs WHERE id=drive) OR EXISTS(SELECT FROM public.applications WHERE job_id=drive)
        OR EXISTS(SELECT FROM public.students WHERE id=student) THEN RAISE EXCEPTION 'Revoked HR retains reads'; END IF;
    UPDATE public.applications SET status='rejected' WHERE job_id=drive;
    IF FOUND THEN RAISE EXCEPTION 'Revoked HR retains edits'; END IF;
    BEGIN
        UPDATE public.jobs SET is_active=true WHERE id=hidden;
        RAISE EXCEPTION 'Drive updates must go through the management function';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.manage_campus_drive(hidden,1,'reopen',jsonb_build_object('deadline',now()+interval '1 day'));
        RAISE EXCEPTION 'Revoked HR reopened drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.peer'),true);
    IF EXISTS(SELECT FROM public.student_campus_drives() WHERE id=drive)
        OR EXISTS(SELECT FROM recruvia_private.drive_company(drive)) THEN RAISE EXCEPTION 'Other student can see withdrawn listing'; END IF;
    IF EXISTS(SELECT FROM public.drive_bookmarks) THEN RAISE EXCEPTION 'Bookmark exposed a withdrawn listing'; END IF;
    IF EXISTS(SELECT FROM public.jobs WHERE id=drive) THEN RAISE EXCEPTION 'Unapproved listing'; END IF;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(current_setting('qa.peer')::uuid,drive,policy.version,policy.rules);
        RAISE EXCEPTION 'Applied after revocation';
    EXCEPTION WHEN SQLSTATE 'PJD01' OR SQLSTATE 'PJE01' OR insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF NOT EXISTS(SELECT FROM public.drive_bookmarks WHERE job_id=drive) THEN RAISE EXCEPTION 'Applied drive bookmark lost'; END IF;
    IF NOT EXISTS(SELECT FROM public.student_campus_drives() WHERE id=drive AND application_status='applied'
        AND company_name='Fixture Company') THEN RAISE EXCEPTION 'Company missing from own history'; END IF;
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive) OR NOT EXISTS(SELECT FROM public.jobs WHERE id=drive)
        THEN RAISE EXCEPTION 'Own history missing'; END IF;
END;
$checks$;

RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.student')::uuid;
-- A legacy approval flag without a TPO review must also fail closed.
UPDATE public.recruiters SET is_verified_by_tpo=true,approval_reviewed_at=NULL,approval_reviewed_by=NULL
    WHERE id=current_setting('qa.hr')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.student'),true);
    IF EXISTS(SELECT FROM public.drive_bookmarks) THEN RAISE EXCEPTION 'Inactive bookmark access'; END IF;
    IF EXISTS(SELECT FROM public.student_notifications) THEN RAISE EXCEPTION 'Inactive inbox'; END IF;
    IF EXISTS(SELECT FROM public.application_events) THEN RAISE EXCEPTION 'Inactive student can read timeline'; END IF;
    IF EXISTS(SELECT FROM public.student_campus_drives()) THEN RAISE EXCEPTION 'Inactive student sees listings'; END IF;
    IF EXISTS(SELECT FROM public.students) OR EXISTS(SELECT FROM public.applications) OR EXISTS(SELECT FROM public.jobs)
        THEN RAISE EXCEPTION 'Inactive account retained reads'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.hr'),true);
    IF EXISTS(SELECT FROM public.applications) OR EXISTS(SELECT FROM public.students)
        THEN RAISE EXCEPTION 'Unreviewed HR retained reads'; END IF;
END;
$inactive$;
RESET ROLE;
SELECT 'portal access checks passed' AS result;
ROLLBACK;
