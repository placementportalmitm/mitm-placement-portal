-- A single decision across selected applications in one recruiter's drive.
-- Keep the caller's RLS and the existing schedule, timeline and alert triggers.
CREATE FUNCTION public.bulk_decide_applications(
    p_job_id uuid, p_decision text, p_applications jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    changed integer;
BEGIN
    IF NOT recruvia_private.approved_drive_owner(p_job_id) THEN
        RAISE insufficient_privilege USING MESSAGE = 'Only the approved recruiter for this drive can update applicants.';
    END IF;
    IF p_decision IS NULL OR p_decision NOT IN ('shortlisted','rejected')
        OR jsonb_typeof(p_applications) IS DISTINCT FROM 'array' OR p_applications = '[]'::jsonb THEN
        RAISE invalid_parameter_value USING MESSAGE = 'Select applicants and choose Shortlist or Reject.';
    END IF;

    -- Lock in a consistent order. Compare server timestamps without rounding
    -- through a JS Date. Only new applicants can move to the shortlist.
    WITH chosen AS (
        SELECT a.id
        FROM public.applications a
        JOIN jsonb_to_recordset(p_applications) AS pick(id uuid, updated_at timestamptz)
          ON pick.id=a.id AND pick.updated_at=a.updated_at
        WHERE a.job_id=p_job_id AND (
            a.status='applied' OR (p_decision='rejected' AND a.status IN
                ('shortlisted','aptitude_cleared','interviewing','technical_cleared','hr_cleared'))
        )
        ORDER BY a.id FOR UPDATE OF a
    )
    UPDATE public.applications AS a SET status=p_decision::public.application_status
    FROM chosen WHERE a.id=chosen.id AND a.job_id=p_job_id;

    GET DIAGNOSTICS changed = ROW_COUNT;
    -- A stale version, protected stage, missing, duplicate, or unrelated ID
    -- rolls back the entire update, including every event and notification.
    IF changed <> jsonb_array_length(p_applications) THEN
        RAISE EXCEPTION USING ERRCODE='PBK01',
            MESSAGE='Selection changed or unavailable. Refresh this drive and select applicants again.';
    END IF;
    RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.bulk_decide_applications(uuid,text,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.bulk_decide_applications(uuid,text,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
