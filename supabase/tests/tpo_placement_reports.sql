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
        PERFORM public.tpo_placement_report(NULL,NULL,NULL);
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
            PERFORM public.tpo_placement_report(NULL,NULL,NULL);
            ASSERT false, 'Non-TPO report access';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM recruvia_private.tpo_placement_report(NULL,NULL,NULL);
            ASSERT false, 'Non-TPO reached private report';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    result := public.tpo_placement_report(NULL,NULL,NULL);
    ASSERT result->>'student_count'='6' AND result->>'unassigned'='6';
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
DO $report$
DECLARE
    roster jsonb;
    held jsonb;
    report jsonb;
    test_actor uuid;
    student uuid:=current_setting('qa.s1')::uuid;
    tpo uuid:=current_setting('qa.tpo')::uuid;
BEGIN
    roster:=jsonb_build_array(jsonb_build_object('id',student,'usn','4MH23CS081','year',NULL));
    FOREACH test_actor IN ARRAY ARRAY[student,current_setting('qa.hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',test_actor::text,true);
        BEGIN
            PERFORM public.set_graduation_year(roster,2027);
            ASSERT false,'Non-TPO changed batch';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            UPDATE public.students SET graduation_year=2027 WHERE id=student;
            ASSERT false,'Direct year change';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.set_graduation_year(roster,27);
        ASSERT false,'Invalid year';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.set_graduation_year(roster||roster,2027);
        ASSERT false,'Duplicate students';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    SELECT jsonb_agg(jsonb_build_object('id',id,'usn',usn,'year',graduation_year)) INTO held FROM public.students WHERE usn IN ('4MH23CS081','4MH23CS082','4MH23CS083');
    ASSERT public.set_graduation_year(roster,2027)=1;
    BEGIN
        PERFORM public.set_graduation_year(held,2028);
        ASSERT false,'Overwrote a stale year';
    EXCEPTION WHEN SQLSTATE 'PBY01' THEN NULL; END;
    ASSERT public.tpo_placement_report(NULL,NULL,NULL)->>'unassigned'='5';
    SELECT jsonb_agg(jsonb_build_object('id',id,'usn',usn,'year',graduation_year)) INTO held FROM public.students WHERE usn IN ('4MH23CS082','4MH23CS083');
    ASSERT public.set_graduation_year(held,2027)=2;
    ASSERT public.set_graduation_year(jsonb_build_array(jsonb_build_object('id',current_setting('qa.s4'),'usn','4MH23CS084','year',NULL)),2028)=1;
    ASSERT (SELECT academic_verified_at IS NOT NULL FROM public.students WHERE id=student);
    report:=public.tpo_placement_report(NULL,NULL,NULL);
    ASSERT report->'years'='[2028,2027]' AND report->>'offer_count'='5' AND report->>'student_count'='6';
    ASSERT report->'students' @> '[{"usn":"4MH23CS086","result":"manual","ctc":null}]'::jsonb;
    ASSERT report->'offers' @> '[{"outcome":"expired"},{"outcome":"pending"},{"outcome":"declined"}]'::jsonb;
    ASSERT report::text !~ 'student_id|company_at_issue|@example|offer_letter|resume_url|phone_number|is_blacklisted|tpo_notes';
    report:=public.tpo_placement_report(2027,'cse',NULL);
    ASSERT report->>'student_count'='3' AND report->>'offer_count'='3' AND report->'students' @>
        '[{"result":"accepted","ctc":8},{"result":"accepted","ctc":12},{"result":"unplaced"}]'::jsonb;
    report:=public.tpo_placement_report(2027,'CSE','fixture labs');
    ASSERT report->>'student_count'='3' AND report->>'offer_count'='2' AND report->'students' @>
        '[{"usn":"4MH23CS081","result":"elsewhere","ctc":null},{"result":"accepted","ctc":8},{"result":"unplaced"}]'::jsonb;
    ASSERT report->'offers' @> '[{"outcome":"declined"},{"outcome":"accepted"}]'::jsonb;
    ASSERT public.tpo_placement_report(2028,NULL,NULL)->>'student_count'='1';
    ASSERT public.tpo_placement_report(0,NULL,NULL)->>'student_count'='2';
    ASSERT public.tpo_placement_report(2028,'CSE',NULL)->'students'='[]';
    ASSERT public.tpo_placement_report(2027,NULL,'Example Systems')->>'student_count'='1';
    ASSERT public.set_graduation_year(jsonb_build_array(jsonb_build_object('id',student,'usn','4MH23CS081','year',2027)),NULL)=1;
    ASSERT public.tpo_placement_report(0,NULL,NULL)->>'student_count'='3';
END;
$report$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.tpo')::uuid;
SET LOCAL ROLE authenticated;
DO $revoked$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    BEGIN
        PERFORM public.tpo_placement_report(NULL,NULL,NULL);
        ASSERT false,'Inactive TPO access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$revoked$;
SELECT 'Graduation batches, access, stale updates, combined filters, manual placement and offer outcomes passed' AS result;
ROLLBACK;
