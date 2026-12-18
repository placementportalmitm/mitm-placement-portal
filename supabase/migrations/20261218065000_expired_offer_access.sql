-- Expiry is a final result for post-drive feedback and interview availability.
CREATE OR REPLACE FUNCTION recruvia_private.can_review_drive(drive uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT FROM public.applications a JOIN public.users u ON u.id=a.student_id
        WHERE a.job_id=drive AND a.student_id=auth.uid() AND u.role='student' AND u.is_active
          AND a.status IN ('accepted','declined','rejected','offer_expired')
    );
$$;

CREATE OR REPLACE FUNCTION recruvia_private.interview_alternatives(
    p_application_id uuid, p_start timestamptz, p_end timestamptz, p_interviewer text
) RETURNS TABLE (slot_start timestamptz, slot_end timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    applicant uuid;
    candidate timestamptz := p_start;
    busy_until timestamptz;
    duration interval;
    returned integer := 0;
BEGIN
    SELECT a.student_id INTO applicant FROM public.applications a
    WHERE a.id=p_application_id AND recruvia_private.approved_drive_owner(a.job_id)
      AND a.status IN ('applied','shortlisted','aptitude_cleared','interviewing','technical_cleared','hr_cleared');
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
        OR p_start <= statement_timestamp() OR p_end <= p_start THEN
        RAISE EXCEPTION USING ERRCODE='PIT02', MESSAGE='Choose a future interview and a valid end time.';
    END IF;
    duration := p_end-p_start;
    WHILE returned < 3 LOOP
        SELECT max(a.interview_end_at) INTO busy_until
        FROM public.applications a
        WHERE (a.student_id=applicant OR (a.interview_owner=auth.uid()
            AND lower(a.interviewer_name)=lower(btrim(p_interviewer))))
          AND a.id<>p_application_id AND a.interview_at IS NOT NULL
          AND tstzrange(a.interview_at,a.interview_end_at,'[)') &&
              tstzrange(candidate,candidate+duration,'[)');
        IF busy_until IS NOT NULL THEN
            candidate := date_trunc('minute',busy_until);
            IF candidate < busy_until THEN candidate := candidate+interval '1 minute'; END IF;
        ELSE
            -- The conflicting booking may already have been cancelled. In that
            -- case the originally requested time can be selected again.
            slot_start := candidate;
            slot_end := candidate+duration;
            RETURN NEXT;
            candidate := slot_end;
            returned := returned+1;
        END IF;
    END LOOP;
END;
$$;

-- No interviewer was supplied by older clients. Reuse the same student and
-- stage checks, without testing for a panel conflict.
CREATE OR REPLACE FUNCTION recruvia_private.interview_alternatives(
    p_application_id uuid, p_start timestamptz, p_end timestamptz
) RETURNS TABLE (slot_start timestamptz, slot_end timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM recruvia_private.interview_alternatives(p_application_id,p_start,p_end,NULL::text); $$;
