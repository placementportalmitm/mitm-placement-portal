-- Staging only. Synthetic identities and document metadata roll back.
BEGIN;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY['hr','other_hr','tpo','s1','s2','s3','s4','s5','s6'] LOOP
        person := gen_random_uuid();
        PERFORM set_config('qa.'||actor,person::text,true);
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES (person,person::text||'@example.invalid',
            jsonb_build_object('role',CASE WHEN actor IN ('hr','other_hr') THEN 'hr' ELSE 'student' END));
        IF actor='tpo' THEN
            UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=person;
        ELSIF actor IN ('hr','other_hr') THEN
            INSERT INTO public.recruiters(id,full_name,company_name,designation)
            VALUES (person,'QA recruiter',CASE WHEN actor='hr' THEN 'Fixture Labs' ELSE 'Example Systems' END,'HR');
        ELSE
            PERFORM set_config('request.jwt.claim.sub',person::text,true);
            INSERT INTO public.students(id,full_name,usn,department,cgpa,current_semester,tenth_percentage,twelfth_percentage)
            VALUES(person,'Demo Student','4MH23CS08'||right(actor,1),CASE WHEN actor IN ('s1','s2','s3') THEN 'CSE' ELSE 'ISE' END,8,6,90,92);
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
        PERFORM public.tpo_placement_analytics();
        ASSERT false, 'Anonymous report access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    tpo uuid := current_setting('qa.tpo')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    drive uuid := current_setting('qa.drive')::uuid;
    other_drive uuid := gen_random_uuid();
    empty_drive uuid := gen_random_uuid();
    person uuid;
    application uuid;
    policy record;
    result jsonb;
    issued uuid;
    pdf text := encode('%PDF-1.4 staging'::bytea,'base64');
BEGIN
    FOREACH person IN ARRAY ARRAY[hr,current_setting('qa.s1')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.tpo_placement_analytics();
            ASSERT false, 'Non-TPO report access';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM recruvia_private.tpo_placement_analytics();
            ASSERT false, 'Non-TPO reached private report';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    result := public.tpo_placement_analytics();
    ASSERT result#>>'{summary,placed}'='0' AND result#>>'{summary,average}' IS NULL;
    ASSERT result->'companies'='[]' AND result->'months'='[]';
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(other_hr,true);
    FOR i IN 1..5 LOOP
        PERFORM public.verify_student_academics(current_setting('qa.s'||i)::uuid,'4MH23CS08'||i,8,0,
            CASE WHEN i<=3 THEN 'CSE' ELSE 'ISE' END);
    END LOOP;
    PERFORM public.set_student_restriction(current_setting('qa.s6')::uuid,NULL,true,'Mass');
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline) VALUES
        (drive,hr,'Engineer','SQL',8,'Core','{CSE,ISE}',now()+interval '1 day'),
        (empty_drive,hr,'Intern','QA',4,'Mass','{CSE,ISE}',now()+interval '1 day');
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES(other_drive,other_hr,'Analyst','SQL',12,'Dream','{CSE,ISE}',now()+interval '1 day');

    FOR i IN 1..5 LOOP
        person := current_setting('qa.s'||i)::uuid;
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT policy FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,policy.version,policy.rules);
        IF i=1 THEN
            INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
            VALUES(person,other_drive,policy.version,policy.rules);
        END IF;
    END LOOP;

    FOR i IN 1..5 LOOP
        person := current_setting('qa.s'||i)::uuid;
        PERFORM set_config('request.jwt.claim.sub',hr::text,true);
        SELECT id INTO STRICT application FROM public.applications WHERE student_id=person AND job_id=drive;
        IF i=3 THEN CONTINUE; END IF;
        issued := public.issue_placement_offer(application,CASE WHEN i=2 THEN 8 ELSE 9 END,pdf,now()+interval '3 days');
        IF i=5 THEN PERFORM set_config('qa.due',issued::text,true); END IF;
        IF i<=2 THEN
            PERFORM set_config('request.jwt.claim.sub',person::text,true);
            PERFORM public.respond_to_placement_offer(issued,i=2);
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    SELECT id INTO STRICT application FROM public.applications WHERE job_id=other_drive;
    issued := public.issue_placement_offer(application,12,pdf,now()+interval '3 days');
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s1'),true);
    PERFORM public.respond_to_placement_offer(issued,true);
END;
$checks$;
RESET ROLE;

-- The first minute of a campus month falls on the previous UTC day.
UPDATE public.placement_offers SET issued_at=(date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata')
    - interval '2 months' + interval '1 minute') AT TIME ZONE 'Asia/Kolkata', expires_at=now()-interval '1 minute'
WHERE id=current_setting('qa.due')::uuid;
SET LOCAL ROLE authenticated;
DO $metrics$
DECLARE
    report jsonb;
    company jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    report := public.tpo_placement_analytics();
    ASSERT report->'summary'='{"students":6,"placed":3,"manual":1,"salaries":2,"lowest":8,"highest":12,"average":10,"median":10}'::jsonb, report->>'summary';
    ASSERT report->'offers'='{"issued":5,"accepted":2,"declined":1,"pending":1,"expired":1}'::jsonb;
    ASSERT report->'branches' @> '[{"label":"CSE","students":3,"placed":2,"average":10},{"label":"ISE","students":3,"placed":1,"average":null}]'::jsonb;
    SELECT val INTO STRICT company FROM jsonb_array_elements(report->'companies') val WHERE val->>'label'='Fixture Labs';
    ASSERT company @> '{"drives":2,"applications":5,"applicants":5,"issued":4,"accepted":1,"average":8,"highest":8}'::jsonb;
    ASSERT report->'tiers' @> '[{"label":"Dream","issued":1},{"label":"Core","issued":4},{"label":"Mass","issued":0}]'::jsonb;
    ASSERT jsonb_array_length(report->'months')=3 AND report#>>'{months,0,expired}'='1'
        AND report#>>'{months,1,issued}'='0' AND report#>>'{months,2,issued}'='4';
    ASSERT report::text !~ 'student_id|full_name|4MH23CS08|@example|offer_letter|resume_url|Demo Student';
END;
$metrics$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $revoked$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    BEGIN
        PERFORM public.tpo_placement_analytics();
        ASSERT false, 'Inactive TPO still has access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$revoked$;
SELECT 'Placement counts, CTC, branches, companies, tiers, IST trends and TPO access passed' AS result;
ROLLBACK;
