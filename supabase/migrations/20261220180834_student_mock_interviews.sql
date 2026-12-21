-- Private self-practice only. No recruitment stage or eligibility depends on these records.
CREATE TABLE recruvia_private.mock_interviews (
    application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
    attempt_id uuid NOT NULL,
    track text NOT NULL CHECK (track IN ('technical','hr')),
    completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    reviews jsonb NOT NULL CHECK (jsonb_typeof(reviews)='array' AND jsonb_array_length(reviews)=3),
    PRIMARY KEY (application_id, attempt_id)
);
CREATE INDEX mock_interviews_history ON recruvia_private.mock_interviews(application_id,track,completed_at DESC);

-- Shared across server instances. Store only the window and call count.
CREATE TABLE recruvia_private.mock_interview_limits (
    student_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    window_start timestamptz NOT NULL,
    requests smallint NOT NULL
);
ALTER TABLE recruvia_private.mock_interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.mock_interview_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.mock_interviews,recruvia_private.mock_interview_limits
    FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION recruvia_private.mock_interview(
    p_application uuid, p_track text, p_action text, p_attempt uuid, p_reviews jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    student uuid := auth.uid();
    job_data jsonb;
    item jsonb;
    result jsonb;
    checked timestamptz := clock_timestamp();
BEGIN
    -- An application is sufficient, regardless of shortlisting, final result or deadline.
    SELECT jsonb_build_object('title',j.title,'description',j.description,'skills',j.required_skills)
    INTO job_data FROM public.applications a
    JOIN public.users u ON u.id=a.student_id AND u.role='student' AND u.is_active
    JOIN public.jobs j ON j.id=a.job_id
    WHERE a.id=p_application AND a.student_id=student;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    IF p_track IS NULL OR p_track NOT IN ('technical','hr') THEN RAISE invalid_parameter_value; END IF;

    IF p_action='prepare' THEN
        -- Bound requests before calling Gemini, including generations which fail.
        INSERT INTO recruvia_private.mock_interview_limits AS l VALUES (student,checked,1)
        ON CONFLICT (student_id) DO UPDATE SET
            window_start=CASE WHEN l.window_start<=checked-interval '1 minute' THEN checked ELSE l.window_start END,
            requests=CASE WHEN l.window_start<=checked-interval '1 minute' THEN 1 ELSE l.requests+1 END
        WHERE l.requests<8 OR l.window_start<=checked-interval '1 minute';
        IF NOT FOUND THEN RAISE EXCEPTION 'Too many practice requests' USING ERRCODE='PT429'; END IF;
        RETURN job_data;
    ELSIF p_action='save' AND p_attempt IS NOT NULL THEN
        IF jsonb_typeof(p_reviews) IS DISTINCT FROM 'array' OR octet_length(p_reviews::text)>32768 THEN
            RAISE invalid_parameter_value;
        END IF;
        IF jsonb_array_length(p_reviews)<>3 THEN RAISE invalid_parameter_value; END IF;
        FOR item IN SELECT value FROM jsonb_array_elements(p_reviews) LOOP
            IF jsonb_typeof(item) IS DISTINCT FROM 'object'
               OR (item - ARRAY['question','score','strength','improve','example'])<>'{}'::jsonb
               OR jsonb_typeof(item->'score') IS DISTINCT FROM 'number'
               OR (item->>'score') !~ '^([0-9]|10)$'
               OR EXISTS (SELECT FROM unnest(ARRAY['question','strength','improve','example']) AS t(k)
                  WHERE jsonb_typeof(item->k) IS DISTINCT FROM 'string'
                    OR length(btrim(item->>k)) NOT BETWEEN 1 AND 800)
            THEN RAISE invalid_parameter_value; END IF;
        END LOOP;
        -- Serialize retries and retention for this application. Never overwrite a finished review.
        PERFORM pg_advisory_xact_lock(hashtextextended(p_application::text,51));
        INSERT INTO recruvia_private.mock_interviews(application_id,attempt_id,track,reviews)
        VALUES(p_application,p_attempt,p_track,p_reviews) ON CONFLICT DO NOTHING;
        IF NOT FOUND AND NOT EXISTS (SELECT FROM recruvia_private.mock_interviews
            WHERE application_id=p_application AND attempt_id=p_attempt AND track=p_track AND reviews=p_reviews)
        THEN RAISE EXCEPTION 'Attempt already saved' USING ERRCODE='PT409'; END IF;
        DELETE FROM recruvia_private.mock_interviews WHERE application_id=p_application AND attempt_id IN (
            SELECT attempt_id FROM recruvia_private.mock_interviews WHERE application_id=p_application AND track=p_track
            ORDER BY completed_at DESC,attempt_id DESC OFFSET 30
        );
    ELSIF p_action='delete' AND p_attempt IS NOT NULL THEN
        DELETE FROM recruvia_private.mock_interviews WHERE application_id=p_application
            AND track=p_track AND attempt_id=p_attempt;
    ELSIF p_action IS DISTINCT FROM 'history' THEN
        RAISE invalid_parameter_value;
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object('id',attempt_id,'completedAt',completed_at,'reviews',reviews)
        ORDER BY completed_at DESC,attempt_id DESC),'[]'::jsonb)
    INTO result FROM recruvia_private.mock_interviews WHERE application_id=p_application AND track=p_track;
    RETURN result;
END;
$$;

CREATE FUNCTION public.mock_interview(p_application uuid,p_track text,p_action text,
    p_attempt uuid DEFAULT NULL,p_reviews jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.mock_interview(p_application,p_track,p_action,p_attempt,p_reviews); $$;
REVOKE ALL ON FUNCTION public.mock_interview(uuid,text,text,uuid,jsonb),
    recruvia_private.mock_interview(uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.mock_interview(uuid,text,text,uuid,jsonb),
    recruvia_private.mock_interview(uuid,text,text,uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
