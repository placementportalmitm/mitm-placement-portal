-- Private student guidance. No application, placement, or recruiter-facing records change.
CREATE TABLE recruvia_private.career_guidance (
    student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
    revision uuid NOT NULL DEFAULT gen_random_uuid(),
    skills_version text NOT NULL,
    guide jsonb NOT NULL,
    completed integer[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE recruvia_private.career_guidance_limits (
    student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
    started timestamptz NOT NULL,
    requests smallint NOT NULL
);
ALTER TABLE recruvia_private.career_guidance ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.career_guidance_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.career_guidance,recruvia_private.career_guidance_limits
    FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.student_career_guidance(p_action text,p_revision uuid,p_skills_version text,
    p_guide jsonb,p_step integer,p_complete boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    student uuid:=auth.uid();
    skills text;
    version text;
    saved recruvia_private.career_guidance%ROWTYPE;
    career jsonb;
    milestone jsonb;
    checked timestamptz:=clock_timestamp();
BEGIN
    SELECT coalesce(s.extracted_skills_text,'') INTO skills
    FROM public.students s JOIN public.users u ON u.id=s.id
    WHERE s.id=student AND u.role='student' AND u.is_active;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    version:=md5(skills);
    IF p_action='prepare' THEN
        INSERT INTO recruvia_private.career_guidance_limits AS l VALUES(student,checked,1)
        ON CONFLICT(student_id) DO UPDATE SET
            started=CASE WHEN l.started<=checked-interval '1 minute' THEN checked ELSE l.started END,
            requests=CASE WHEN l.started<=checked-interval '1 minute' THEN 1 ELSE l.requests+1 END
        WHERE l.requests<4 OR l.started<=checked-interval '1 minute';
        IF NOT FOUND THEN RAISE EXCEPTION 'Too many career requests' USING ERRCODE='PT429'; END IF;
    ELSIF p_action IN ('save','check','delete') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(student::text,54));
    ELSIF p_action IS DISTINCT FROM 'read' THEN
        RAISE invalid_parameter_value;
    END IF;
    SELECT * INTO saved FROM recruvia_private.career_guidance WHERE student_id=student;
    IF p_action<>'read' AND (p_revision IS DISTINCT FROM saved.revision OR p_skills_version IS DISTINCT FROM version)
    THEN RAISE EXCEPTION 'Skills or guidance changed' USING ERRCODE='PT409'; END IF;
    IF p_action IN ('prepare','save') AND btrim(skills)='' THEN RAISE invalid_parameter_value; END IF;

    IF p_action='save' THEN
        IF jsonb_typeof(p_guide) IS DISTINCT FROM 'object' OR octet_length(p_guide::text)>49152
            OR (p_guide-ARRAY['weeks','hours','interests','paths'])<>'{}'::jsonb
            OR coalesce(p_guide->'weeks','null') NOT IN ('4','8','12')
            OR coalesce(p_guide->'hours','null') NOT IN ('3','5','8')
            OR jsonb_typeof(p_guide->'interests') IS DISTINCT FROM 'array'
            OR jsonb_typeof(p_guide->'paths') IS DISTINCT FROM 'array'
        THEN RAISE invalid_parameter_value; END IF;
        IF jsonb_array_length(p_guide->'interests') NOT BETWEEN 1 AND 3
            OR EXISTS(SELECT FROM jsonb_array_elements(p_guide->'interests') t(v)
                WHERE jsonb_typeof(v)<>'string' OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 60)
            OR jsonb_array_length(p_guide->'paths')<>3
        THEN RAISE invalid_parameter_value; END IF;
        FOR career IN SELECT value FROM jsonb_array_elements(p_guide->'paths') LOOP
            IF jsonb_typeof(career) IS DISTINCT FROM 'object'
                OR (career-ARRAY['name','roles','why','skill','interest','steps'])<>'{}'::jsonb
                OR EXISTS(SELECT FROM unnest(ARRAY['name','why','skill','interest']) AS t(k)
                    WHERE jsonb_typeof(career->k) IS DISTINCT FROM 'string' OR length(btrim(career->>k)) NOT BETWEEN 1 AND 600)
                OR NOT (p_guide->'interests' ? (career->>'interest'))
                OR jsonb_typeof(career->'roles') IS DISTINCT FROM 'array'
                OR jsonb_typeof(career->'steps') IS DISTINCT FROM 'array'
            THEN RAISE invalid_parameter_value; END IF;
            IF jsonb_array_length(career->'roles')<>2 OR jsonb_array_length(career->'steps')<>3
                OR EXISTS(SELECT FROM jsonb_array_elements(career->'roles') t(v)
                    WHERE jsonb_typeof(v)<>'string' OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 100)
            THEN RAISE invalid_parameter_value; END IF;
            FOR milestone IN SELECT value FROM jsonb_array_elements(career->'steps') LOOP
                IF jsonb_typeof(milestone) IS DISTINCT FROM 'object'
                    OR (milestone-ARRAY['topic','task','outcome'])<>'{}'::jsonb
                    OR EXISTS(SELECT FROM unnest(ARRAY['topic','task','outcome']) AS t(k)
                        WHERE jsonb_typeof(milestone->k) IS DISTINCT FROM 'string' OR length(btrim(milestone->>k)) NOT BETWEEN 1 AND 600)
                THEN RAISE invalid_parameter_value; END IF;
            END LOOP;
        END LOOP;
        INSERT INTO recruvia_private.career_guidance(student_id,skills_version,guide)
        VALUES(student,version,p_guide) ON CONFLICT(student_id) DO UPDATE SET
            revision=excluded.revision,skills_version=excluded.skills_version,guide=excluded.guide,completed='{}',created_at=now()
        RETURNING * INTO saved;
    ELSIF p_action='check' THEN
        -- Three independent roadmaps, each with three milestones.
        IF saved.revision IS NULL OR p_complete IS NULL OR p_step IS NULL OR p_step NOT BETWEEN 0 AND 8
        THEN RAISE invalid_parameter_value; END IF;
        UPDATE recruvia_private.career_guidance SET revision=gen_random_uuid(),completed=CASE
            WHEN p_complete AND NOT p_step=ANY(completed) THEN array_append(completed,p_step)
            WHEN NOT p_complete THEN array_remove(completed,p_step)
            ELSE completed END
        WHERE student_id=student RETURNING * INTO STRICT saved;
    ELSIF p_action='delete' THEN
        DELETE FROM recruvia_private.career_guidance WHERE student_id=student;
        saved:=NULL;
    END IF;
    RETURN jsonb_build_object('revision',saved.revision,'skillsVersion',version,'skills',skills,
        'outdated',coalesce(saved.skills_version<>version,false),'guide',saved.guide,
        'completed',coalesce(saved.completed,'{}'::integer[]),'createdAt',saved.created_at);
END;
$$;
CREATE FUNCTION public.student_career_guidance(p_action text,p_revision uuid DEFAULT NULL,p_skills_version text DEFAULT NULL,
    p_guide jsonb DEFAULT NULL,p_step integer DEFAULT NULL,p_complete boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.student_career_guidance(p_action,p_revision,p_skills_version,p_guide,p_step,p_complete); $$;
REVOKE ALL ON FUNCTION public.student_career_guidance(text,uuid,text,jsonb,integer,boolean),
    recruvia_private.student_career_guidance(text,uuid,text,jsonb,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.student_career_guidance(text,uuid,text,jsonb,integer,boolean),
    recruvia_private.student_career_guidance(text,uuid,text,jsonb,integer,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
