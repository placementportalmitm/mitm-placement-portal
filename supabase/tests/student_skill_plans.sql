-- Staging only. Synthetic identities and document metadata roll back.
BEGIN;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY['hr','tpo','s1','s2'] LOOP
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
            UPDATE public.students SET extracted_skills_text='SQL, Excel' WHERE id=person;
        END IF;
    END LOOP;
    PERFORM set_config('qa.drive',gen_random_uuid()::text,true);
END;
$setup$;

SET LOCAL ROLE anon;
DO $guest$
BEGIN
    BEGIN
        PERFORM public.student_skill_plan(current_setting('qa.drive')::uuid,'read');
        ASSERT false,'Guest read';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;
SET LOCAL ROLE authenticated;
DO $plans$
DECLARE
    hr uuid:=current_setting('qa.hr')::uuid;
    tpo uuid:=current_setting('qa.tpo')::uuid;
    drive uuid:=current_setting('qa.drive')::uuid;
    student uuid:=current_setting('qa.s1')::uuid;
    second_student uuid:=current_setting('qa.s2')::uuid;
    actor uuid;
    state jsonb;
    plan jsonb;
    version text;
    original uuid;
    action text;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,required_skills)
    VALUES(drive,hr,'Analyst','Build weekly reports',7,'Mass','{CSE}',now()+interval '2 days','{SQL,Python}');
    FOREACH actor IN ARRAY ARRAY[tpo,hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        FOREACH action IN ARRAY ARRAY['read','prepare','save','check','delete'] LOOP
            BEGIN
                PERFORM public.student_skill_plan(drive,action);
                ASSERT false,'Staff accessed student preparation';
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM 1 FROM recruvia_private.skill_plans;
        ASSERT false,'Direct access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.student_skill_plan(gen_random_uuid(),'read');
        ASSERT false,'Unknown drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    state:=public.student_skill_plan(drive,'read');
    ASSERT state->>'listed'='SQL, Excel' AND state->'required'='["SQL","Python"]'::jsonb;
    ASSERT state->>'id' IS NULL AND state->>'plan' IS NULL AND state->'completed'='[]';
    version:=state->>'revision';
    FOR i IN 1..4 LOOP
        PERFORM public.student_skill_plan(drive,'prepare',version);
    END LOOP;
    BEGIN
        PERFORM public.student_skill_plan(drive,'prepare',version);
        ASSERT false,'Rate limit';
    EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
    SELECT jsonb_build_object('summary','Study Python','days',14,'minutes',30,
        'steps',jsonb_agg(jsonb_build_object('skill','Python','topic','Topic '||i,'task','Practice','checkpoint','Test')))
    INTO plan FROM generate_series(1,3) i;
    BEGIN
        PERFORM public.student_skill_plan(drive,'save',version,NULL,plan#-'{steps,1,topic}');
        ASSERT false,'Malformed plan';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    state:=public.student_skill_plan(drive,'save',version,NULL,plan);
    original:=(state->>'id')::uuid;
    ASSERT original IS NOT NULL AND state->'plan'=plan;
    PERFORM public.student_skill_plan(drive,'check',version,original,NULL,1,true);
    state:=public.student_skill_plan(drive,'check',version,original,NULL,1,true);
    ASSERT state->'completed'='[1]';
    BEGIN
        PERFORM public.student_skill_plan(drive,'check',version,original,NULL,3,true);
        ASSERT false,'Invalid step';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',second_student::text,true);
    ASSERT public.student_skill_plan(drive,'read')->>'id' IS NULL;
    BEGIN
        PERFORM public.student_skill_plan(drive,'delete',version,original);
        ASSERT false,'Deleted another student plan';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    ASSERT public.student_skill_plan(drive,'read')=state;
    ASSERT public.student_skill_plan(drive,'check',version,original,NULL,1,false)->'completed'='[]';
    state:=public.student_skill_plan(drive,'save',version,original,plan);
    ASSERT (state->>'id')::uuid<>original;
    BEGIN
        PERFORM public.student_skill_plan(drive,'save',version,original,plan);
        ASSERT false,'Stale replacement';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    ASSERT public.student_skill_plan(drive,'delete',version,(state->>'id')::uuid)->>'plan' IS NULL;
    state:=public.student_skill_plan(drive,'save',version,NULL,plan);
    UPDATE public.students SET extracted_skills_text='SQL, Excel, Python' WHERE id=student;
    ASSERT public.student_skill_plan(drive,'read')->>'plan' IS NULL;
    BEGIN
        PERFORM public.student_skill_plan(drive,'save',version,(state->>'id')::uuid,plan);
        ASSERT false,'Stale skill list';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    ASSERT NOT EXISTS (SELECT FROM public.applications WHERE job_id=drive);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM public.student_skill_plan(drive,'read');
        ASSERT false,'Hidden drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$plans$;
SELECT 'Private study plans, visible drives, revisions, progress and rate limits passed' AS result;
ROLLBACK;
