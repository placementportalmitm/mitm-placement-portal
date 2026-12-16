-- Staging only. Review access, result gating and integrity. All fixtures roll back.
BEGIN;
DO $fixtures$
DECLARE
    tpo uuid := gen_random_uuid();
    recruiter uuid := gen_random_uuid();
    applicant uuid := gen_random_uuid();
    other_student uuid := gen_random_uuid();
    account uuid;
BEGIN
    FOREACH account IN ARRAY ARRAY[tpo, recruiter, applicant, other_student] LOOP
        INSERT INTO auth.users(id, email, raw_user_meta_data)
        VALUES (account, account::text || '@example.invalid',
            jsonb_build_object('role', CASE WHEN account = recruiter THEN 'hr' ELSE 'student' END));
    END LOOP;
    UPDATE public.users SET role = 'tpo', tpo_approved_at = now() WHERE id = tpo;
    INSERT INTO public.recruiters(id, full_name, company_name, designation)
    VALUES (recruiter, 'Test HR', 'Example Company', 'Recruiter');
    INSERT INTO public.students(id, full_name, usn, department, cgpa)
    VALUES (applicant, 'Test Student', '4MH23CS001', 'CSE', 8);
    PERFORM set_config('qa.tpo', tpo::text, true);
    PERFORM set_config('qa.hr', recruiter::text, true);
    PERFORM set_config('qa.student', applicant::text, true);
    PERFORM set_config('qa.other_student', other_student::text, true);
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
END;
$fixtures$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    policy record;
    student uuid := current_setting('qa.student')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    first_job uuid := gen_random_uuid();
    second_job uuid := gen_random_uuid();
    third_job uuid := gen_random_uuid();
    fourth_job uuid := gen_random_uuid();
    first_app uuid;
    second_app uuid;
    first_offer uuid;
    denied uuid;
    actor text;
    invalid jsonb;
    letter text := encode('%PDF-1.4 synthetic fixture'::bytea, 'base64');
