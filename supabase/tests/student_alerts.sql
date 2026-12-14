-- Staging only. All device registrations, tickets and notifications roll back.
BEGIN;
DO $fixture$
DECLARE
    owner_id uuid:=gen_random_uuid();
    recruiter uuid:=gen_random_uuid();
    tester uuid:=gen_random_uuid();
    drive uuid:=gen_random_uuid();
BEGIN
    INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
        (owner_id,owner_id||'@example.invalid','{"role":"student"}'),
        (recruiter,recruiter||'@example.invalid','{"role":"hr"}'),
        (tester,tester||'@example.invalid','{"role":"student"}');
    UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=tester;
    INSERT INTO public.students(id,full_name,usn,department,cgpa) VALUES(owner_id,'Test Student','4MH23CS027','CSE',8);
    INSERT INTO public.recruiters(id,full_name,company_name,designation) VALUES(recruiter,'Test HR','Example Company','HR');
    PERFORM set_config('request.jwt.claim.sub',tester::text,true);
    PERFORM public.review_recruiter(recruiter,true);
    PERFORM set_config('request.jwt.claim.sub',recruiter::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,is_active)
        VALUES(drive,recruiter,'QA','QA',5,'Mass','{CSE}',now()+interval '3 days',true);
    PERFORM set_config('qa.drive',drive::text,true);
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
END;
$fixture$;
SET LOCAL ROLE authenticated;
DO $student$
BEGIN
    IF NOT (public.student_alert_device('https://fcm.googleapis.com/fcm/send/nonexistent-test-device',true)->>'enabled')::boolean
        THEN RAISE EXCEPTION 'Device registration failed'; END IF;
    BEGIN
        PERFORM public.claim_student_alerts(gen_random_uuid(),NULL,NULL);
        RAISE EXCEPTION 'Student accessed dispatcher';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$student$;
RESET ROLE;
INSERT INTO public.student_notifications(student_id,job_id,kind,deadline)
SELECT auth.uid(),current_setting('qa.drive')::uuid,'drive',now()+interval '3 days';
DO $worker$
DECLARE
    token uuid:=gen_random_uuid();
    batch jsonb;
    attempt uuid;
BEGIN
    UPDATE recruvia_private.push_config SET ticket=token,issued_at=now() WHERE singleton;
    batch:=public.claim_student_alerts(token,NULL,NULL);
    SELECT (item->>'pending')::uuid INTO STRICT attempt FROM jsonb_array_elements(batch->'devices') item
        WHERE item->>'endpoint'='https://fcm.googleapis.com/fcm/send/nonexistent-test-device';
    BEGIN
        PERFORM public.claim_student_alerts(token,NULL,NULL);
        RAISE EXCEPTION 'Ticket reused';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM public.finish_student_alerts(ARRAY[attempt],'{}');
    IF EXISTS(SELECT FROM recruvia_private.push_devices WHERE student_id=auth.uid() AND pending IS NOT NULL)
        THEN RAISE EXCEPTION 'Delivery acknowledgement lost'; END IF;
END;
$worker$;
SELECT 'Device queue and one-use ticket checks passed' AS result;
ROLLBACK;
