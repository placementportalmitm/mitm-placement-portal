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
END;
$setup$;

SET LOCAL ROLE anon;
DO $$
BEGIN
    BEGIN
        PERFORM public.review_marks_cards(NULL,NULL,NULL,true,NULL);
        RAISE EXCEPTION 'Anonymous access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
    who uuid;
    student uuid := current_setting('qa.s1')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    snapshot jsonb := jsonb_build_object('usn','4MH23CS081','branch','CSE','backlogs',0,
        'tenth',90,'twelfth',92,'degree',8,'tenthFile',student||'/tenth/'||student||'.pdf',
        'twelfthFile',student||'/twelfth/'||student||'.pdf','degreeFile',student||'/degree/'||student||'.pdf',
        'reviewId',NULL,'verifiedAt',NULL);
    readings jsonb := '{"tenth":{"method":"ocr","value":90},"twelfth":{"method":"text","value":91},"degree":{"method":"manual","value":null}}';
    reviewed jsonb;
BEGIN
    FOREACH who IN ARRAY ARRAY[student,current_setting('qa.hr')::uuid] LOOP
        PERFORM set_config('request.jwt.claim.sub',who::text,true);
        BEGIN
            PERFORM public.review_marks_cards(student,snapshot,readings,true,'Check all records');
            RAISE EXCEPTION 'Student or recruiter allowed';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM 1 FROM recruvia_private.marks_reviews;
        RAISE EXCEPTION 'Direct audit access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.review_marks_cards(student,snapshot,readings,true,'');
        RAISE EXCEPTION 'Unexplained mismatch';
    EXCEPTION WHEN SQLSTATE 'PJV02' THEN NULL; END;
    BEGIN
        PERFORM public.review_marks_cards(student,snapshot,readings-'degree',true,'Checked with original');
        RAISE EXCEPTION 'Missing reading';
    EXCEPTION WHEN SQLSTATE 'PJV02' THEN NULL; END;
    BEGIN
        PERFORM public.review_marks_cards(student,snapshot||'{"degreeFile":null}',readings,true,'Reviewed original');
        RAISE EXCEPTION 'Stale file';
    EXCEPTION WHEN SQLSTATE 'PJV03' THEN NULL; END;
    IF public.review_marks_cards(student,snapshot,readings,true,'Checked original PDF') IS NULL THEN
        RAISE EXCEPTION 'Could not verify';
    END IF;
    reviewed := public.current_marks_review(student);
    IF reviewed #>> '{results,twelfth,status}' IS DISTINCT FROM 'mismatch'
        OR reviewed #>> '{results,degree,status}' IS DISTINCT FROM 'manual'
        OR reviewed #>> '{results,tenth,status}' IS DISTINCT FROM 'match'
        OR NOT EXISTS(SELECT FROM public.students WHERE id=student AND academic_verified_by=tpo AND twelfth_percentage=92)
    THEN RAISE EXCEPTION 'Incorrect audit or modified marks'; END IF;
    BEGIN
        PERFORM public.review_marks_cards(student,snapshot,readings,false,'Stale officer action');
        RAISE EXCEPTION 'Concurrent decision succeeded';
    EXCEPTION WHEN SQLSTATE 'PJV03' THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF public.current_marks_review(student) IS NOT NULL THEN RAISE EXCEPTION 'Private note leaked'; END IF;
    UPDATE public.students SET tenth_percentage=89 WHERE id=student;
    IF EXISTS (SELECT FROM public.students WHERE id=student AND
        (academic_verified_at IS NOT NULL OR marks_review_id IS NOT NULL)) THEN RAISE EXCEPTION 'Edited mark still approved'; END IF;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    snapshot := snapshot || '{"tenth":89}';
    PERFORM public.review_marks_cards(student,snapshot,readings,true,'Checked original PDF');
    SELECT snapshot || jsonb_build_object('verifiedAt',academic_verified_at,'reviewId',marks_review_id)
        INTO snapshot FROM public.students WHERE id=student;
    PERFORM public.review_marks_cards(student,snapshot,readings,false,'Correct the percentage');
    IF EXISTS(SELECT FROM public.students WHERE id=student AND academic_verified_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Correction did not revoke approval';
    END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.s2'),true);
    IF public.current_marks_review(student) IS NOT NULL THEN RAISE EXCEPTION 'Cross student access'; END IF;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF public.current_marks_review(student) IS DISTINCT FROM '{"note":"Correct the percentage"}'::jsonb THEN
        RAISE EXCEPTION 'Wrong correction message';
    END IF;
    UPDATE public.students SET tenth_percentage=90 WHERE id=student;
    snapshot := snapshot || '{"tenth":90,"verifiedAt":null,"reviewId":null}';
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    readings := readings || '{"twelfth":{"method":"text","value":92},"degree":{"method":"ocr","value":8}}';
    PERFORM public.review_marks_cards(student,snapshot,readings,true,NULL);
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    UPDATE public.students SET degree_marks_url=NULL WHERE id=student;
    IF EXISTS (SELECT FROM public.students WHERE id=student AND academic_verified_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Changed file still approved';
    END IF;
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    BEGIN
        PERFORM public.review_marks_cards(student,snapshot||'{"degreeFile":null}',
            readings||'{"degree":{"method":"missing","value":null}}',true,'Missing document');
        RAISE EXCEPTION 'Approved missing PDF';
    EXCEPTION WHEN SQLSTATE 'PJV02' THEN NULL; END;
END $$;
ROLLBACK;
