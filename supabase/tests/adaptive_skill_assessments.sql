-- Staging only. Synthetic identities and document metadata roll back.
BEGIN;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    ASSERT NOT has_function_privilege('anon','public.student_preparation(uuid,text,text,date,text,boolean,int,date)','execute');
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
            VALUES(person,'Demo Student','4MH23CS06'||right(actor,1),'CSE',8,6,90,92);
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
    next_id uuid;
    prep jsonb;
    day_key date;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,required_skills)
    VALUES(drive,hr,'Analyst','Build weekly reports',7,'Mass','{CSE}',now()+interval '2 days','{SQL,Python}');
    ASSERT NOT has_function_privilege('anon','public.skill_assessment(uuid,text,text,text,uuid,jsonb,integer[])','execute');
    FOREACH actor IN ARRAY ARRAY[tpo,hr] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        BEGIN
            PERFORM public.student_preparation(drive,'v');
            ASSERT false,'Staff accessed study data';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.skill_assessment(drive,'Python','v');
            ASSERT false,'Staff accessed practice';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM 1 FROM recruvia_private.skill_quizzes;
        ASSERT false,'Direct access to keys';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    version:=public.student_skill_plan(drive,'read')->>'revision';
    SELECT jsonb_agg(jsonb_build_object('question','Problem '||n,'topic','Topic '||n,
        'choices',array['A','B','C','D'],'correct',0,'explanation','Explanation','revision','Practice topic '||n))
    INTO plan FROM generate_series(1,5) n;
    BEGIN
        PERFORM public.skill_assessment(drive,'Python',version,'create',null,plan-0);
        ASSERT false,'Malformed quiz';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    prep:=public.student_preparation(drive,version);
    day_key:=(prep->>'today')::date;
    ASSERT prep->'activity'='[]' AND prep->'practice'='[]' AND prep->'signals'='[]';
    BEGIN
        PERFORM public.student_preparation(drive,version,'learn',day_key,'Fabricated',true);
        ASSERT false,'Unknown skill';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.student_preparation(drive,version,'learn',day_key-1,'SQL',true);
        ASSERT false,'Wrong day';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    BEGIN
        PERFORM public.student_preparation(drive,version,'settings',day_key,'SQL',NULL,30,day_key-1);
        ASSERT false,'Past goal';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.student_preparation(drive,version,'settings',day_key,'SQL',NULL,60,day_key+3);
    PERFORM public.student_preparation(drive,version,'learn',day_key,'SQL',true);
    prep:=public.student_preparation(drive,version,'exercise',day_key,'SQL',true);
    ASSERT prep#>>'{settings,minutes}'='60' AND prep#>>'{settings,focus}'='SQL';
    ASSERT prep#>>'{activity,0,learned}'='true' AND prep#>>'{activity,0,exercised}'='true';
    prep:=public.student_preparation(drive,version,'exercise',day_key,'SQL',false);
    ASSERT prep#>>'{activity,0,learned}'='true' AND prep#>>'{activity,0,exercised}'='false';
    BEGIN
        PERFORM 1 FROM recruvia_private.preparation_activity;
        ASSERT false,'Table access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ASSERT public.skill_assessment(drive,'SQL',version,'create',null,plan)->>'active' IS NOT NULL;
    BEGIN
        PERFORM public.skill_assessment(drive,'Python','stale','create',null,plan);
        ASSERT false,'Stale quiz';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    state:=public.skill_assessment(drive,'Python',version,'create',null,plan);
    ASSERT state->>'level'='Foundation' AND state->'active'->'questions'->0=(plan->0)-ARRAY['topic','correct','explanation','revision'];
    original:=(state->'active'->>'id')::uuid;
    ASSERT public.skill_assessment(drive,'Python',version)=state;
    PERFORM set_config('request.jwt.claim.sub',second_student::text,true);
    ASSERT public.skill_assessment(drive,'Python',version)->>'active' IS NULL;
    prep:=public.student_preparation(drive,public.student_skill_plan(drive,'read')->>'revision');
    ASSERT prep->'activity'='[]' AND prep->'practice'='[]' AND prep->>'settings' IS NULL;
    BEGIN
        PERFORM public.skill_assessment(drive,'Python',version,'submit',original,null,ARRAY[0,0,0,0,0]);
        ASSERT false,'Foreign quiz';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM public.skill_assessment(drive,'Python',version,'submit',original,null,ARRAY[1,1,1,2,4]);
        ASSERT false,'Invalid answer';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    state:=public.skill_assessment(drive,'Python',version,'submit',original,null,ARRAY[0,2,2,2,0]);
    ASSERT state->'last'->>'score'='40' AND state->>'level'='Foundation' AND state->>'total'='1';
    BEGIN
        PERFORM public.skill_assessment(drive,'Python',version,'submit',original,null,ARRAY[0,0,0,0,0]);
        ASSERT false,'Regraded';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    ASSERT jsonb_array_length(state->'topics')=3;
    prep:=public.student_preparation(drive,version);
    ASSERT jsonb_array_length(prep->'practice')=2 AND NOT prep::text LIKE '%correct%';
    BEGIN
        PERFORM public.skill_assessment(drive,'Python',version,'create',original,
            replace(replace(plan::text,'Problem','Different'),'Topic','Unexpected')::jsonb);
        ASSERT false,'Skipped weak topics';
    EXCEPTION WHEN SQLSTATE 'PT422' THEN NULL; END;
    FOR round IN 1..2 LOOP
        BEGIN
            PERFORM public.skill_assessment(drive,'Python',version,'create',original,
                replace(plan::text,'Problem','  PROBLEM  ')::jsonb);
            ASSERT false,'Reused prior question';
        EXCEPTION WHEN SQLSTATE 'PT422' THEN NULL; END;
        state:=public.skill_assessment(drive,'Python',version,'create',original,replace(plan::text,'Problem','New '||round)::jsonb);
        next_id:=(state->'active'->>'id')::uuid;
        state:=public.skill_assessment(drive,'Python',version,'submit',next_id,null,ARRAY[0,0,0,0,2]);
        ASSERT state->'last'->>'score'='80';
        ASSERT state->>'level'=(CASE WHEN round=1 THEN 'Applied' ELSE 'Challenge' END);
        original:=next_id;
    END LOOP;
    ASSERT jsonb_array_length(state->'topics')=1 AND state#>>'{topics,0,topic}'='Topic 5';
    ASSERT jsonb_array_length(state->'recentPrompts')=15;
    ASSERT state->>'total'='3' AND state->'history'->2->>'score'='40';
    ASSERT public.student_skill_plan(drive,'read')->>'plan' IS NULL;
END;
$plans$;
ROLLBACK;
