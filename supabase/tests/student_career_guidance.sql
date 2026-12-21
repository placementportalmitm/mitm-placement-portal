-- Staging only. Synthetic identities roll back.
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
END;
$setup$;

SET LOCAL ROLE anon;
DO $guest$
BEGIN
    BEGIN
        PERFORM public.student_career_guidance('read');
        ASSERT false,'Guest read';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
    student uuid:=current_setting('qa.s1')::uuid;
    actor uuid;
    action text;
    state jsonb;
    guide jsonb;
    version text;
    revision uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY[current_setting('qa.tpo')::uuid,current_setting('qa.hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        FOREACH action IN ARRAY ARRAY['read','prepare','save','check','delete'] LOOP
            BEGIN
                PERFORM public.student_career_guidance(action);
                ASSERT false,'Staff accessed private guidance';
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM 1 FROM recruvia_private.career_guidance;
        ASSERT false,'Direct table access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    state:=public.student_career_guidance('read');
    ASSERT state->>'skills'='SQL, Excel' AND state->>'guide' IS NULL;
    version:=state->>'skillsVersion';
    FOR i IN 1..4 LOOP
        ASSERT public.student_career_guidance('prepare',NULL,version)=state;
    END LOOP;
    BEGIN
        PERFORM public.student_career_guidance('prepare',NULL,version);
        ASSERT false,'Rate limit';
    EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
    SELECT jsonb_build_object('weeks',8,'hours',5,'interests',jsonb_build_array('Data'),
        'paths',jsonb_agg(jsonb_build_object('name','Path '||i,'roles',jsonb_build_array('Analyst','Associate'),
            'skill','SQL','interest','Data','why','Analyse data',
            'steps',(SELECT jsonb_agg(jsonb_build_object('topic','Stage '||n,'task','Analyse','outcome','Report'))
                FROM generate_series(1,3) AS n)))) INTO guide FROM generate_series(1,3) AS i;
    BEGIN
        PERFORM public.student_career_guidance('save',NULL,version,guide#-'{paths,2,steps,0,task}');
        ASSERT false,'Incomplete guide';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    state:=public.student_career_guidance('save',NULL,version,guide);
    revision:=(state->>'revision')::uuid;
    ASSERT state->'guide'=guide AND revision IS NOT NULL;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s2'),true);
    ASSERT public.student_career_guidance('read')->>'guide' IS NULL;
    BEGIN
        PERFORM public.student_career_guidance('delete',revision,version);
        ASSERT false,'Cross-account deletion';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    ASSERT public.student_career_guidance('read')=state;
    BEGIN
        PERFORM public.student_career_guidance('check',revision,version,NULL,9,true);
        ASSERT false,'Out-of-range step';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    state:=public.student_career_guidance('check',revision,version,NULL,8,true);
    ASSERT state->'completed'='[8]' AND (state->>'revision')::uuid<>revision;
    BEGIN
        PERFORM public.student_career_guidance('save',revision,version,guide);
        ASSERT false,'Stale replacement';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    state:=public.student_career_guidance('check',(state->>'revision')::uuid,version,NULL,8,false);
    ASSERT state->'completed'='[]';
    UPDATE public.students SET extracted_skills_text='SQL, Excel, Python' WHERE id=student;
    ASSERT (public.student_career_guidance('read')->>'outdated')::boolean;
    BEGIN
        PERFORM public.student_career_guidance('save',(state->>'revision')::uuid,version,guide);
        ASSERT false,'Outdated skills';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    state:=public.student_career_guidance('read');
    state:=public.student_career_guidance('delete',(state->>'revision')::uuid,state->>'skillsVersion');
    ASSERT state->>'guide' IS NULL AND state->'completed'='[]';
    ASSERT (SELECT extracted_skills_text FROM public.students WHERE id=student)='SQL, Excel, Python';
END;
$test$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.s1')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    BEGIN
        PERFORM public.student_career_guidance('read');
        ASSERT false,'Inactive student';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$inactive$;
SELECT 'Private career guidance, role checks, revisions and progress passed' AS result;
ROLLBACK;
