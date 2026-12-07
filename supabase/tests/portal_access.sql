-- Staging only. Run after student_campus_drive_details, with all test records rolled back.
BEGIN;
DO $setup$
DECLARE
    who text;
    account uuid;
BEGIN
    FOREACH who IN ARRAY ARRAY['student','peer','hr','other_hr','tpo'] LOOP
        account := gen_random_uuid();
        PERFORM set_config('qa.' || who, account::text, true);
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES(account,account::text || '@example.invalid',
            jsonb_build_object('role',CASE WHEN who IN ('hr','other_hr') THEN 'hr' ELSE 'student' END));
        IF who = 'tpo' THEN
            UPDATE public.users SET role='tpo', tpo_approved_at=now() WHERE id=account;
        ELSIF who IN ('hr','other_hr') THEN
            INSERT INTO public.recruiters(id,full_name,company_name,designation,company_website)
            VALUES(account,'QA Recruiter','Fixture Company','HR','https://example.org/careers');
        ELSE
            INSERT INTO public.students(id,full_name,usn,department,cgpa,skills_embedding)
            VALUES(account,'Fixture Student',CASE WHEN who='student' THEN 'QA00000091' ELSE 'QA00000092' END,
                'CSE',8,array_fill(1::real,ARRAY[3072])::extensions.vector);
        END IF;
    END LOOP;
    PERFORM set_config('qa.drive', gen_random_uuid()::text,true);
    PERFORM set_config('qa.hidden', gen_random_uuid()::text,true);
END;
$setup$;

SET LOCAL ROLE anon;
DO $anonymous$
BEGIN
    BEGIN
        PERFORM * FROM public.student_campus_drives();
        RAISE EXCEPTION 'Signed-out company lookup';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM id FROM public.jobs;
        RAISE EXCEPTION 'Anonymous drive reads are allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$anonymous$;

SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    hr uuid := current_setting('qa.hr')::uuid;
    student uuid := current_setting('qa.student')::uuid;
    drive uuid := current_setting('qa.drive')::uuid;
    hidden uuid := current_setting('qa.hidden')::uuid;
    score numeric;
