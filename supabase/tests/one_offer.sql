-- Run against staging after migrations. All fixtures and decisions roll back.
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
    second_offer uuid;
    letter text := encode('%PDF-1.4 synthetic fixture'::bytea, 'base64');
BEGIN
    SELECT * INTO STRICT policy FROM public.current_placement_rules();
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.tpo'), true);
    PERFORM public.review_recruiter(hr, true);
    PERFORM public.verify_student_academics(student, '4MH23CS001', 8, 0, 'CSE');
    PERFORM public.set_student_restriction(student, NULL, true, 'Core');
    PERFORM public.set_student_restriction(student, NULL, false, NULL);
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    INSERT INTO public.jobs(id, recruiter_id, title, description, ctc_lpa, tier, allowed_departments, deadline)
    VALUES (first_job, hr, 'A', 'Example', 4, 'Mass', '{CSE}', now() + interval '1 day'),
           (second_job, hr, 'B', 'Example', 10, 'Dream', '{CSE}', now() + interval '1 day'),
           (third_job, hr, 'C', 'Example', 15, 'Dream', '{CSE}', now() + interval '1 day'),
           (fourth_job, hr, 'D', 'Example', 25, 'Super Dream', '{CSE}', now() + interval '1 day');
    PERFORM set_config('request.jwt.claim.sub', student::text, true);
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,first_job,policy.version,policy.rules) RETURNING id INTO first_app;
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,second_job,policy.version,policy.rules) RETURNING id INTO second_app;
    BEGIN
        INSERT INTO public.applications(student_id, job_id, status) VALUES (student, third_job, 'accepted');
        RAISE EXCEPTION 'Forged student application status';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        INSERT INTO public.placement_offers(student_id, job_id, offered_ctc, tier) VALUES (student, first_job, 5, 'Core');
        RAISE EXCEPTION 'Forged offer';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.set_student_restriction(student, false, NULL, NULL);
        RAISE EXCEPTION 'Student could override blacklist';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.tpo'), true);
    PERFORM public.review_recruiter(hr, false);
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    BEGIN
        PERFORM public.issue_placement_offer(first_app, 4, letter);
        RAISE EXCEPTION 'Revoked recruiter issued offer';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.tpo'), true);
    PERFORM public.review_recruiter(hr, true);
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    UPDATE public.applications SET status = 'shortlisted' WHERE id = first_app;
    IF NOT FOUND THEN RAISE EXCEPTION 'Shortlisting failed'; END IF;
    BEGIN
        UPDATE public.applications SET status = 'offered' WHERE id = first_app;
        RAISE EXCEPTION 'HR bypassed official offer workflow';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    first_offer := public.issue_placement_offer(first_app, 4, letter);
    IF NOT EXISTS (SELECT 1 FROM public.placement_offers WHERE id = first_offer
                   AND accepted_by_student IS NULL AND tier = 'Mass' AND offered_ctc = 4)
        THEN RAISE EXCEPTION 'Pending offer incorrect'; END IF;
    BEGIN
        PERFORM public.issue_placement_offer(second_app, 10, letter);
        RAISE EXCEPTION 'Competing offer allowed';
    EXCEPTION WHEN SQLSTATE 'PLO01' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.other_student'), true);
    IF public.read_offer_letter(first_offer) IS NOT NULL THEN RAISE EXCEPTION 'Private PDF disclosed'; END IF;
    BEGIN
        PERFORM public.respond_to_placement_offer(first_offer, true);
        RAISE EXCEPTION 'Wrong student could respond';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub', student::text, true);
    IF (SELECT count(*) FROM public.student_notifications WHERE kind='offer' AND NOT is_read) <> 1
        THEN RAISE EXCEPTION 'Expected a private placement offer notification'; END IF;
    IF public.read_offer_letter(first_offer) IS DISTINCT FROM letter THEN RAISE EXCEPTION 'PDF mismatch'; END IF;
    BEGIN
        UPDATE public.placement_offers SET offered_ctc = 100 WHERE id = first_offer;
        RAISE EXCEPTION 'Student edited salary';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        UPDATE public.students SET has_pending_offer = false WHERE id = student;
        RAISE EXCEPTION 'Student cleared lock';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,third_job,policy.version,policy.rules);
        RAISE EXCEPTION 'Pending lock bypass';
    EXCEPTION WHEN SQLSTATE 'PLO01' THEN NULL; END;
    PERFORM public.respond_to_placement_offer(first_offer, false);
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,third_job,policy.version,policy.rules);
    PERFORM set_config('request.jwt.claim.sub', hr::text, true);
    second_offer := public.issue_placement_offer(second_app, 10, letter);
    PERFORM set_config('request.jwt.claim.sub', student::text, true);
    -- Replaying the old decline must not unlock the second offer.
    PERFORM public.respond_to_placement_offer(first_offer, false);
    PERFORM public.respond_to_placement_offer(second_offer, true);
    PERFORM public.respond_to_placement_offer(second_offer, true);
    IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = student AND is_placed
                   AND NOT has_pending_offer AND current_offer_tier = 'Dream')
       OR NOT EXISTS (SELECT 1 FROM public.applications WHERE id = first_app AND status::text = 'declined')
       OR NOT EXISTS (SELECT 1 FROM public.applications WHERE id = second_app AND status = 'accepted')
       THEN RAISE EXCEPTION 'Incorrect placement or history'; END IF;
    IF (SELECT array_agg(status::text ORDER BY id) FROM public.application_events WHERE application_id=first_app)
        IS DISTINCT FROM ARRAY['applied','shortlisted','offered','declined']
        OR (SELECT array_agg(status::text ORDER BY id) FROM public.application_events WHERE application_id=second_app)
        IS DISTINCT FROM ARRAY['applied','offered','accepted']
        THEN RAISE EXCEPTION 'Offer history mismatch'; END IF;
    BEGIN
        PERFORM public.respond_to_placement_offer(second_offer, false);
        RAISE EXCEPTION 'Overturned acceptance';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'This decision is final.' THEN RAISE; END IF; END;
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES(student,fourth_job,policy.version,policy.rules);
        RAISE EXCEPTION 'Higher tier bypass';
    EXCEPTION WHEN SQLSTATE 'PLO01' THEN NULL; END;
END;
$checks$;
RESET ROLE;
SELECT 'passed' AS policy_checks, count(*) FILTER (WHERE accepted_by_student) AS accepted,
       count(*) FILTER (WHERE NOT accepted_by_student) AS declined
FROM public.placement_offers WHERE student_id = current_setting('qa.student')::uuid;
ROLLBACK;
