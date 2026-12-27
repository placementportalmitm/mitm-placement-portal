-- Run only the generated evaluation.sql on isolated staging. The final result contains synthetic labels and ranks.
BEGIN;
DO $$ BEGIN IF NOT EXISTS (SELECT FROM recruvia_private.push_config WHERE project_ref='anonuecqvezwckbrriap') THEN RAISE EXCEPTION 'Wrong project'; END IF; END; $$;
CREATE TEMP TABLE fixture_people (
    n int PRIMARY KEY, tag text UNIQUE, skills text, embedding extensions.vector,
    evidence text, evidence_embedding extensions.vector,
    person uuid DEFAULT gen_random_uuid()
) ON COMMIT DROP;
INSERT INTO fixture_people(n,tag,skills,embedding,evidence,evidence_embedding) VALUES
-- profiles here
;
CREATE TEMP TABLE fixture_queries (id int PRIMARY KEY, query text, embedding extensions.vector) ON COMMIT DROP;
INSERT INTO fixture_queries VALUES
-- queries here
;
GRANT SELECT ON fixture_people,fixture_queries TO authenticated;
DO $setup$
DECLARE
    actor text;
    person uuid;
BEGIN
    FOREACH actor IN ARRAY ARRAY['hr','tpo'] LOOP
        person := gen_random_uuid();
        PERFORM set_config('qa.'||actor,person::text,true);
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES (person,person::text||'@example.invalid',jsonb_build_object('role',CASE WHEN actor='hr' THEN 'hr' ELSE 'student' END));
        IF actor='tpo' THEN
            UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=person;
        ELSE
            INSERT INTO public.recruiters(id,full_name,company_name,designation)
            VALUES (person,'Evaluation recruiter','Fixture Labs','HR');
        END IF;
    END LOOP;
    FOR i IN 1..(SELECT count(*) FROM fixture_people) LOOP
        SELECT f.person INTO person FROM fixture_people f WHERE n=i;
        INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES(person,person::text||'@example.invalid','{"role":"student"}'::jsonb);
            PERFORM set_config('request.jwt.claim.sub',person::text,true);
            INSERT INTO public.students(id,full_name,usn,department,cgpa,current_semester,tenth_percentage,twelfth_percentage)
            VALUES(person,'Demo Student','4MH23CS'||(700+i),'CSE',8,6,90,92);
            INSERT INTO storage.objects(bucket_id,name,owner_id,metadata)
            SELECT 'student-documents',person||'/'||kind||'/'||person||'.pdf',person::text,
                '{"size":2048,"mimetype":"application/pdf"}'::jsonb
            FROM unnest(ARRAY['resume','tenth','twelfth','degree']) AS f(kind);
            UPDATE public.students SET resume_url=id||'/resume/'||id||'.pdf',
                tenth_marks_url=id||'/tenth/'||id||'.pdf',twelfth_marks_url=id||'/twelfth/'||id||'.pdf',
                degree_marks_url=id||'/degree/'||id||'.pdf' WHERE id=person;

    END LOOP;
    PERFORM set_config('qa.drive',gen_random_uuid()::text,true);
END;
$setup$;
SET LOCAL ROLE authenticated;
DO $checks$
DECLARE
    drive uuid := current_setting('qa.drive')::uuid;
    hr uuid := current_setting('qa.hr')::uuid;
    tpo uuid := current_setting('qa.tpo')::uuid;
    p record;
    app uuid;
    rules record;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',tpo::text,true);
    PERFORM public.review_recruiter(hr,true);
    FOR p IN SELECT * FROM fixture_people LOOP
        PERFORM public.verify_student_academics(p.person,'4MH23CS'||(700+p.n),'8',0,'CSE');
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
    INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline)
    VALUES(drive,hr,'Graduate trainee','Campus recruitment',6,'Mass','{CSE}',now()+interval '1 day');
    FOR p IN SELECT * FROM fixture_people LOOP
        PERFORM set_config('request.jwt.claim.sub',p.person::text,true);
        UPDATE public.students SET extracted_skills_text=p.skills,skills_embedding=p.embedding WHERE id=p.person;
        SELECT * INTO STRICT rules FROM public.current_placement_rules();
        INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules)
        VALUES(p.person,drive,rules.version,rules.rules) RETURNING id INTO app;
        IF p.evidence IS NOT NULL THEN
            PERFORM public.application_sharing(app,'save',NULL,hr,'Fixture Labs',p.person||'/resume/'||p.person||'.pdf',
                ARRAY[p.evidence],'{}',true,p.evidence_embedding);
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',hr::text,true);
END;
$checks$;
WITH results AS MATERIALIZED (
    SELECT id,public.discover_applicants(current_setting('qa.drive')::uuid,query,embedding) AS result FROM fixture_queries
)
SELECT id,(result->>'profiles')::int AS profiles,(result->>'indexed')::int AS indexed,
    coalesce((SELECT jsonb_agg(jsonb_build_array(f.tag,h->'fts_rank',h->'semantic_rank') ORDER BY pos)
    FROM jsonb_array_elements(result->'hits') WITH ORDINALITY hits(h,pos)
    JOIN public.applications a ON a.id=(h->>'id')::uuid JOIN fixture_people f ON f.person=a.student_id),'[]') AS hits
FROM results ORDER BY id;
ROLLBACK;
