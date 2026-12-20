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
        PERFORM 1 FROM public.recruitment_board_updates;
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
    previous timestamptz;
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
    IF rev<>2 THEN RAISE EXCEPTION 'New applicant missing'; END IF;
    BEGIN
        UPDATE public.recruitment_board_updates SET revision=42 WHERE job_id=drive;
        RAISE EXCEPTION 'Client changed board signal';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    UPDATE public.applications SET status='shortlisted' WHERE job_id=drive;
    IF (SELECT revision FROM public.recruitment_board_updates WHERE job_id=drive)<>rev+1
        THEN RAISE EXCEPTION 'Expected one signal for a batch'; END IF;
    SELECT updated_at INTO STRICT previous FROM public.applications WHERE job_id=drive AND student_id=student;
    UPDATE public.applications SET status='aptitude_cleared'
        WHERE job_id=drive AND student_id=student AND updated_at=previous;
    IF NOT FOUND THEN RAISE EXCEPTION 'Approved move failed'; END IF;
    UPDATE public.applications SET status='rejected'
        WHERE job_id=drive AND student_id=student AND updated_at=previous;
    IF FOUND THEN RAISE EXCEPTION 'Stale edit overwrote a move'; END IF;
    IF (SELECT revision FROM public.recruitment_board_updates WHERE job_id=drive)<>rev+2
        THEN RAISE EXCEPTION 'Wrong revision after conflict'; END IF;
    BEGIN
        UPDATE public.applications SET status='offered' WHERE job_id=drive;
        RAISE EXCEPTION 'Offered without authorization workflow';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    FOREACH person IN ARRAY ARRAY[student,other_hr,tpo] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        IF (EXISTS(SELECT FROM public.recruitment_board_updates WHERE job_id=drive)) IS DISTINCT FROM (person=tpo)
            THEN RAISE EXCEPTION 'A drive signal had the wrong audience'; END IF;
        UPDATE public.applications SET status='absent' WHERE job_id=drive;
        IF FOUND THEN RAISE EXCEPTION 'Unauthorized move'; END IF;
        IF person=student AND (SELECT count(*) FROM public.application_events WHERE status='aptitude_cleared')<>1
            THEN RAISE EXCEPTION 'Student did not receive the move'; END IF;
    END LOOP;
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF EXISTS (SELECT FROM public.recruitment_board_updates WHERE job_id=drive)
        THEN RAISE EXCEPTION 'Revoked recruiter still receiving updates'; END IF;
END;
$board$;
SELECT 'Board updates, ownership, stale edits, batching, offers and student timeline passed' AS result;
ROLLBACK;
