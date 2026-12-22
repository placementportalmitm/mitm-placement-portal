-- Staging only. Temporary accounts and edits roll back at the end.
BEGIN;
DO $setup$
DECLARE
    label text;
    uid uuid;
BEGIN
    FOREACH label IN ARRAY ARRAY['student','peer','hr','tpo'] LOOP
        uid := gen_random_uuid();
        PERFORM set_config('pro.' || label, uid::text, true);
        INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES(
            uid,uid::text || '@example.invalid',jsonb_build_object('role',CASE WHEN label='hr' THEN 'hr' ELSE 'student' END));
        IF label='tpo' THEN UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=uid;
        ELSIF label='peer' THEN INSERT INTO public.students(id,full_name,usn,department,cgpa)
            VALUES(uid,'Another Student','4MH23CS071','CSE',7);
        END IF;
    END LOOP;
END;
$setup$;
SET LOCAL ROLE anon;
DO $anon$
BEGIN
    BEGIN
        PERFORM * FROM public.student_professional_profiles;
        RAISE EXCEPTION 'Anonymous read';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$anon$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    owner_id uuid := current_setting('pro.student')::uuid;
    label text;
    core jsonb := jsonb_build_object('id',owner_id,'full_name','Test Student','usn','4MH23CS070',
        'branch','CSE','department','CSE','cgpa',8,'active_backlogs',0,'current_semester',6,
        'extracted_skills_text','React, SQL','skills_embedding',array_fill(1::real,ARRAY[3072]));
    details jsonb := '{"projects":[{"title":"Dashboard","description":"Used React"}],
        "internships":[{"title":"Data intern","description":"Used SQL"}],"certifications":["Cloud"],
        "achievements":["Award"],"languages":["Kannada","English"],"github_url":"https://github.com/example",
        "linkedin_url":"https://www.linkedin.com/in/example","portfolio_url":"https://example.org"}';
    bad jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    PERFORM public.save_student_profile(core || '{"expected_graduation_year":2027,"graduation_year":2031}',details);
    ASSERT EXISTS(SELECT FROM public.students WHERE id=owner_id AND expected_graduation_year=2027 AND graduation_year IS NULL);
    BEGIN
        PERFORM public.save_student_profile(core || '{"expected_graduation_year":27}',details);
        ASSERT false,'Accepted an ambiguous graduation year';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.save_student_profile(core,details);
    ASSERT EXISTS(SELECT FROM public.students WHERE id=owner_id AND expected_graduation_year=2027);
    IF NOT EXISTS(SELECT FROM public.student_professional_profiles WHERE student_id=owner_id
        AND projects=details->'projects' AND internships=details->'internships' AND languages=ARRAY['Kannada','English'])
        THEN RAISE EXCEPTION 'Missing saved details'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('pro.tpo'),true);
    PERFORM public.verify_student_academics(owner_id,'4MH23CS070',8,0,'CSE');
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    PERFORM public.save_student_profile(core-'skills_embedding',details || '{"achievements":["Edited"]}');
    IF NOT EXISTS(SELECT FROM public.students WHERE id=owner_id AND academic_verified_at IS NOT NULL
        AND skills_embedding IS NOT NULL) THEN RAISE EXCEPTION 'Professional edit changed academic review or matching'; END IF;
    FOREACH bad IN ARRAY ARRAY[
        '{"github_url":"https://github.com.example.org/name"}'::jsonb, '{"linkedin_url":"https://example.com/in/fake"}',
        '{"portfolio_url":"javascript:alert(1)"}', '{"portfolio_url":"https://user@example.com"}',
        '{"projects":[{"description":"Missing title"}]}', '{"internships":[{"title":" ","description":"Test"}]}'
    ] LOOP
        BEGIN
            PERFORM public.save_student_profile(core || '{"full_name":"Should roll back"}',details || bad);
            RAISE EXCEPTION 'Invalid professional data saved';
        EXCEPTION WHEN check_violation THEN NULL; END;
    END LOOP;
    IF NOT EXISTS(SELECT FROM public.students WHERE id=owner_id AND full_name='Test Student')
        THEN RAISE EXCEPTION 'Partial save'; END IF;
    FOREACH label IN ARRAY ARRAY['peer','hr','tpo'] LOOP
        PERFORM set_config('request.jwt.claim.sub',current_setting('pro.' || label),true);
        IF EXISTS(SELECT FROM public.student_professional_profiles WHERE student_id=owner_id)
            THEN RAISE EXCEPTION 'Profile read across accounts'; END IF;
        UPDATE public.student_professional_profiles SET projects='[]' WHERE student_id=owner_id;
        IF FOUND THEN RAISE EXCEPTION 'Cross-account edit'; END IF;
        BEGIN
            PERFORM public.save_student_profile(core,details);
            RAISE EXCEPTION 'Foreign profile save';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    PERFORM public.save_student_profile(core-'skills_embedding','{}');
    IF NOT EXISTS(SELECT FROM public.student_professional_profiles WHERE student_id=owner_id AND github_url IS NULL
        AND projects='[]' AND cardinality(languages)=0) THEN RAISE EXCEPTION 'Could not clear optional fields'; END IF;
END;
$checks$;
RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('pro.student')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    IF EXISTS(SELECT FROM public.student_professional_profiles) THEN RAISE EXCEPTION 'Inactive account read'; END IF;
END;
$inactive$;
RESET ROLE;
SELECT 'Professional profile checks passed' AS result;
ROLLBACK;
