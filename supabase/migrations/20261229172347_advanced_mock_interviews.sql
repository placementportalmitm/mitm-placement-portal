-- Extend only the private journal. Existing three-question reviews remain readable.
CREATE FUNCTION recruvia_private.valid_practice_review(item jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=''
AS $$
DECLARE
    coach jsonb:=item->'coach';
    total int:=0;
BEGIN
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
       OR (item - ARRAY['question','score','strength','improve','example','coach'])<>'{}'::jsonb
       OR jsonb_typeof(item->'score') IS DISTINCT FROM 'number'
       OR (item->>'score') !~ '^([0-9]|10)$'
       OR EXISTS (SELECT FROM unnest(ARRAY['question','strength','improve','example']) AS t(k)
            WHERE jsonb_typeof(item->k) IS DISTINCT FROM 'string'
              OR length(btrim(item->>k)) NOT BETWEEN 1 AND 800)
    THEN RETURN false; END IF;
    IF coach IS NULL THEN RETURN true; END IF;
    IF jsonb_typeof(coach) IS DISTINCT FROM 'object'
       OR (coach - ARRAY['level','marks','reasons','followUp','skill'])<>'{}'::jsonb
       OR coalesce(coach->>'level','') NOT IN ('Guided','Standard','Challenge')
       OR jsonb_typeof(coach->'marks') IS DISTINCT FROM 'array'
       OR jsonb_typeof(coach->'reasons') IS DISTINCT FROM 'array'
       OR jsonb_typeof(coach->'skill') IS DISTINCT FROM 'string' OR length(coach->>'skill')>100
       OR jsonb_typeof(coach->'followUp') IS DISTINCT FROM 'string'
       OR length(btrim(coach->>'followUp')) NOT BETWEEN 1 AND 300
    THEN RETURN false; END IF;
    IF jsonb_array_length(coach->'marks')<>4 OR jsonb_array_length(coach->'reasons')<>4
    THEN RETURN false; END IF;
    FOR i IN 0..3 LOOP
        IF jsonb_typeof(coach->'marks'->i)<>'number' OR coach->'marks'->>i !~ '^[0-3]$'
           OR (i>=2 AND coach->'marks'->>i='3')
           OR jsonb_typeof(coach->'reasons'->i)<>'string'
           OR length(btrim(coach->'reasons'->>i)) NOT BETWEEN 1 AND 300
        THEN RETURN false; END IF;
        total:=total+(coach->'marks'->>i)::int;
    END LOOP;
    RETURN total=(item->>'score')::int;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.valid_practice_review(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION recruvia_private.mock_interview(
    p_application uuid, p_track text, p_action text, p_attempt uuid, p_reviews jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    student uuid := auth.uid();
    job_data jsonb;
    item jsonb;
    original jsonb;
    idx int;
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
            IF NOT recruvia_private.valid_practice_review(item)
               OR item#>>'{coach,level}' IS DISTINCT FROM p_reviews#>>'{0,coach,level}'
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
    ELSIF p_action='retry' AND p_attempt IS NOT NULL THEN
        item:=p_reviews->'review';
        IF jsonb_typeof(p_reviews) IS DISTINCT FROM 'object' OR octet_length(p_reviews::text)>16384
            OR (p_reviews - ARRAY['index','review'])<>'{}'::jsonb
            OR jsonb_typeof(p_reviews->'index') IS DISTINCT FROM 'number'
            OR p_reviews->>'index' !~ '^[0-2]$'
            OR NOT recruvia_private.valid_practice_review(item) OR item->'coach' IS NULL
        THEN RAISE invalid_parameter_value; END IF;
        idx:=(p_reviews->>'index')::int;
        PERFORM pg_advisory_xact_lock(hashtextextended(p_application::text,51));
        SELECT reviews->idx INTO original FROM recruvia_private.mock_interviews
            WHERE application_id=p_application AND track=p_track AND attempt_id=p_attempt FOR UPDATE;
        IF NOT FOUND OR original->>'question' IS DISTINCT FROM item->>'question'
            OR original#>>'{coach,level}' IS DISTINCT FROM item#>>'{coach,level}'
            OR (original ? 'retry' AND original->'retry' IS DISTINCT FROM item)
        THEN RAISE EXCEPTION 'Retry unavailable' USING ERRCODE='PT409'; END IF;
        IF NOT (original ? 'retry') THEN
            UPDATE recruvia_private.mock_interviews SET reviews=jsonb_set(reviews,ARRAY[idx::text,'retry'],item)
                WHERE application_id=p_application AND track=p_track AND attempt_id=p_attempt;
        END IF;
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
