-- Approved placement officers only. Read profile/document validity through the
-- same private check as the application trigger, without exposing document paths.
CREATE FUNCTION recruvia_private.tpo_eligibility_roster(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    drive public.jobs%ROWTYPE;
    company text;
    recruiter_ready boolean;
    checked timestamptz := statement_timestamp();
    payload jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Only active, approved TPOs can view eligibility lists.';
    END IF;

    SELECT * INTO drive FROM public.jobs WHERE id=p_job_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Drive unavailable. Refresh campus drives.'; END IF;
    SELECT r.company_name, u.is_active AND u.role='hr' AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    INTO company, recruiter_ready
    FROM public.recruiters r JOIN public.users u ON u.id=r.id WHERE r.id=drive.recruiter_id;

    -- Student qualifications and drive availability are independent. Keep all
    -- applications in the count even if a student no longer qualifies today.
    WITH roster AS MATERIALIZED (
        SELECT s.full_name, s.usn, public.academic_review_branch(s.branch,s.department) AS branch,
            s.cgpa, s.active_backlogs, a.status AS application_status,
            array_remove(ARRAY[
                CASE WHEN u.is_active IS NOT TRUE THEN 'Inactive student account' END,
                CASE WHEN s.is_blacklisted IS NOT FALSE THEN 'Placement restriction' END,
                CASE WHEN s.is_placed THEN 'Already placed' END,
                -- Application submission releases overdue offers before checking the lock.
                CASE WHEN s.has_pending_offer AND NOT EXISTS (
                    SELECT FROM public.placement_offers o WHERE o.student_id=s.id
                    AND o.accepted_by_student IS NULL AND o.expired_at IS NULL AND o.expires_at<=checked
                ) THEN 'Pending offer' END,
                CASE WHEN s.academic_verified_at IS NULL THEN 'Academics awaiting verification' END,
                CASE WHEN (drive.min_cgpa BETWEEN 0 AND 10) IS NOT TRUE THEN 'Invalid drive CGPA cutoff'
                    WHEN s.cgpa < drive.min_cgpa THEN 'CGPA below ' || drive.min_cgpa END,
                CASE WHEN drive.max_backlogs_allowed IS NULL OR drive.max_backlogs_allowed < 0 THEN 'Invalid drive backlog limit'
                    WHEN s.active_backlogs > drive.max_backlogs_allowed THEN 'Backlogs exceed ' || drive.max_backlogs_allowed END,
                CASE WHEN public.academic_review_branch(s.branch,s.department) IS NOT NULL AND NOT EXISTS (
                    SELECT FROM unnest(drive.allowed_departments) AS allowed(branch)
                    WHERE lower(regexp_replace(allowed.branch, '^[[:space:]]+|[[:space:]]+$', '', 'g'))
                        = lower(public.academic_review_branch(s.branch,s.department))
                ) THEN 'Branch not eligible' END
            ], NULL) || CASE WHEN u.is_active THEN ARRAY(
                SELECT 'Missing or invalid ' || gap
                FROM unnest(recruvia_private.profile_gaps_for_notifications(s.id)) AS gaps(gap)
            ) ELSE ARRAY[]::text[] END AS reasons
        FROM public.students s JOIN public.users u ON u.id=s.id AND u.role='student'
        LEFT JOIN public.applications a ON a.student_id=s.id AND a.job_id=p_job_id
    )
    SELECT jsonb_build_object(
        'checked_at', checked,
        'drive', jsonb_build_object(
            'id', drive.id, 'title', drive.title, 'company', coalesce(company,'Recruiter unavailable'),
            'deadline', drive.deadline, 'min_cgpa', drive.min_cgpa, 'max_backlogs_allowed', drive.max_backlogs_allowed,
            'allowed_departments', coalesce(drive.allowed_departments,ARRAY[]::text[]),
            'state', CASE WHEN drive.cancelled_at IS NOT NULL THEN 'Cancelled'
                WHEN drive.is_active IS NOT TRUE OR drive.deadline IS NULL OR drive.deadline<=checked THEN 'Closed'
                WHEN recruiter_ready IS NOT TRUE THEN 'Recruiter unavailable' ELSE 'Open' END
        ),
        'counts', jsonb_build_object(
            'total', count(*),
            'eligible', count(*) FILTER (WHERE cardinality(reasons)=0),
            'ineligible', count(*) FILTER (WHERE cardinality(reasons)>0),
            'applied', count(application_status),
            'eligible_applied', count(application_status) FILTER (WHERE cardinality(reasons)=0),
            'outstanding', count(*) FILTER (WHERE cardinality(reasons)=0 AND application_status IS NULL)
        ),
        'students', coalesce(jsonb_agg(to_jsonb(r) ORDER BY lower(full_name), usn), '[]'::jsonb)
    ) INTO payload FROM roster r;
    RETURN payload;
END;
$$;

CREATE FUNCTION public.tpo_eligibility_roster(p_job_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.tpo_eligibility_roster(p_job_id); $$;

REVOKE ALL ON FUNCTION public.tpo_eligibility_roster(uuid),
    recruvia_private.tpo_eligibility_roster(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.tpo_eligibility_roster(uuid),
    recruvia_private.tpo_eligibility_roster(uuid) TO authenticated;
