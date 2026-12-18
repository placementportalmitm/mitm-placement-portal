-- Drive changes use one versioned write. A direct deadline update would skip
-- the recipient list, audit fields and confirmation checks.
REVOKE UPDATE (deadline, is_active) ON public.jobs FROM authenticated;

-- Let an in-flight submission finish before an edit takes the drive lock.
-- Later submissions re-check the deadline and eligibility against the new row.
CREATE FUNCTION recruvia_private.lock_application_drive()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    drive public.jobs%ROWTYPE;
BEGIN
    SELECT * INTO drive FROM public.jobs WHERE id=NEW.job_id FOR SHARE;
    IF TG_OP='INSERT' AND (NOT FOUND OR drive.is_active IS NOT TRUE OR drive.deadline<=clock_timestamp()) THEN
        RAISE EXCEPTION USING ERRCODE='PJD01',MESSAGE='Applications closed';
    END IF;
    IF drive.cancelled_at IS NOT NULL AND NEW.status<>'drive_cancelled' THEN
        RAISE EXCEPTION USING ERRCODE='PDC01',MESSAGE='This drive has been cancelled.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.lock_application_drive() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_drive_lifecycle BEFORE INSERT OR UPDATE OF status,interview_at,interview_end_at,
    interview_round,interviewer_name,interview_url,interview_location,interview_note ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.lock_application_drive();

ALTER POLICY "HR can update applications" ON public.applications
    USING (recruvia_private.approved_drive_owner(job_id)
        AND status NOT IN ('offered','accepted','declined','offer_expired','drive_cancelled')
        AND EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=job_id AND j.cancelled_at IS NULL))
    WITH CHECK (recruvia_private.approved_drive_owner(job_id)
        AND status NOT IN ('offered','accepted','declined','offer_expired','drive_cancelled')
        AND EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=job_id AND j.cancelled_at IS NULL));

-- One drive-level cancellation notice with the reason replaces a second,
-- generic stage notice. Keep the application event for the student's timeline.
DROP TRIGGER notify_application_event ON public.application_events;
CREATE TRIGGER notify_application_event AFTER INSERT ON public.application_events
FOR EACH ROW WHEN (NEW.status <> 'drive_cancelled') EXECUTE FUNCTION recruvia_private.notify_application_event();

DROP TRIGGER notify_new_drive ON public.jobs;
CREATE TRIGGER notify_new_drive AFTER INSERT ON public.jobs FOR EACH ROW
WHEN (NEW.is_active) EXECUTE FUNCTION recruvia_private.notify_new_drive();

