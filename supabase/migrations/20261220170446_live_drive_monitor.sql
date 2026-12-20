-- The existing publication contains a drive ID and a revision, never an applicant.
CREATE POLICY "Approved TPOs watch drive updates"
    ON public.recruitment_board_updates FOR SELECT TO authenticated
    USING ((SELECT public.is_approved_tpo()));

-- Recruitment outcomes and attendance are independent. Keep a version even
-- when an officer clears a mark, so a stale browser cannot replay an edit.
CREATE TABLE recruvia_private.drive_attendance (
    application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
    round_key text NOT NULL CHECK (round_key IN ('checkin','aptitude','technical','hr')),
    mark text NOT NULL CHECK (mark IN ('present','absent','unmarked')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    recorded_by uuid NOT NULL,
    PRIMARY KEY(application_id,round_key)
);
ALTER TABLE recruvia_private.drive_attendance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.drive_attendance FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.signal_drive_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    INSERT INTO public.recruitment_board_updates AS board(job_id) VALUES(NEW.id)
    ON CONFLICT(job_id) DO UPDATE SET revision=board.revision+1;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.signal_drive_edit() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER monitor_drive_edit AFTER UPDATE OF revision ON public.jobs
    FOR EACH ROW WHEN (NEW.revision IS DISTINCT FROM OLD.revision)
    EXECUTE FUNCTION recruvia_private.signal_drive_edit();

CREATE FUNCTION recruvia_private.mark_drive_attendance(
    p_job_id uuid,p_application_id uuid,p_round text,p_mark text,p_revision integer
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    drive public.jobs%ROWTYPE;
    next_revision integer;
BEGIN
    IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
    SELECT * INTO drive FROM public.jobs WHERE id=p_job_id FOR SHARE;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    PERFORM FROM public.users u
    WHERE u.id=auth.uid() AND u.is_active AND u.role='tpo' AND u.tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN
        PERFORM FROM public.users u JOIN public.recruiters r ON r.id=u.id
        WHERE u.id=auth.uid() AND u.id=drive.recruiter_id AND u.role='hr' AND u.is_active
            AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL FOR SHARE OF u,r;
        IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Only an approved TPO or the assigned approved HR can record attendance.'; END IF;
    END IF;
    IF drive.cancelled_at IS NOT NULL THEN
        RAISE invalid_parameter_value USING MESSAGE='Attendance is locked for cancelled drives.';
    END IF;
    IF p_round IS NULL OR p_round NOT IN ('checkin','aptitude','technical','hr') OR p_mark IS NULL
        OR p_mark NOT IN ('present','absent','unmarked') OR p_revision IS NULL OR p_revision<0 THEN
        RAISE invalid_parameter_value USING MESSAGE='Invalid round, mark or revision.';
    END IF;
    PERFORM FROM public.applications WHERE job_id=p_job_id AND id=p_application_id FOR UPDATE;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Applicant unavailable on this drive.'; END IF;
    IF p_revision=0 THEN
        INSERT INTO recruvia_private.drive_attendance(application_id,round_key,mark,recorded_by)
        VALUES(p_application_id,p_round,p_mark,auth.uid())
        ON CONFLICT DO NOTHING RETURNING revision INTO next_revision;
    ELSE
        UPDATE recruvia_private.drive_attendance SET mark=p_mark,revision=revision+1,
            recorded_by=auth.uid(),recorded_at=clock_timestamp()
        WHERE application_id=p_application_id AND round_key=p_round AND revision=p_revision
        RETURNING revision INTO next_revision;
    END IF;
    IF next_revision IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='PAT01', MESSAGE='Another officer changed this mark. Review the latest attendance before retrying.';
    END IF;
    INSERT INTO public.recruitment_board_updates AS board(job_id) VALUES(p_job_id)
    ON CONFLICT(job_id) DO UPDATE SET revision=board.revision+1;
    RETURN next_revision;
END;
$$;

-- Read a consistent drive snapshot, with no private remarks, interview links,
-- ratings, contact details, files or other companies' applications.
CREATE FUNCTION recruvia_private.live_drive_monitor(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    drive public.jobs%ROWTYPE;
    checked timestamptz:=statement_timestamp();
    officer boolean:=public.is_approved_tpo();
    eligible integer;
    eligible_applied integer;
    result jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT (officer OR recruvia_private.approved_drive_owner(p_job_id)) THEN
        RAISE insufficient_privilege USING MESSAGE='Drive monitoring access denied.';
    END IF;
    SELECT * INTO drive FROM public.jobs WHERE id=p_job_id;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    IF officer THEN
        SELECT count(*),count(a.id) INTO eligible,eligible_applied
        FROM public.students s JOIN public.users u ON u.id=s.id AND u.role='student'
        LEFT JOIN public.applications a ON a.student_id=s.id AND a.job_id=p_job_id
        WHERE cardinality(recruvia_private.drive_rejection_reasons(s,u.is_active,drive,checked))=0;
    END IF;
    WITH cohort AS MATERIALIZED (
        SELECT a.id,s.full_name AS name,s.usn,s.graduation_year AS year,
            coalesce(public.academic_review_branch(s.branch,s.department),'Unspecified') AS branch,
            a.status AS stage,a.interview_at,a.interview_end_at,a.interview_location,a.interview_round
        FROM public.applications a JOIN public.students s ON s.id=a.student_id WHERE a.job_id=p_job_id
    ), visits AS (
        -- Only observed steps count. A repeated step can contribute at most
        -- once to a given student's count and once to each conversion.
        SELECT e.application_id,jsonb_agg(e.status ORDER BY e.id) AS stages
        FROM public.application_events e JOIN cohort c ON c.id=e.application_id
        GROUP BY e.application_id
    ), attendance AS (
        SELECT m.application_id,jsonb_object_agg(m.round_key,jsonb_build_object(
            'mark',m.mark,'revision',m.revision,'recorded_at',m.recorded_at)) AS marks
        FROM recruvia_private.drive_attendance m JOIN cohort c ON c.id=m.application_id GROUP BY m.application_id
    )
    SELECT jsonb_build_object(
        'checked_at',checked,'job_id',drive.id,'title',drive.title,
        'company',(SELECT company_name FROM public.recruiters WHERE id=drive.recruiter_id),
        'cancelled',drive.cancelled_at IS NOT NULL,'open',drive.is_active AND drive.deadline>checked,
        'eligible',eligible,'eligible_applied',eligible_applied,
        'total',count(*),'students',coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object(
            'events',coalesce(v.stages,'[]'::jsonb),'attendance',coalesce(m.marks,'{}'::jsonb)
        ) ORDER BY c.usn,c.id),'[]'::jsonb)
    ) INTO result FROM cohort c LEFT JOIN visits v ON v.application_id=c.id
        LEFT JOIN attendance m ON m.application_id=c.id;
    RETURN result;
END;
$$;
CREATE FUNCTION public.live_drive_monitor(p_job_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.live_drive_monitor(p_job_id); $$;
CREATE FUNCTION public.mark_drive_attendance(p_job_id uuid,p_application_id uuid,p_round text,p_mark text,p_revision integer)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.mark_drive_attendance(p_job_id,p_application_id,p_round,p_mark,p_revision); $$;
REVOKE ALL ON FUNCTION public.live_drive_monitor(uuid),recruvia_private.live_drive_monitor(uuid),
    public.mark_drive_attendance(uuid,uuid,text,text,integer),recruvia_private.mark_drive_attendance(uuid,uuid,text,text,integer)
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.live_drive_monitor(uuid),recruvia_private.live_drive_monitor(uuid),
    public.mark_drive_attendance(uuid,uuid,text,text,integer),recruvia_private.mark_drive_attendance(uuid,uuid,text,text,integer)
    TO authenticated;
NOTIFY pgrst,'reload schema';