BEGIN
    PERFORM set_config('request.jwt.claim.sub', current_setting('qa.tpo'),true);
    PERFORM public.review_recruiter(hr,true);
    PERFORM public.review_recruiter(current_setting('qa.other_hr')::uuid,true);
    PERFORM public.verify_student_academics(student,'QA00000091',8,0,'CSE');
    PERFORM public.verify_student_academics(current_setting('qa.peer')::uuid,'QA00000092',8,0,'CSE');
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,is_active,location,required_skills,requirement_embedding)
    VALUES(drive,hr,'Example','QA',5,'Mass','{CSE}',now()+interval '1 day',true,'Mysuru','{SQL,React}',array_fill(1::real,ARRAY[3072])::extensions.vector),
          (hidden,hr,'Closed','QA',5,'Mass','{CSE}',now()+interval '1 day',false,null,'{}',null);
    IF (SELECT count(*) FROM public.jobs WHERE id IN (drive,hidden)) <> 2 THEN RAISE EXCEPTION 'Owner drive access'; END IF;

    IF EXISTS(SELECT FROM public.student_campus_drives()) THEN RAISE EXCEPTION 'HR can use student directory'; END IF;

    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF NOT EXISTS(SELECT FROM public.student_campus_drives() d WHERE d.id=drive AND d.company_name='Fixture Company'
        AND d.company_website='https://example.org/careers' AND d.title='Example' AND d.description='QA'
        AND d.location='Mysuru' AND d.required_skills=ARRAY['SQL','React'] AND d.ctc_lpa=5 AND d.tier='Mass'
        AND d.allowed_departments=ARRAY['CSE'] AND d.min_cgpa IS NOT NULL AND d.max_backlogs_allowed IS NOT NULL
        AND d.is_active AND d.deadline>now() AND d.application_status IS NULL)
        THEN RAISE EXCEPTION 'Incomplete listing'; END IF;
    IF EXISTS(SELECT FROM public.student_campus_drives() WHERE id=hidden)
        OR EXISTS(SELECT FROM recruvia_private.drive_company(hidden)) THEN RAISE EXCEPTION 'Hidden company disclosed'; END IF;
    IF NOT EXISTS(SELECT FROM public.jobs WHERE id=drive) OR EXISTS(SELECT FROM public.jobs WHERE id=hidden)
        OR EXISTS(SELECT FROM public.recruiters WHERE id=hr) THEN RAISE EXCEPTION 'Student drive visibility'; END IF;
    INSERT INTO public.applications(student_id,job_id) VALUES(student,drive) RETURNING match_score INTO score;
    IF score IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'Vector scoring failed: %',score; END IF;
    UPDATE public.students SET skills_embedding=NULL WHERE id=student;
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive AND match_score IS NULL) THEN RAISE EXCEPTION 'Match refresh'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.peer'),true);
    IF EXISTS(SELECT FROM public.applications WHERE job_id=drive) OR EXISTS(SELECT FROM public.students WHERE id=student)
        THEN RAISE EXCEPTION 'Peer data exposed'; END IF;

    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.other_hr'),true);
    IF EXISTS(SELECT FROM public.jobs WHERE id=drive) OR EXISTS(SELECT FROM public.applications WHERE job_id=drive)
        OR EXISTS(SELECT FROM public.students WHERE id=student) THEN RAISE EXCEPTION 'Cross-company disclosure'; END IF;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive)
        OR NOT EXISTS(SELECT FROM public.students WHERE id=student)
        OR EXISTS(SELECT FROM public.students WHERE id=current_setting('qa.peer')::uuid) THEN RAISE EXCEPTION 'Applicant scope'; END IF;
    BEGIN
        PERFORM public.review_recruiter(hr,true);
        RAISE EXCEPTION 'HR self-approval';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        INSERT INTO storage.objects(bucket_id,name) VALUES ('offers','qa-'||drive::text||'.pdf');
        RAISE EXCEPTION 'Retired bucket accepts uploads';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    IF NOT EXISTS(SELECT FROM public.jobs WHERE id=hidden) OR NOT EXISTS(SELECT FROM public.students WHERE id=student)
        THEN RAISE EXCEPTION 'TPO lost oversight'; END IF;
    PERFORM public.review_recruiter(hr,false);
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    IF EXISTS(SELECT FROM public.jobs WHERE id=drive) OR EXISTS(SELECT FROM public.applications WHERE job_id=drive)
        OR EXISTS(SELECT FROM public.students WHERE id=student) THEN RAISE EXCEPTION 'Revoked HR retains reads'; END IF;
    UPDATE public.applications SET status='rejected' WHERE job_id=drive;
    IF FOUND THEN RAISE EXCEPTION 'Revoked HR retains edits'; END IF;
    UPDATE public.jobs SET is_active=true WHERE id=hidden;
    IF FOUND THEN RAISE EXCEPTION 'Revoked HR reopened drive'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.peer'),true);
    IF EXISTS(SELECT FROM public.student_campus_drives() WHERE id=drive)
        OR EXISTS(SELECT FROM recruvia_private.drive_company(drive)) THEN RAISE EXCEPTION 'Other student can see withdrawn listing'; END IF;
    IF EXISTS(SELECT FROM public.jobs WHERE id=drive) THEN RAISE EXCEPTION 'Unapproved listing'; END IF;
    BEGIN
        INSERT INTO public.applications(student_id,job_id) VALUES(current_setting('qa.peer')::uuid,drive);
        RAISE EXCEPTION 'Applied after revocation';
    EXCEPTION WHEN SQLSTATE 'PJD01' OR SQLSTATE 'PJE01' OR insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',student::text,true);
    IF NOT EXISTS(SELECT FROM public.student_campus_drives() WHERE id=drive AND application_status='applied'
        AND company_name='Fixture Company') THEN RAISE EXCEPTION 'Company missing from own history'; END IF;
    IF NOT EXISTS(SELECT FROM public.applications WHERE job_id=drive) OR NOT EXISTS(SELECT FROM public.jobs WHERE id=drive)
        THEN RAISE EXCEPTION 'Own history missing'; END IF;
END;
$checks$;

RESET ROLE;
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.student')::uuid;
-- A legacy approval flag without a TPO review must also fail closed.
UPDATE public.recruiters SET is_verified_by_tpo=true,approval_reviewed_at=NULL,approval_reviewed_by=NULL
    WHERE id=current_setting('qa.hr')::uuid;
SET LOCAL ROLE authenticated;
DO $inactive$
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.student'),true);
    IF EXISTS(SELECT FROM public.student_campus_drives()) THEN RAISE EXCEPTION 'Inactive student sees listings'; END IF;
    IF EXISTS(SELECT FROM public.students) OR EXISTS(SELECT FROM public.applications) OR EXISTS(SELECT FROM public.jobs)
        THEN RAISE EXCEPTION 'Inactive account retained reads'; END IF;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.hr'),true);
    IF EXISTS(SELECT FROM public.applications) OR EXISTS(SELECT FROM public.students)
        THEN RAISE EXCEPTION 'Unreviewed HR retained reads'; END IF;
END;
$inactive$;
RESET ROLE;
SELECT 'portal access checks passed' AS result;
ROLLBACK;
