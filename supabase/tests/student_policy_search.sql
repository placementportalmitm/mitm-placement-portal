-- Staging regression. All users, document metadata and decisions roll back.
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
        PERFORM public.tpo_rulebook();
        RAISE EXCEPTION 'Anonymous access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    second_drive uuid := gen_random_uuid();
    hr uuid := current_setting('qa.hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    applicants uuid[] := ARRAY[current_setting('qa.s1')::uuid,current_setting('qa.s2')::uuid,current_setting('qa.s3')::uuid];
    person uuid;
    rules record;
    receipt uuid;
    old_rev text;
    new_rev text;
    published jsonb;
    reply jsonb;
    changed text[];
    v extensions.vector := array_fill(1::real,ARRAY[768])::extensions.vector;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(current_setting('qa.other_hr')::uuid,true);
    FOR i IN 1..3 LOOP
        PERFORM public.verify_student_academics(applicants[i],'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    SELECT id,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '1 day'
    FROM unnest(ARRAY[drive,second_drive]) AS j(id);

    FOREACH person IN ARRAY ARRAY[hr,applicants[1]] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.tpo_rulebook('publish',2,ARRAY['test']);
            RAISE EXCEPTION 'Non-TPO published';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    FOREACH person IN ARRAY ARRAY[hr,tpo] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.student_policy_search('prepare');
            RAISE EXCEPTION 'Wrong actor asked a question';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',applicants[1]::text,true);
    SELECT * INTO STRICT rules FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(applicants[1],drive,rules.version,rules.rules) RETURNING id INTO receipt;
    old_rev:=public.student_policy_search('prepare')->>'revision';
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.tpo_rulebook('publish',rules.version,ARRAY['Demo','demo']);
        RAISE EXCEPTION 'Duplicates accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    changed:=ARRAY['Check the robotics lab notice on Friday.', 'Report to the auditorium.'];
    published:=public.tpo_rulebook('publish',rules.version,changed);
    ASSERT (published->>'version')::int=rules.version+1 AND published->'history'->0->'rules'=to_jsonb(rules.rules);
    ASSERT published->>'indexed'='0';
    published:=public.tpo_rulebook('index',rules.version+1,changed,jsonb_build_array(v::text::jsonb,v::text::jsonb));
    ASSERT published->>'indexed'='2';
    BEGIN
        PERFORM public.tpo_rulebook('publish',rules.version,ARRAY['stale change']);
        RAISE EXCEPTION 'Overwrote another TPO';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',applicants[1]::text,true);
    ASSERT EXISTS(SELECT FROM public.applications WHERE id=receipt AND accepted_rules=rules.rules
        AND rules_version=rules.version AND rules_accepted_at IS NOT NULL);
    BEGIN
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
            VALUES(applicants[1],second_drive,rules.version,rules.rules);
        RAISE EXCEPTION 'Old acknowledgement accepted';
    EXCEPTION WHEN SQLSTATE 'PRA02' THEN NULL; END;
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(applicants[1],second_drive,rules.version+1,changed);
    BEGIN
        PERFORM public.student_policy_search('confirm',NULL,NULL,old_rev);
        RAISE EXCEPTION 'Stale citation';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    new_rev:=public.student_policy_search('prepare')->>'revision';
    ASSERT old_rev<>new_rev;
    reply:=public.student_policy_search('search','robotics',v,new_rev);
    ASSERT reply->'hits'->0->>'rule'=changed[1] AND abs((reply->'hits'->0->>'score')::float8-2.0/61)<1e-10;
    ASSERT reply->'hits'->1->>'fts_rank' IS NULL AND reply->'hits'->1->>'semantic_rank'='1';
    ASSERT public.student_policy_search('search','zoology',NULL,new_rev)->'hits'='[]'::jsonb;
    ASSERT public.student_policy_search('search','auditorium',NULL,new_rev)->'hits'->0->>'rule'=changed[2];
    FOR i IN 1..6 LOOP PERFORM public.student_policy_search('prepare'); END LOOP;
    BEGIN
        PERFORM public.student_policy_search('prepare');
        RAISE EXCEPTION 'Rate limit missing';
    EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
END;
$checks$;
ROLLBACK;