-- Keep scheduled reminders. An extension or reopen already delivered as a
-- drive update must not also appear as a second new-drive announcement.
CREATE OR REPLACE FUNCTION recruvia_private.check_drive_notifications(p_job uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
    WITH open_drives AS MATERIALIZED (
        SELECT j.id,j.deadline,j.min_cgpa,j.max_backlogs_allowed,j.allowed_departments,
            CASE WHEN j.deadline <= now()+interval '24 hours' THEN 'deadline' ELSE 'drive' END AS kind
        FROM public.jobs j JOIN public.recruiters r ON r.id=j.recruiter_id
        JOIN public.users hr ON hr.id=r.id
        WHERE (p_job IS NULL OR j.id=p_job) AND j.is_active AND j.deadline>now()
            AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND hr.role='hr' AND hr.is_active
    ), candidates AS MATERIALIZED (
        SELECT s.id,s.cgpa,s.active_backlogs,lower(public.academic_review_branch(s.branch,s.department)) AS branch
        FROM public.students s JOIN public.users u ON u.id=s.id
        WHERE u.role='student' AND u.is_active AND s.academic_verified_at IS NOT NULL
            AND s.is_blacklisted IS FALSE AND s.is_placed IS FALSE AND s.has_pending_offer IS FALSE
            AND EXISTS (SELECT 1 FROM open_drives)
            AND cardinality(recruvia_private.profile_gaps_for_notifications(s.id))=0
    )
    INSERT INTO public.student_notifications(student_id,job_id,kind,deadline)
    SELECT s.id,j.id,j.kind,j.deadline FROM open_drives j JOIN candidates s
        ON s.cgpa BETWEEN j.min_cgpa AND 10 AND s.active_backlogs BETWEEN 0 AND j.max_backlogs_allowed
        AND EXISTS (SELECT FROM unnest(j.allowed_departments) AS d(branch)
            WHERE lower(public.academic_review_branch(d.branch,NULL))=s.branch)
    WHERE NOT EXISTS (SELECT FROM public.applications a WHERE a.job_id=j.id AND a.student_id=s.id)
        AND NOT EXISTS (SELECT FROM public.student_notifications n WHERE n.student_id=s.id AND n.job_id=j.id
            AND n.deadline=j.deadline AND n.kind=j.kind)
        AND NOT EXISTS (SELECT FROM public.student_notifications n WHERE n.student_id=s.id AND n.job_id=j.id
            AND n.kind='drive_update' AND n.drive_deadline=j.deadline
            AND (j.kind='drive' OR n.created_at>=j.deadline-interval '24 hours'))
    ON CONFLICT DO NOTHING;
$$;

CREATE FUNCTION recruvia_private.manage_campus_drive(
    p_job_id uuid, p_revision integer, p_action text, p_changes jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    previous public.jobs%ROWTYPE;
    edited public.jobs%ROWTYPE;
    employer text;
    summary text;
    was_open boolean;
    delivered integer;
    changes text[] := '{}';
    requested_deadline timestamptz;
BEGIN
    SELECT r.company_name INTO employer FROM public.recruiters r JOIN public.users u ON u.id=r.id
    WHERE r.id=auth.uid() AND u.role='hr' AND u.is_active AND r.is_verified_by_tpo
        AND r.approval_reviewed_at IS NOT NULL FOR SHARE OF r,u;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='TPO approval is required.'; END IF;
    SELECT * INTO previous FROM public.jobs WHERE id=p_job_id AND recruiter_id=auth.uid() FOR UPDATE;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Drive unavailable.'; END IF;
    IF previous.revision IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION USING ERRCODE='PDC02',MESSAGE='Another session changed this drive. Refresh and review its latest details.';
    END IF;
    IF previous.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='PDC01',MESSAGE='A cancelled drive cannot be changed or reopened.';
    END IF;
    IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
    was_open := previous.is_active AND previous.deadline>clock_timestamp();
    edited := previous;

    IF p_action='edit' THEN
        IF p_changes - ARRAY['title','location','description','ctc_lpa','tier','min_cgpa','max_backlogs_allowed',
            'allowed_departments','required_skills','requirement_embedding'] <> '{}'::jsonb THEN
            RAISE invalid_parameter_value USING MESSAGE='Unexpected field in drive edit.';
        END IF;
        IF (p_changes ? 'ctc_lpa' AND (p_changes->>'ctc_lpa')::numeric NOT BETWEEN 0.01 AND 999.99)
            OR (p_changes ? 'min_cgpa' AND (p_changes->>'min_cgpa')::numeric NOT BETWEEN 0 AND 10) THEN
            RAISE invalid_parameter_value USING MESSAGE='Check the package and minimum CGPA.';
        END IF;
        edited := jsonb_populate_record(previous,p_changes - 'requirement_embedding');
        edited.title := btrim(edited.title);
        edited.description := btrim(edited.description);
        edited.location := btrim(edited.location);
        IF coalesce(length(edited.title),0) NOT BETWEEN 1 AND 180 OR coalesce(length(edited.description),0) NOT BETWEEN 1 AND 20000
            OR coalesce(length(edited.location),0) NOT BETWEEN 1 AND 180 OR edited.ctc_lpa IS NULL OR edited.ctc_lpa NOT BETWEEN 0.01 AND 999.99
            OR edited.tier IS NULL OR edited.min_cgpa IS NULL OR edited.min_cgpa NOT BETWEEN 0 AND 10
            OR edited.max_backlogs_allowed IS NULL OR edited.max_backlogs_allowed NOT BETWEEN 0 AND 20
            OR coalesce(cardinality(edited.required_skills),0) NOT BETWEEN 1 AND 80
            OR coalesce(cardinality(edited.allowed_departments),0) NOT BETWEEN 1 AND 80
            OR array_ndims(edited.allowed_departments)<>1 OR array_ndims(edited.required_skills)<>1
            OR EXISTS (SELECT FROM unnest(edited.required_skills || edited.allowed_departments) x
                WHERE nullif(btrim(x),'') IS NULL OR length(x)>160) THEN
            RAISE invalid_parameter_value USING MESSAGE='Check the description, package, location, skills and academic requirements.';
        END IF;
        IF previous.title IS DISTINCT FROM edited.title THEN changes:=array_append(changes,'job title'); END IF;
        IF previous.description IS DISTINCT FROM edited.description THEN
            changes:=array_append(changes,'job description');
            -- Never keep a score derived from an obsolete description.
            edited.requirement_embedding := (p_changes->>'requirement_embedding')::extensions.vector(3072);
        END IF;
        IF previous.location IS DISTINCT FROM edited.location THEN changes:=array_append(changes,'location ('||edited.location||')'); END IF;
        IF previous.ctc_lpa IS DISTINCT FROM edited.ctc_lpa THEN changes:=array_append(changes,'package ('||edited.ctc_lpa||' LPA)'); END IF;
        IF previous.tier IS DISTINCT FROM edited.tier THEN changes:=array_append(changes,'tier ('||edited.tier||')'); END IF;
        IF previous.required_skills IS DISTINCT FROM edited.required_skills THEN changes:=array_append(changes,'required skills'); END IF;
        IF (previous.min_cgpa,previous.max_backlogs_allowed,previous.allowed_departments)
            IS DISTINCT FROM (edited.min_cgpa,edited.max_backlogs_allowed,edited.allowed_departments) THEN
            changes:=array_append(changes,'eligibility for new applications');
        END IF;
        IF cardinality(changes)=0 THEN RAISE invalid_parameter_value USING MESSAGE='Change at least one drive detail.'; END IF;
        summary := 'HR updated the '||array_to_string(changes,', ')||'. Existing applications remain on file.';
    ELSIF p_action IN ('extend','reopen') THEN
        IF p_changes - 'deadline' <> '{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
        requested_deadline := (p_changes->>'deadline')::timestamptz;
        IF requested_deadline IS NULL OR NOT isfinite(requested_deadline) OR requested_deadline<=clock_timestamp()
            OR (p_action='extend' AND (NOT was_open OR requested_deadline<=previous.deadline))
            OR (p_action='reopen' AND was_open) THEN
            RAISE invalid_parameter_value USING MESSAGE='Choose a future deadline. An extension must be later than the current deadline.';
        END IF;
        edited.deadline:=requested_deadline;
        edited.is_active:=true;
        summary:=CASE WHEN p_action='extend' THEN 'HR extended the application deadline.' ELSE 'HR reopened applications.' END;
    ELSIF p_action='close' THEN
        IF NOT was_open OR p_changes<>'{}'::jsonb THEN RAISE invalid_parameter_value USING MESSAGE='Applications are already closed.'; END IF;
        edited.is_active:=false;
        summary:='HR closed applications early. Existing applications and interviews will continue.';
    ELSIF p_action='cancel' THEN
        IF p_changes - 'reason' <> '{}'::jsonb OR jsonb_typeof(p_changes->'reason') IS DISTINCT FROM 'string'
            OR coalesce(length(btrim(p_changes->>'reason')),0) NOT BETWEEN 1 AND 500 THEN
            RAISE invalid_parameter_value USING MESSAGE='Provide a cancellation reason of up to 500 characters.';
        END IF;
        IF EXISTS (SELECT FROM public.placement_offers WHERE job_id=p_job_id
            AND accepted_by_student IS DISTINCT FROM false AND expired_at IS NULL) THEN
            RAISE EXCEPTION USING ERRCODE='PDC03',MESSAGE='This drive has a pending or accepted offer. It cannot be cancelled.';
        END IF;
        edited.is_active:=false;
        edited.cancelled_at:=clock_timestamp();
        edited.cancellation_reason:=btrim(p_changes->>'reason');
        summary:='All further rounds and interviews are cancelled. '||edited.cancellation_reason;
    ELSE
        RAISE invalid_parameter_value USING MESSAGE='Unknown drive action.';
    END IF;

    UPDATE public.jobs SET title=edited.title,description=edited.description,location=edited.location,
        ctc_lpa=edited.ctc_lpa,tier=edited.tier,min_cgpa=edited.min_cgpa,max_backlogs_allowed=edited.max_backlogs_allowed,
        required_skills=edited.required_skills,allowed_departments=edited.allowed_departments,
        requirement_embedding=edited.requirement_embedding,deadline=edited.deadline,is_active=edited.is_active,
        cancelled_at=edited.cancelled_at,cancellation_reason=edited.cancellation_reason,revision=previous.revision+1
    WHERE id=p_job_id RETURNING * INTO edited;

    IF p_action='cancel' THEN
        -- The existing interview trigger frees both the student and panel slots,
        -- retires reminders and appends the student's timeline event.
        UPDATE public.applications SET status='drive_cancelled'
        WHERE job_id=p_job_id AND status IN ('applied','shortlisted','aptitude_cleared','interviewing','technical_cleared','hr_cleared');
    END IF;

    UPDATE public.student_notifications SET is_read=true
    WHERE job_id=p_job_id AND NOT is_read AND kind IN ('drive','deadline');

    -- One receipt per student, including people who could apply before a
    -- criteria change. Never notify the entire college for an unrelated drive.
    WITH interested AS (
        SELECT student_id FROM public.applications WHERE job_id=p_job_id
        UNION SELECT student_id FROM public.drive_bookmarks WHERE job_id=p_job_id
        UNION SELECT student_id FROM public.student_notifications
            WHERE job_id=p_job_id AND kind IN ('drive','deadline')
        UNION SELECT s.id FROM public.students s
            WHERE s.academic_verified_at IS NOT NULL AND s.is_blacklisted IS FALSE
              AND s.is_placed IS FALSE AND s.has_pending_offer IS FALSE
              AND EXISTS (SELECT FROM unnest(ARRAY[previous,edited]) j
                WHERE j.is_active AND j.deadline>statement_timestamp()
                    AND s.cgpa BETWEEN j.min_cgpa AND 10 AND s.active_backlogs BETWEEN 0 AND j.max_backlogs_allowed
                    AND EXISTS (SELECT FROM unnest(j.allowed_departments) d
                        WHERE lower(public.academic_review_branch(d,NULL))=lower(public.academic_review_branch(s.branch,s.department))))
              AND cardinality(recruvia_private.profile_gaps_for_notifications(s.id))=0
    )
    INSERT INTO public.student_notifications(student_id,job_id,kind,event_kind,drive_label,drive_summary,drive_revision,drive_deadline)
    SELECT i.student_id,p_job_id,'drive_update',p_action,employer||' · '||edited.title,summary,edited.revision,
        CASE WHEN edited.is_active AND edited.deadline>statement_timestamp() THEN edited.deadline END
    FROM interested i JOIN public.users u ON u.id=i.student_id WHERE u.is_active AND u.role='student';
    GET DIAGNOSTICS delivered = ROW_COUNT;
    RETURN delivered;
END;
$$;
CREATE FUNCTION public.manage_campus_drive(p_job_id uuid,p_revision integer,p_action text,p_changes jsonb)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.manage_campus_drive(p_job_id,p_revision,p_action,p_changes); $$;
REVOKE ALL ON FUNCTION public.manage_campus_drive(uuid,integer,text,jsonb),recruvia_private.manage_campus_drive(uuid,integer,text,jsonb)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.manage_campus_drive(uuid,integer,text,jsonb),recruvia_private.manage_campus_drive(uuid,integer,text,jsonb)
    TO authenticated;

-- The original student listing keeps its RLS visibility and gains the cancellation details.
DROP FUNCTION public.student_campus_drives();
CREATE FUNCTION public.student_campus_drives()
RETURNS TABLE (
    id uuid, company_name text, company_website text, title text, description text,
    location text, ctc_lpa numeric, tier text, required_skills text[], min_cgpa numeric,
    max_backlogs_allowed integer, allowed_departments text[], deadline timestamptz,
    is_active boolean, application_status text, cancelled_at timestamptz, cancellation_reason text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT j.id, c.company_name, c.company_website, j.title, j.description, j.location,
           j.ctc_lpa, j.tier::text, j.required_skills, j.min_cgpa, j.max_backlogs_allowed,
           j.allowed_departments, j.deadline, j.is_active, a.status::text, j.cancelled_at, j.cancellation_reason
    FROM public.jobs j
    CROSS JOIN LATERAL recruvia_private.drive_company(j.id) AS c
    LEFT JOIN public.applications a ON a.job_id = j.id AND a.student_id = (SELECT auth.uid())
    ORDER BY (j.is_active AND j.deadline > now()) DESC, j.created_at DESC, j.id;
$$;
REVOKE ALL ON FUNCTION public.student_campus_drives() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.student_campus_drives() TO authenticated;
NOTIFY pgrst, 'reload schema';
