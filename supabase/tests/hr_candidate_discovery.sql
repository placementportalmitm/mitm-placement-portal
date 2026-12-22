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
        PERFORM public.discover_applicants(current_setting('qa.drive')::uuid,'SQL');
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
    v extensions.vector := array_fill(1::real,ARRAY[3072])::extensions.vector;
    result jsonb;
    hits jsonb;
    before_rows jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(current_setting('qa.other_hr')::uuid,true);
    FOR i IN 1..3 LOOP
        PERFORM public.verify_student_academics(applicants[i],'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;
    FOR i IN 1..3 LOOP
        PERFORM set_config('request.jwt.claim.sub',applicants[i]::text,true);
        UPDATE public.students SET extracted_skills_text=(ARRAY['React.js, Node.js, Postgres, C++','TypeScript, Kubernetes','JavaScript, React, C#, .NET'])[i],
            skills_embedding=CASE i WHEN 1 THEN (array_fill(1::real,ARRAY[2400])||array_fill(0::real,ARRAY[672]))::extensions.vector
                WHEN 2 THEN v END WHERE id=applicants[i];
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    SELECT id,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '1 day'
    FROM unnest(ARRAY[drive,second_drive]) AS j(id);
    FOREACH person IN ARRAY applicants LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,rules.version,rules.rules);
        IF person=applicants[2] THEN
            INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
            VALUES(person,second_drive,rules.version,rules.rules);
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    SELECT jsonb_agg(to_jsonb(a) ORDER BY id) INTO before_rows FROM public.applications a WHERE job_id=drive;
    result:=public.discover_applicants(drive,'Find React and PostgreSQL developers',v);
    hits:=result->'hits';
    ASSERT result->>'profiles'='3' AND result->>'indexed'='2' AND jsonb_array_length(hits)=3,'Pool';
    ASSERT hits->0->>'fts_rank'='1' AND hits->0->>'semantic_rank'='2' AND
        (hits->0->'evidence') @> '["React.js","Postgres"]'::jsonb,'Dual match first';
    ASSERT abs((hits->0->>'score')::float8 - (1.0/61+1.0/62)) < 1e-10,'Equal-weight RRF';
    ASSERT hits->1->>'fts_rank' IS NULL AND hits->1->>'semantic_rank'='1','Semantic-only hit';
    ASSERT hits->2->>'fts_rank'='2' AND hits->2->>'semantic_rank' IS NULL,'No vector still searchable';
    ASSERT result=public.discover_applicants(drive,'Find React and PostgreSQL developers',v),'Unstable ranking';
    ASSERT jsonb_array_length(public.discover_applicants(drive,'React')->'hits')=2,'FTS fallback';
    ASSERT jsonb_array_length(public.discover_applicants(second_drive,'React')->'hits')=0,'Drive isolation';
    ASSERT jsonb_array_length(public.discover_applicants(drive,'Java')->'hits')=0,'JavaScript overmatch';
    ASSERT jsonb_array_length(public.discover_applicants(drive,'C++')->'hits')=1,'C++ distinct';
    ASSERT jsonb_array_length(public.discover_applicants(drive,'C# .NET')->'hits')=1,'C# distinct';
    ASSERT jsonb_array_length(public.discover_applicants(drive,'Zoology',array_fill(-1::real,ARRAY[3072])::extensions.vector)->'hits')=0;
    ASSERT (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.applications a WHERE job_id=drive)=before_rows,'Changed applicant data';
    BEGIN
        PERFORM public.discover_applicants(drive,'React','[1,0]'::extensions.vector);
        RAISE EXCEPTION 'Wrong dimensions';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.discover_applicants(drive,' ');
        RAISE EXCEPTION 'Empty query';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    FOREACH person IN ARRAY ARRAY[applicants[1],tpo,current_setting('qa.other_hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.discover_applicants(drive,'React',v);
            RAISE EXCEPTION 'Foreign search';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.discover_applicants(drive,'React');
        RAISE EXCEPTION 'Revoked HR';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$checks$;
ROLLBACK;
