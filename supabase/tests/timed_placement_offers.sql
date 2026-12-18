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
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.issue_placement_offer(first_app,4,letter,now());
        RAISE EXCEPTION 'Past deadline accepted';
    EXCEPTION WHEN SQLSTATE 'PLO03' THEN NULL; END;
    first_offer := public.issue_placement_offer(first_app,4,letter,now()+interval '1 day');
    IF public.read_offer_letter(first_offer) IS DISTINCT FROM letter THEN RAISE EXCEPTION 'Issuer lost private PDF'; END IF;
    PERFORM set_config('qa.first',first_offer::text,true);
    PERFORM set_config('qa.first_app',first_app::text,true);
    PERFORM set_config('qa.first_job',first_job::text,true);
    PERFORM set_config('qa.second',second_app::text,true);
    PERFORM set_config('qa.third',third_job::text,true);
    BEGIN
        UPDATE public.placement_offers SET expires_at=now()+interval '2 days' WHERE id=first_offer;
        RAISE EXCEPTION 'Client changed an issued deadline';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM recruvia_private.expire_due_offers();
        RAISE EXCEPTION 'Exposed cron function';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$checks$;
RESET ROLE;
-- Simulate elapsed time without sleeps. Only the test owner has this privilege.
UPDATE public.placement_offers SET issued_at=now()-interval '2 days',expires_at=now()-interval '1 minute'
WHERE id=current_setting('qa.first')::uuid;
SET LOCAL ROLE authenticated;
DO $late$
DECLARE
    student uuid := current_setting('qa.student')::uuid;
    policy record;
    decision boolean;
    second_offer uuid;
    third_app uuid;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    FOREACH decision IN ARRAY ARRAY[true,false] LOOP
        BEGIN
            PERFORM public.respond_to_placement_offer(current_setting('qa.first')::uuid,decision);
            RAISE EXCEPTION 'Late response accepted';
        EXCEPTION WHEN SQLSTATE 'PLO02' THEN NULL; END;
    END LOOP;
    SELECT * INTO STRICT policy FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(student,current_setting('qa.third')::uuid,policy.version,policy.rules) RETURNING id INTO third_app;
    PERFORM set_config('qa.third_app',third_app::text,true);
    IF NOT EXISTS (SELECT FROM public.placement_offers WHERE id=current_setting('qa.first')::uuid
            AND expired_at IS NOT NULL AND responded_at IS NULL AND accepted_by_student IS NULL)
        OR (SELECT count(*) FROM public.application_events WHERE status='offer_expired')<>1
        OR (SELECT count(*) FROM public.student_notifications WHERE stage='offer_expired')<>1
        THEN RAISE EXCEPTION 'Immediate expiry, history or notification failed'; END IF;
    IF NOT recruvia_private.can_review_drive(current_setting('qa.first_job')::uuid)
        THEN RAISE EXCEPTION 'Expired offer did not count as a final result'; END IF;
    IF public.refresh_my_offer_deadline()<>0 THEN RAISE EXCEPTION 'Double expiry'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.hr'),true);
    UPDATE public.applications SET status='applied' WHERE status='offer_expired' AND student_id=student;
    IF FOUND THEN RAISE EXCEPTION 'HR reopened expired offer'; END IF;
    BEGIN
        PERFORM public.interview_alternatives(current_setting('qa.first_app')::uuid,now()+interval '1 day',now()+interval '2 days');
        RAISE EXCEPTION 'Expired offer still allowed interview suggestions';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    second_offer := public.issue_placement_offer(current_setting('qa.second')::uuid,10,
        encode('%PDF-1.4 fixture'::bytea,'base64'),now()+interval '2 days');
    PERFORM set_config('qa.second_offer',second_offer::text,true);
END;
$late$;
RESET ROLE;
UPDATE public.placement_offers SET issued_at=now()-interval '3 days',expires_at=now()-interval '1 second'
WHERE id=current_setting('qa.second_offer')::uuid;
DO $worker$
BEGIN
    IF recruvia_private.expire_due_offers()<>1 THEN RAISE EXCEPTION 'Worker missed due offer'; END IF;
    IF recruvia_private.expire_due_offers()<>0 THEN RAISE EXCEPTION 'Worker replay'; END IF;
    IF EXISTS(SELECT FROM public.students WHERE id=current_setting('qa.student')::uuid AND (has_pending_offer OR is_placed))
        THEN RAISE EXCEPTION 'Unanswered offer still locked'; END IF;
END;
$worker$;
SET LOCAL ROLE authenticated;
DO $accept$
DECLARE final_offer uuid;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.hr'),true);
    final_offer := public.issue_placement_offer(current_setting('qa.third_app')::uuid,15,encode('%PDF-1.4'::bytea,'base64'));
    IF NOT (public.hr_recruitment_funnel()->'offers' @> '{"accepted":0,"declined":0,"expired":2,"pending":1}')
        THEN RAISE EXCEPTION 'Analytics mixed expiries and declines'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.student'),true);
    PERFORM public.respond_to_placement_offer(final_offer,true);
    IF NOT EXISTS(SELECT FROM public.placement_offers WHERE id=final_offer AND accepted_by_student
        AND responded_at IS NOT NULL AND expired_at IS NULL AND responded_at<expires_at)
        THEN RAISE EXCEPTION 'Missing acceptance receipt'; END IF;
    PERFORM set_config('qa.final',final_offer::text,true);
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.other_student'), true);
    IF EXISTS(SELECT FROM public.placement_offers WHERE id=final_offer)
        OR public.read_offer_letter(current_setting('qa.first')::uuid) IS NOT NULL
        THEN RAISE EXCEPTION 'Unauthorized offer history'; END IF;
END;
$accept$;
RESET ROLE;
UPDATE public.placement_offers SET issued_at=now()-interval '2 days',responded_at=now()-interval '1 day',
    expires_at=now()-interval '1 minute' WHERE id=current_setting('qa.final')::uuid;
DO $locked$
BEGIN
    IF recruvia_private.expire_due_offers()<>0 OR NOT EXISTS(SELECT FROM public.students
        WHERE id=current_setting('qa.student')::uuid AND is_placed AND NOT has_pending_offer)
        THEN RAISE EXCEPTION 'Expired an accepted offer'; END IF;
END;
$locked$;
SELECT 'Deadline, late responses, lock release, history, analytics and private letters passed' AS result;
ROLLBACK;
