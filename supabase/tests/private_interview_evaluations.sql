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
        PERFORM public.read_interview_evaluations(gen_random_uuid());
        RAISE EXCEPTION 'Anonymous access to feedback';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $evaluations$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    app uuid;
    second_app uuid;
    before_app jsonb;
    saved jsonb;
    before_events int;
    before_inbox int;
    board_version bigint;
    bad record;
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
    SELECT id INTO STRICT app FROM public.applications WHERE job_id=drive AND student_id=student;
    SELECT id INTO STRICT second_app FROM public.applications WHERE job_id=drive AND student_id<>student;
    UPDATE public.applications SET status='interviewing',interview_round='Technical 1',
        interview_at=now()+interval '1 hour',interview_end_at=now()+interval '90 minutes',
        interview_location='Lab',interviewer_name='Panel',interview_note='Bring ID' WHERE id=app;
    UPDATE public.applications SET status='technical_cleared' WHERE id=app;
    SELECT to_jsonb(a) INTO before_app FROM public.applications a WHERE id=app;
    SELECT revision INTO board_version FROM public.recruitment_board_updates WHERE job_id=drive;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    SELECT count(*) INTO before_events FROM public.application_events WHERE application_id=app;
    SELECT count(*) INTO before_inbox FROM public.student_notifications WHERE job_id=drive;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);

    FOR bad IN SELECT * FROM (VALUES
        ('',1,1,'hold',''),('Round',0,2,'hold',''),('Round',2.5,4,'advance',''),
        ('Round',1,6,'hold',''),('Round',1,1,'invalid',''),('Round',3,4,'hold',repeat('x',2001))
    ) AS t(label,tech,comm,rec,note) LOOP
        BEGIN
            PERFORM public.save_interview_evaluation(app,bad.label,bad.tech,bad.comm,bad.rec,bad.note,0);
            RAISE EXCEPTION 'Invalid evaluation accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END LOOP;
    PERFORM public.save_interview_evaluation(app,' Technical   1 ',4,3,'hold','private feedback',0);
    PERFORM public.save_interview_evaluation(app,'HR interview',3,5,'do_not_advance','second review',0);
    BEGIN
        PERFORM public.save_interview_evaluation(app,'technical 1',1,1,'hold','duplicate',0);
        RAISE EXCEPTION 'Duplicate round accepted';
    EXCEPTION WHEN SQLSTATE 'PEV01' THEN NULL; END;
    PERFORM public.save_interview_evaluation(app,'Technical 1',5,4,'advance','private correction',1);
    BEGIN
        PERFORM public.save_interview_evaluation(app,'Technical 1',2,1,'hold','stale update',1);
        RAISE EXCEPTION 'Stale correction accepted';
    EXCEPTION WHEN SQLSTATE 'PEV01' THEN NULL; END;

    saved:=public.read_interview_evaluations(app);
    IF jsonb_array_length(saved->'evaluations')<>2 OR NOT (saved->'rounds' @> '["Technical 1"]')
       OR NOT (saved->'evaluations' @> '[{"round_name":"Technical 1","revision":2,"technical":5,"communication":4,"recommendation":"advance","feedback":"private correction"},{"round_name":"HR interview","revision":1,"recommendation":"do_not_advance"}]')
       OR public.read_interview_evaluations(second_app)->'evaluations' <> '[]'::jsonb THEN
        RAISE EXCEPTION 'History or application isolation failed';
    END IF;
    IF (SELECT to_jsonb(a) FROM public.applications a WHERE id=app) IS DISTINCT FROM before_app
       OR (SELECT revision FROM public.recruitment_board_updates WHERE job_id=drive)<>board_version THEN
        RAISE EXCEPTION 'Private evaluation affected an application or board';
    END IF;
    BEGIN
        PERFORM 1 FROM recruvia_private.interview_evaluations;
        RAISE EXCEPTION 'Direct table access allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF (SELECT count(*) FROM public.application_events WHERE application_id=app)<>before_events
       OR (SELECT count(*) FROM public.student_notifications WHERE job_id=drive)<>before_inbox THEN
        RAISE EXCEPTION 'Private submission created a student update';
    END IF;
    -- Check authorship while the drive is still open, independent of cancellation.
    FOREACH person IN ARRAY ARRAY[student,other_hr,tpo] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.save_interview_evaluation(app,'Technical 1',1,1,'hold','unauthorized',2);
            RAISE EXCEPTION 'Another account edited an evaluation';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    PERFORM public.manage_campus_drive(drive,1,'cancel','{"reason":"Test"}');
    IF public.read_interview_evaluations(app)->>'read_only'<>'true' THEN RAISE EXCEPTION 'Missing archive'; END IF;
    BEGIN
        PERFORM public.save_interview_evaluation(app,'New',1,1,'hold',null,0);
        RAISE EXCEPTION 'Write allowed after cancellation';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    FOREACH person IN ARRAY ARRAY[student,other_hr,tpo,hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.read_interview_evaluations(app);
            RAISE EXCEPTION 'Unauthorized read';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.save_interview_evaluation(app,'New',1,1,'hold','',0);
            RAISE EXCEPTION 'Unauthorized write';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
END;
$evaluations$;
SELECT 'Ratings, private feedback, history, stale updates and role checks passed' AS result;
ROLLBACK;
