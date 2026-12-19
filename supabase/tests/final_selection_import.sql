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
        PERFORM public.preview_final_selection(current_setting('qa.drive')::uuid,1,ARRAY['4MH23CS081']);
        RAISE EXCEPTION 'Anonymous preview';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$guest$;

SET LOCAL ROLE authenticated;
DO $selection$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    other_hr uuid := current_setting('qa.other_hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    student uuid := current_setting('qa.s1')::uuid;
    person uuid;
    rules record;
    other_drive uuid := gen_random_uuid();
    expires timestamptz := now()+interval '3 days';
    pdf text := encode('%PDF-1.4 fixture'::bytea,'base64');
    usns text[] := ARRAY['4MH23CS081','4MH23CS082','4MH23CS083'];
    batch jsonb;
    bad jsonb;
    locked uuid;
    other_offer uuid;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(other_hr,true);
    FOR i IN 1..2 LOOP
        PERFORM public.verify_student_academics(current_setting('qa.s'||i)::uuid,'4MH23CS08'||i,'8',0,'CSE');
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES (drive,hr,'Analyst','SQL',6,'Mass','{CSE}',now()+interval '1 day');
    FOREACH person IN ARRAY ARRAY[student,current_setting('qa.s2')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(person,drive,rules.version,rules.rules);
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    SELECT jsonb_agg(row_data || jsonb_build_object('pdf',pdf) ORDER BY row_data->>'student_id') INTO batch
    FROM jsonb_array_elements(public.preview_final_selection(drive,1,usns)) row_data;
    ASSERT jsonb_array_length(batch)=2 AND batch->0->>'problem' IS NULL AND batch->1->>'problem' IS NULL;
    ASSERT NOT EXISTS (SELECT FROM public.placement_offers WHERE job_id=drive);

    FOREACH person IN ARRAY ARRAY[student,other_hr,tpo] LOOP
        PERFORM set_config('request.jwt.claim.sub',person::text,true);
        BEGIN
            PERFORM public.preview_final_selection(drive,1,usns);
            ASSERT false, 'Unauthorized preview';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN
            PERFORM public.issue_final_selection(drive,1,6,expires,batch);
            ASSERT false, 'Unauthorized issuance';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    FOREACH bad IN ARRAY ARRAY[
        '[]'::jsonb, batch || (batch->0), jsonb_set(batch,'{1,usn}',batch->0->'usn'),
        jsonb_set(batch,'{1,usn}','"000"'), jsonb_set(batch,'{1,full_name}','"Impostor"'),
        jsonb_set(batch,'{1,updated_at}',to_jsonb(expires)), jsonb_set(batch,'{1,status}','"rejected"'),
        jsonb_set(batch,'{1,pdf}','"bm90YXBkZg=="')
    ] LOOP
        BEGIN
            PERFORM public.issue_final_selection(drive,1,6,expires,bad);
            ASSERT false, 'Bad selection was accepted';
        EXCEPTION WHEN raise_exception THEN NULL; END;
    END LOOP;
    BEGIN
        PERFORM public.issue_final_selection(drive,2,6,expires,batch);
        ASSERT false, 'Stale drive';
    EXCEPTION WHEN raise_exception THEN NULL; END;
    BEGIN
        PERFORM public.issue_final_selection(drive,1,6,now(),batch);
        ASSERT false, 'Expired letters';
    EXCEPTION WHEN SQLSTATE 'PLO03' THEN NULL; END;

    -- A competing recruiter makes an offer to the LAST student after preview.
    locked := (batch->1->>'student_id')::uuid;
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES(other_drive,other_hr,'Engineer','SQL',8,'Dream','{CSE}',now()+interval '2 days');
    PERFORM set_config('request.jwt.claim.sub',locked::text,true);
    INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
    VALUES(locked,other_drive,rules.version,rules.rules);
    PERFORM set_config('request.jwt.claim.sub',other_hr::text,true);
    BEGIN
        PERFORM public.issue_final_selection(other_drive,1,6,expires,batch);
        ASSERT false, 'Cross-drive application';
    EXCEPTION WHEN raise_exception THEN NULL; END;
    SELECT public.issue_placement_offer(id,8,pdf,expires) INTO STRICT other_offer
    FROM public.applications WHERE job_id=other_drive AND student_id=locked;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT public.preview_final_selection(drive,1,ARRAY[batch->1->>'usn'])->0->>'problem'='Pending offer';
    BEGIN
        PERFORM public.issue_final_selection(drive,1,6,expires,batch);
        ASSERT false, 'Pending offer bypassed';
    EXCEPTION WHEN SQLSTATE 'PLO01' THEN NULL; END;
    ASSERT NOT EXISTS (SELECT FROM public.placement_offers WHERE job_id=drive);
    ASSERT (SELECT count(*) FROM public.applications WHERE job_id=drive AND status='applied')=2;

    BEGIN
        PERFORM set_config('request.jwt.claim.sub',locked::text,true);
        PERFORM public.respond_to_placement_offer(other_offer,true);
        PERFORM set_config('request.jwt.claim.sub',hr::text,true);
        ASSERT public.preview_final_selection(drive,1,ARRAY[batch->1->>'usn'])->0->>'problem'='Already placed';
        PERFORM public.issue_final_selection(drive,1,6,expires,batch);
        ASSERT false, 'Accepted offer bypassed';
    EXCEPTION WHEN SQLSTATE 'PLO01' THEN NULL; END; -- rolls back acceptance

    PERFORM set_config('request.jwt.claim.sub',locked::text,true);
    PERFORM public.respond_to_placement_offer(other_offer,false);
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    BEGIN
        PERFORM public.issue_final_selection(drive,1,6,expires,batch);
        ASSERT false, 'Revoked recruiter issued offers';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    ASSERT public.issue_final_selection(drive,1,6,expires,batch)=2;
    ASSERT (SELECT count(*) FROM public.placement_offers WHERE job_id=drive AND public.read_offer_letter(id)=pdf)=2;
    ASSERT (SELECT count(*) FROM public.applications WHERE job_id=drive AND status='offered')=2;
    BEGIN
        PERFORM public.issue_final_selection(drive,1,6,expires,batch);
        ASSERT false, 'Batch replayed';
    EXCEPTION WHEN raise_exception THEN NULL; END;
END;
$selection$;
ROLLBACK;
