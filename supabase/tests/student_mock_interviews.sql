-- Staging only. Synthetic identities and document metadata roll back.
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
        PERFORM public.mock_interview(gen_random_uuid(),'hr','history');
        ASSERT false,'Anonymous history';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $practice$
DECLARE
    drive uuid:=current_setting('qa.drive')::uuid;
    hr uuid:=current_setting('qa.hr')::uuid;
    tpo uuid:=current_setting('qa.tpo')::uuid;
    student uuid:=current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    app uuid;
    attempt uuid:=gen_random_uuid();
    reviews jsonb;
    past jsonb;
    action text;
    invalid jsonb;
    enhanced jsonb;
    revision jsonb;
    updated jsonb;
    second uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.verify_student_academics(student,'4MH23CS081','8',0,'CSE');
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,required_skills)
    VALUES(drive,hr,'Analyst','Write queries',6,'Mass','{CSE}',now()+interval '1 day','{SQL}');
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    SELECT * INTO STRICT rules FROM public.current_placement_rules();
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
    VALUES(student,drive,rules.version,rules.rules) RETURNING id INTO app;
    PERFORM set_config('qa.application',app::text,true);
    ASSERT public.mock_interview(app,'technical','prepare') =
        '{"title":"Analyst","description":"Write queries","skills":["SQL"]}'::jsonb;
    ASSERT public.mock_interview(app,'technical','history')='[]';
    SELECT jsonb_agg(jsonb_build_object('question','Question '||n,'score',n,'strength','Strength',
        'improve','Improve','example','Example')) INTO reviews FROM generate_series(1,3) AS n;
    past:=public.mock_interview(app,'technical','save',attempt,reviews);
    ASSERT jsonb_array_length(past)=1 AND past->0->'reviews'=reviews;
    ASSERT past=public.mock_interview(app,'technical','save',attempt,reviews);
    ASSERT public.mock_interview(app,'hr','history')='[]';
    ASSERT public.mock_interview(app,'hr','delete',attempt)='[]';
    BEGIN
        PERFORM public.mock_interview(app,'technical','save',attempt,jsonb_set(reviews,'{0,score}','10'));
        ASSERT false,'Replaced a saved attempt';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    FOREACH invalid IN ARRAY ARRAY[NULL,'[]'::jsonb,reviews-0,jsonb_set(reviews,'{1,score}','11'),
        jsonb_set(reviews,'{2,answer}','"private"'),reviews#-'{2,example}'] LOOP
        BEGIN
            PERFORM public.mock_interview(app,'hr','save',gen_random_uuid(),invalid);
            ASSERT false,'Malformed review';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END LOOP;
    BEGIN
        PERFORM public.mock_interview(app,'invalid','prepare');
        ASSERT false,'Unexpected track';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    FOREACH person IN ARRAY ARRAY[hr,tpo,current_setting('qa.s2')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        FOREACH action IN ARRAY ARRAY['prepare','save','history','delete','retry'] LOOP
            BEGIN
                PERFORM public.mock_interview(app,'technical',action,attempt,reviews);
                ASSERT false,'Unauthorized practice';
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    BEGIN
        PERFORM 1 FROM recruvia_private.mock_interviews;
        ASSERT false,'Direct table access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.mock_interview(drive,'technical','prepare');
        ASSERT false,'A job ID alone is insufficient';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    FOR i IN 2..8 LOOP PERFORM public.mock_interview(app,'hr','prepare'); END LOOP;
    BEGIN
        PERFORM public.mock_interview(app,'technical','prepare');
        ASSERT false,'Exceeded request budget';
    EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
    ASSERT public.mock_interview(app,'technical','history')=past;
    SELECT jsonb_agg(value || jsonb_build_object('score',6,'coach',jsonb_build_object(
        'level','Standard','marks',jsonb_build_array(2,1,2,1),'skill','SQL','followUp','How did you check?',
        'reasons',jsonb_build_array('Good','Explain','Good','Be specific'))))
    INTO enhanced FROM jsonb_array_elements(reviews);
    FOREACH invalid IN ARRAY ARRAY[
        jsonb_set(enhanced,'{0,score}','8'),
        jsonb_set(enhanced,'{0,coach,marks}','[2,1,3,0]'),
        enhanced #- '{0,coach,reasons,0}',
        jsonb_set(enhanced,'{1,coach,answer}','"raw input"'),
        jsonb_set(enhanced,'{0,retry}',enhanced->0),
        enhanced #- '{1,coach}'
    ] LOOP
        BEGIN
            PERFORM public.mock_interview(app,'technical','save',second,invalid);
            ASSERT false,'Invalid coaching';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END LOOP;
    PERFORM public.mock_interview(app,'technical','save',second,enhanced);
    revision:=jsonb_build_object('index',1,'review',jsonb_set(jsonb_set(enhanced->1,'{coach,marks}','[3,3,2,1]'),'{score}','9'));
    BEGIN
        PERFORM public.mock_interview(app,'technical','retry',attempt,revision);
        ASSERT false,'No revision of a legacy review';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    BEGIN
        PERFORM public.mock_interview(app,'hr','retry',second,revision);
        ASSERT false,'Wrong track';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    BEGIN
        PERFORM public.mock_interview(app,'technical','retry',second,jsonb_set(revision,'{review,answer}','"draft"'));
        ASSERT false,'Unexpected answer';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    updated:=public.mock_interview(app,'technical','retry',second,revision);
    ASSERT updated=public.mock_interview(app,'technical','retry',second,revision);
    ASSERT EXISTS (SELECT FROM jsonb_array_elements(updated)
        WHERE value->>'id'=second::text AND value#>'{reviews,1,retry}'=revision->'review'
            AND (value->'reviews' #- '{1,retry}')=enhanced);
    FOREACH invalid IN ARRAY ARRAY[jsonb_set(revision,'{review,strength}','"Changed"'),
        jsonb_set(revision,'{review,question}','"Other question"'),jsonb_set(revision,'{review,coach,level}','"Guided"')] LOOP
        BEGIN
            PERFORM public.mock_interview(app,'technical','retry',second,invalid);
            ASSERT false,'Changed retry';
        EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    END LOOP;
    ASSERT public.mock_interview(app,'technical','delete',second)=past;
    ASSERT public.mock_interview(app,'technical','delete',attempt)='[]';
    FOR i IN 1..31 LOOP
        past:=public.mock_interview(app,'hr','save',gen_random_uuid(),reviews);
    END LOOP;
    ASSERT jsonb_array_length(past)=30;
    ASSERT (SELECT status='applied' FROM public.applications WHERE id=app);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    UPDATE public.applications SET status='rejected' WHERE id=app;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    ASSERT public.mock_interview(app,'hr','history')=past;
END;
$practice$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.s1')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    BEGIN
        PERFORM public.mock_interview(current_setting('qa.application')::uuid,'hr','history');
        ASSERT false,'Inactive student';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$inactive$;
SELECT 'Student-only mock interview history, limits and retention passed' AS result;
ROLLBACK;
