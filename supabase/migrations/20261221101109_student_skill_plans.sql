-- Personal study notes, separate from applications, scores and academic verification.
CREATE TABLE recruvia_private.skill_plans (
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    revision text NOT NULL,
    plan jsonb NOT NULL,
    completed integer[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id,job_id)
);
CREATE INDEX skill_plans_job ON recruvia_private.skill_plans(job_id);
CREATE TABLE recruvia_private.skill_plan_limits (
    student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
    started timestamptz NOT NULL,
    requests smallint NOT NULL
);
ALTER TABLE recruvia_private.skill_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.skill_plan_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.skill_plans,recruvia_private.skill_plan_limits
    FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.student_skill_plan(p_job uuid,p_action text,p_revision text,p_id uuid,
    p_plan jsonb,p_step integer,p_complete boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    student uuid:=auth.uid();
    context jsonb;
    version text;
    saved recruvia_private.skill_plans%ROWTYPE;
    step jsonb;
    checked timestamptz:=clock_timestamp();
BEGIN
    -- Use exactly the same student and job visibility checks as Campus Drives.
    IF NOT recruvia_private.student_can_view_drive(p_job) THEN RAISE insufficient_privilege; END IF;
    SELECT jsonb_build_object('title',j.title,'description',coalesce(j.description,''),
        'required',coalesce(j.required_skills,'{}'::text[]),'listed',coalesce(s.extracted_skills_text,''))
    INTO STRICT context FROM public.jobs j CROSS JOIN public.students s WHERE j.id=p_job AND s.id=student;
    -- A content version prevents old results being shown after a profile or role changes.
    version:=md5(context::text);
    IF p_action='prepare' THEN
        INSERT INTO recruvia_private.skill_plan_limits AS l VALUES(student,checked,1)
        ON CONFLICT(student_id) DO UPDATE SET
            started=CASE WHEN l.started<=checked-interval '1 minute' THEN checked ELSE l.started END,
            requests=CASE WHEN l.started<=checked-interval '1 minute' THEN 1 ELSE l.requests+1 END
        WHERE l.requests<4 OR l.started<=checked-interval '1 minute';
        IF NOT FOUND THEN RAISE EXCEPTION 'Too many study plans' USING ERRCODE='PT429'; END IF;
    ELSIF p_action IN ('save','check','delete') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(student::text||p_job::text,52));
    ELSIF p_action IS DISTINCT FROM 'read' THEN
        RAISE invalid_parameter_value;
    END IF;

    SELECT * INTO saved FROM recruvia_private.skill_plans
        WHERE student_id=student AND job_id=p_job AND revision=version;
    IF p_action<>'read' AND (p_revision IS DISTINCT FROM version OR p_id IS DISTINCT FROM saved.id) THEN
        RAISE EXCEPTION 'Profile, drive or plan changed' USING ERRCODE='PT409';
    END IF;
    IF p_action='save' THEN
        IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object' OR octet_length(p_plan::text)>32768
            OR (p_plan-ARRAY['days','minutes','summary','steps'])<>'{}'::jsonb
            OR coalesce(p_plan->'days','null') NOT IN ('7','14','28')
            OR coalesce(p_plan->'minutes','null') NOT IN ('30','60','90')
            OR jsonb_typeof(p_plan->'summary') IS DISTINCT FROM 'string'
            OR length(btrim(p_plan->>'summary')) NOT BETWEEN 1 AND 700
            OR jsonb_typeof(p_plan->'steps') IS DISTINCT FROM 'array'
        THEN RAISE invalid_parameter_value; END IF;
        IF jsonb_array_length(p_plan->'steps') NOT BETWEEN 3 AND 6 THEN RAISE invalid_parameter_value; END IF;
        FOR step IN SELECT value FROM jsonb_array_elements(p_plan->'steps') LOOP
            IF jsonb_typeof(step) IS DISTINCT FROM 'object'
                OR (step-ARRAY['skill','topic','task','checkpoint'])<>'{}'::jsonb
                OR EXISTS (SELECT FROM unnest(ARRAY['skill','topic','task','checkpoint']) AS t(k)
                    WHERE jsonb_typeof(step->k) IS DISTINCT FROM 'string'
                       OR length(btrim(step->>k)) NOT BETWEEN 1 AND 700)
            THEN RAISE invalid_parameter_value; END IF;
        END LOOP;
        INSERT INTO recruvia_private.skill_plans(student_id,job_id,revision,plan)
        VALUES(student,p_job,version,p_plan) ON CONFLICT(student_id,job_id)
        DO UPDATE SET id=excluded.id,revision=excluded.revision,plan=excluded.plan,completed='{}',created_at=now()
        RETURNING * INTO saved;
    ELSIF p_action='check' THEN
        IF saved.id IS NULL OR p_complete IS NULL OR p_step IS NULL OR p_step<0
            OR p_step>=jsonb_array_length(saved.plan->'steps') THEN RAISE invalid_parameter_value; END IF;
        UPDATE recruvia_private.skill_plans SET completed=CASE
            WHEN p_complete AND NOT p_step=ANY(completed) THEN array_append(completed,p_step)
            WHEN NOT p_complete THEN array_remove(completed,p_step)
            ELSE completed END
        WHERE student_id=student AND job_id=p_job AND id=p_id RETURNING * INTO STRICT saved;
    ELSIF p_action='delete' THEN
        IF saved.id IS NULL THEN RAISE invalid_parameter_value; END IF;
        DELETE FROM recruvia_private.skill_plans WHERE student_id=student AND job_id=p_job AND id=p_id;
        saved:=NULL;
    END IF;
    RETURN context||jsonb_build_object('revision',version,'id',saved.id,'plan',saved.plan,
        'completed',coalesce(saved.completed,'{}'::integer[]),'createdAt',saved.created_at);
END;
$$;

CREATE FUNCTION public.student_skill_plan(p_job uuid,p_action text,p_revision text DEFAULT NULL,p_id uuid DEFAULT NULL,
    p_plan jsonb DEFAULT NULL,p_step integer DEFAULT NULL,p_complete boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.student_skill_plan(p_job,p_action,p_revision,p_id,p_plan,p_step,p_complete); $$;
REVOKE ALL ON FUNCTION public.student_skill_plan(uuid,text,text,uuid,jsonb,integer,boolean),
    recruvia_private.student_skill_plan(uuid,text,text,uuid,jsonb,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.student_skill_plan(uuid,text,text,uuid,jsonb,integer,boolean),
    recruvia_private.student_skill_plan(uuid,text,text,uuid,jsonb,integer,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
