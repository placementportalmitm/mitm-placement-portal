-- Match only applicants of the caller's drive. No file or selection is persisted during review.
CREATE FUNCTION recruvia_private.preview_final_selection(p_job_id uuid, p_revision integer, p_usns text[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF NOT recruvia_private.approved_drive_owner(p_job_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only approved HR can review their own drive.';
    END IF;
    IF NOT EXISTS (SELECT FROM public.jobs WHERE id=p_job_id AND revision=p_revision AND cancelled_at IS NULL) THEN
        RAISE EXCEPTION 'Drive changed or cancelled. Refresh the drive before importing.';
    END IF;
    IF cardinality(p_usns) NOT BETWEEN 1 AND 1000 OR p_usns IS NULL
       OR EXISTS (SELECT FROM unnest(p_usns) usn WHERE usn IS NULL OR usn !~ '^[0-9][A-Z]{2}[0-9]{2}[A-Z]{2}[0-9]{3}$') THEN
        RAISE EXCEPTION 'Provide 1 to 1,000 valid USNs.';
    END IF;
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'usn',s.usn,'student_id',s.id,'full_name',s.full_name,'application_id',a.id,
            'updated_at',a.updated_at,'status',a.status,'problem',CASE
                WHEN u.role<>'student' OR NOT u.is_active OR s.is_blacklisted OR s.academic_verified_at IS NULL
                    THEN 'Student unavailable or academics unverified'
                WHEN s.is_placed THEN 'Already placed'
                WHEN s.has_pending_offer THEN 'Pending offer'
                WHEN EXISTS (SELECT FROM public.placement_offers o WHERE o.job_id=a.job_id AND o.student_id=s.id)
                    THEN 'Previously offered on this drive'
                WHEN a.status NOT IN ('applied','shortlisted','aptitude_cleared','technical_cleared','interviewing','hr_cleared')
                    THEN 'Ineligible stage'
                ELSE NULL END
        )), '[]'::jsonb)
        FROM public.applications a JOIN public.students s ON s.id=a.student_id
        JOIN public.users u ON u.id=s.id
        WHERE a.job_id=p_job_id AND s.usn=ANY(p_usns)
    );
END;
$$;

CREATE FUNCTION public.preview_final_selection(p_job_id uuid, p_revision integer, p_usns text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.preview_final_selection(p_job_id,p_revision,p_usns); $$;

-- One transaction. Acquire student locks in a consistent order across overlapping imports.
-- The existing single-offer function remains the authority for offer locks, deadlines,
-- private PDF storage and student notifications. Any failure rolls back every letter.
CREATE FUNCTION recruvia_private.issue_final_selection(
    p_job_id uuid, p_revision integer, p_ctc numeric, p_expires_at timestamptz, p_rows jsonb
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    item record;
    n integer;
    drive_revision integer;
BEGIN
    SELECT j.revision INTO drive_revision FROM public.jobs j
    JOIN public.recruiters r ON r.id=j.recruiter_id JOIN public.users u ON u.id=r.id
    WHERE j.id=p_job_id AND r.id=auth.uid() AND u.role='hr' AND u.is_active
      AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND j.cancelled_at IS NULL
    FOR SHARE OF j,r,u;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Only approved HR can issue offers on their own non-cancelled drive.';
    END IF;
    IF drive_revision IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION 'Drive changed. Refresh the drive before importing.';
    END IF;
    IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'Select between 1 and 100 applicants.';
    END IF;
    n := jsonb_array_length(p_rows);
    IF (SELECT count(DISTINCT x.usn)<>n OR count(DISTINCT x.application_id)<>n OR count(DISTINCT x.student_id)<>n
          OR bool_or(x.usn !~ '^[0-9][A-Z]{2}[0-9]{2}[A-Z]{2}[0-9]{3}$')
        FROM jsonb_to_recordset(p_rows) x(usn text, student_id uuid, application_id uuid)) THEN
        RAISE EXCEPTION 'Invalid or duplicate selections.';
    END IF;

    FOR item IN SELECT * FROM jsonb_to_recordset(p_rows) AS x(
        student_id uuid, application_id uuid, usn text, full_name text, updated_at timestamptz, status text, pdf text
    ) ORDER BY x.student_id LOOP
        PERFORM 1 FROM public.students s JOIN public.users u ON u.id=s.id
        WHERE s.id=item.student_id AND s.usn=item.usn AND s.full_name=item.full_name AND u.role='student' AND u.is_active
        FOR UPDATE OF s FOR SHARE OF u;
        IF NOT FOUND THEN RAISE EXCEPTION 'Student details changed. Recheck the list.'; END IF;
        PERFORM 1 FROM public.applications a WHERE a.id=item.application_id AND a.job_id=p_job_id
          AND a.student_id=item.student_id AND a.updated_at=item.updated_at AND a.status::text=item.status
          AND a.status IN ('applied','shortlisted','aptitude_cleared','technical_cleared','interviewing','hr_cleared')
        FOR UPDATE;
        IF NOT FOUND OR EXISTS (SELECT FROM public.placement_offers o WHERE o.job_id=p_job_id AND o.student_id=item.student_id) THEN
            RAISE EXCEPTION 'Application changed or already offered. Recheck the list.';
        END IF;
        PERFORM recruvia_private.issue_placement_offer(item.application_id,p_ctc,item.pdf,p_expires_at);
    END LOOP;
    RETURN n;
END;
$$;

CREATE FUNCTION public.issue_final_selection(
    p_job_id uuid, p_revision integer, p_ctc numeric, p_expires_at timestamptz, p_rows jsonb
)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.issue_final_selection(p_job_id,p_revision,p_ctc,p_expires_at,p_rows); $$;

REVOKE ALL ON FUNCTION public.preview_final_selection(uuid,integer,text[]),
    recruvia_private.preview_final_selection(uuid,integer,text[]),
    public.issue_final_selection(uuid,integer,numeric,timestamptz,jsonb),
    recruvia_private.issue_final_selection(uuid,integer,numeric,timestamptz,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.preview_final_selection(uuid,integer,text[]),
    recruvia_private.preview_final_selection(uuid,integer,text[]),
    public.issue_final_selection(uuid,integer,numeric,timestamptz,jsonb),
    recruvia_private.issue_final_selection(uuid,integer,numeric,timestamptz,jsonb) TO authenticated;