BEGIN
    SELECT * INTO STRICT policy FROM public.current_placement_rules();
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.tpo'), true);
    PERFORM public.review_recruiter(hr, true);
    PERFORM public.verify_student_academics(student, '4MH23CS001', 8, 0, 'CSE');
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    INSERT INTO public.jobs(id, recruiter_id, title, description, ctc_lpa, tier, allowed_departments, deadline)
    VALUES (first_job, hr, 'A', 'Example', 4, 'Mass', '{CSE}', now() + interval '1 day'),
           (second_job, hr, 'B', 'Example', 10, 'Dream', '{CSE}', now() + interval '1 day'),
           (third_job, hr, 'C', 'Example', 15, 'Dream', '{CSE}', now() + interval '1 day'),
           (fourth_job, hr, 'D', 'Example', 25, 'Super Dream', '{CSE}', now() + interval '1 day');
    PERFORM set_config('request.jwt.claim.sub', student::text, true);
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,first_job,policy.version,policy.rules) RETURNING id INTO first_app;
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,second_job,policy.version,policy.rules) RETURNING id INTO second_app;
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
    VALUES(student,third_job,policy.version,policy.rules),(student,fourth_job,policy.version,policy.rules);

    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    UPDATE public.applications SET status='absent' WHERE job_id=third_job;
    UPDATE public.applications SET status='rejected' WHERE job_id=fourth_job;
    first_offer := public.issue_placement_offer(first_app, 4, letter);
    PERFORM set_config('request.jwt.claim.sub', student::text, true);
    FOREACH denied IN ARRAY ARRAY[first_job,second_job,third_job,gen_random_uuid()] LOOP
        BEGIN
            INSERT INTO public.post_drive_feedback(job_id,experience_rating,difficulty_level,feedback_text)
            VALUES (denied,5,3,'Too early');
            RAISE EXCEPTION 'Pending, applied, absent or missing application reviewed';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM public.respond_to_placement_offer(first_offer,false);
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    first_offer := public.issue_placement_offer(second_app, 10, letter);
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    PERFORM public.respond_to_placement_offer(first_offer,true);

    INSERT INTO public.post_drive_feedback(job_id,experience_rating,difficulty_level,feedback_text)
    VALUES (first_job,4,4,'Declined'),(second_job,5,3,'Accepted'),(fourth_job,3,2,'Screening');
    BEGIN
        INSERT INTO public.post_drive_feedback(job_id,experience_rating,difficulty_level,feedback_text)
        VALUES (first_job,5,3,'Duplicate');
        RAISE EXCEPTION 'Duplicate feedback';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    UPDATE public.post_drive_feedback SET feedback_text='Helpful',preparation_tips='Practice joins',
        rounds='[{"name":"SQL","difficulty":4,"questions":"Outer join"}]'
    WHERE job_id=second_job;
    IF NOT EXISTS (SELECT FROM public.post_drive_feedback WHERE job_id=second_job AND feedback_text='Helpful'
        AND rounds->0->>'name'='SQL' AND preparation_tips='Practice joins') THEN RAISE EXCEPTION 'Edit failed'; END IF;
    FOREACH invalid IN ARRAY ARRAY['{}'::jsonb,'[null]','[{}]',
        '[{"name":"HR","difficulty":6,"questions":""}]',
        '[{"name":"HR","difficulty":"2","questions":""}]',
        '[{"name":" ","difficulty":3,"questions":""}]',
        '[{"name":"HR","difficulty":3,"questions":"","extra":"no"}]',
        (SELECT jsonb_agg(jsonb_build_object('name','HR','difficulty',4,'questions','')) FROM generate_series(1,9))]
    LOOP
        BEGIN
            UPDATE public.post_drive_feedback SET rounds=invalid WHERE job_id=first_job;
            RAISE EXCEPTION 'Invalid round accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
    END LOOP;
    BEGIN
        UPDATE public.post_drive_feedback SET experience_rating=6;
        RAISE EXCEPTION 'Invalid rating accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE public.post_drive_feedback SET feedback_text=E' \t\n';
        RAISE EXCEPTION 'Empty review';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE public.post_drive_feedback SET job_id=third_job WHERE job_id=second_job;
        RAISE EXCEPTION 'Moved review';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        UPDATE public.post_drive_feedback SET created_at=now();
        RAISE EXCEPTION 'Changed submission date';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        INSERT INTO public.post_drive_feedback(reviewer_id,job_id,experience_rating,difficulty_level,feedback_text)
        VALUES (current_setting('qa.other_student')::uuid,first_job,5,3,'Forged');
        RAISE EXCEPTION 'Forged author';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    FOREACH actor IN ARRAY ARRAY['qa.other_student','qa.hr','qa.tpo'] LOOP
        PERFORM set_config('request.jwt.claim.sub',current_setting(actor),true);
        IF (SELECT count(id) FROM public.post_drive_feedback WHERE job_id IN (first_job,second_job,fourth_job))
            <> (CASE WHEN actor='qa.tpo' THEN 3 ELSE 0 END) THEN RAISE EXCEPTION 'Access mismatch for %',actor; END IF;
        UPDATE public.post_drive_feedback SET feedback_text='Third party' WHERE job_id=first_job;
        IF FOUND THEN RAISE EXCEPTION 'Unauthorized edit by %',actor; END IF;
        BEGIN
            INSERT INTO public.post_drive_feedback(job_id,experience_rating,difficulty_level,feedback_text)
            VALUES (first_job,5,3,'Third party');
            RAISE EXCEPTION 'Non-applicant review';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    BEGIN
        PERFORM reviewer_id FROM public.post_drive_feedback;
        RAISE EXCEPTION 'Author ID available to dashboard';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$checks$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.student')::uuid;
UPDATE public.users SET tpo_approved_at=NULL WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    IF EXISTS(SELECT id FROM public.post_drive_feedback) THEN RAISE EXCEPTION 'Unapproved TPO read'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.student'),true);
    IF EXISTS(SELECT id FROM public.post_drive_feedback) THEN RAISE EXCEPTION 'Inactive student read'; END IF;
    UPDATE public.post_drive_feedback SET feedback_text='Inactive';
    IF FOUND THEN RAISE EXCEPTION 'Inactive student changed review'; END IF;
END;
$inactive$;
SET LOCAL ROLE anon;
DO $guest$
BEGIN
    BEGIN
        PERFORM id FROM public.post_drive_feedback;
        RAISE EXCEPTION 'Signed-out access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;
RESET ROLE;
SELECT 'passed' AS feedback_checks, count(*) AS final_results FROM public.post_drive_feedback
WHERE reviewer_id=current_setting('qa.student')::uuid;
ROLLBACK;
