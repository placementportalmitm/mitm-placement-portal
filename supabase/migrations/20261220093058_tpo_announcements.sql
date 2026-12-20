-- The placement roster and announcement delivery share one qualification rule.
-- Only internal functions can evaluate other students' profiles.
CREATE FUNCTION recruvia_private.drive_rejection_reasons(s public.students,active_student boolean,drive public.jobs,checked timestamptz)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
    SELECT array_remove(ARRAY[
                CASE WHEN active_student IS NOT TRUE THEN 'Inactive student account' END,
                CASE WHEN (s).is_blacklisted IS NOT FALSE AND NOT recruvia_private.suspension_due((s).id) THEN 'Placement restriction' END,
                CASE WHEN (s).is_placed THEN 'Already placed' END,
                -- Application submission releases overdue offers before checking the lock.
                CASE WHEN (s).has_pending_offer AND NOT EXISTS (
                    SELECT FROM public.placement_offers o WHERE o.student_id=(s).id
                    AND o.accepted_by_student IS NULL AND o.expired_at IS NULL AND o.expires_at<=checked
                ) THEN 'Pending offer' END,
                CASE WHEN (s).academic_verified_at IS NULL THEN 'Academics awaiting verification' END,
                CASE WHEN ((drive).min_cgpa BETWEEN 0 AND 10) IS NOT TRUE THEN 'Invalid drive CGPA cutoff'
                    WHEN (s).cgpa < (drive).min_cgpa THEN 'CGPA below ' || (drive).min_cgpa END,
                CASE WHEN (drive).max_backlogs_allowed IS NULL OR (drive).max_backlogs_allowed < 0 THEN 'Invalid drive backlog limit'
                    WHEN (s).active_backlogs > (drive).max_backlogs_allowed THEN 'Backlogs exceed ' || (drive).max_backlogs_allowed END,
                CASE WHEN public.academic_review_branch((s).branch,(s).department) IS NOT NULL AND NOT EXISTS (
                    SELECT FROM unnest((drive).allowed_departments) AS allowed(branch)
                    WHERE lower(regexp_replace(allowed.branch, '^[[:space:]]+|[[:space:]]+$', '', 'g'))
                        = lower(public.academic_review_branch((s).branch,(s).department))
                ) THEN 'Branch not eligible' END
            ], NULL) || CASE WHEN active_student THEN ARRAY(
                SELECT 'Missing or invalid ' || gap
                FROM unnest(recruvia_private.profile_gaps_for_notifications((s).id)) AS gaps(gap)
            ) ELSE ARRAY[]::text[] END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.drive_rejection_reasons(public.students,boolean,public.jobs,timestamptz)
    FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION recruvia_private.tpo_eligibility_roster(p_job_id uuid)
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
            recruvia_private.drive_rejection_reasons(s,u.is_active,drive,checked) AS reasons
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

-- One immutable message, one durable inbox entry per actual recipient.
-- No student can read a future broadcast or see its targeting criteria.
CREATE TABLE recruvia_private.announcements (
    id uuid PRIMARY KEY,
    author_id uuid NOT NULL,
    author text NOT NULL,
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 140),
    body text NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
    audience text NOT NULL CHECK (audience IN ('all','filtered','eligible','outstanding')),
    branches text[] NOT NULL,
    semesters integer[] NOT NULL,
    drive_id uuid,
    drive_label text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    send_at timestamptz NOT NULL CHECK (isfinite(send_at)),
    finished_at timestamptz,
    state text NOT NULL DEFAULT 'scheduled' CHECK (state IN ('scheduled','sent','skipped','cancelled')),
    outcome text,
    CHECK ((state='scheduled')=(finished_at IS NULL)),
    CHECK ((audience IN ('eligible','outstanding'))=(drive_id IS NOT NULL))
);
ALTER TABLE recruvia_private.announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.announcements FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX announcements_due ON recruvia_private.announcements(send_at,id) WHERE state='scheduled';
CREATE INDEX announcement_history ON recruvia_private.announcements(created_at DESC,id);

ALTER TABLE public.student_notifications
    DROP CONSTRAINT student_notifications_kind_check,
    DROP CONSTRAINT placement_notice_shape,
    ADD COLUMN announcement_id uuid REFERENCES recruvia_private.announcements(id) ON DELETE CASCADE,
    ADD COLUMN announcement_title text,
    ADD COLUMN announcement_body text,
    ADD CONSTRAINT student_notifications_kind_check CHECK (kind IN
        ('drive','deadline','shortlist','interview','offer','stage','drive_update','placement','announcement')),
    ADD CONSTRAINT placement_notice_shape CHECK (
        (kind='placement' AND job_id IS NULL AND event_kind IS NOT NULL AND event_kind IN ('suspended','restored','expired')
            AND placement_reason IS NOT NULL AND length(placement_reason) BETWEEN 1 AND 500)
        OR (kind<>'placement' AND (job_id IS NULL)=(kind='announcement') AND placement_reason IS NULL AND placement_until IS NULL)),
    ADD CONSTRAINT announcement_shape CHECK (
        (kind='announcement' AND announcement_id IS NOT NULL AND announcement_title IS NOT NULL AND announcement_body IS NOT NULL)
        OR (kind<>'announcement' AND announcement_id IS NULL AND announcement_title IS NULL AND announcement_body IS NULL));
CREATE UNIQUE INDEX announcement_once ON public.student_notifications(announcement_id,student_id)
    WHERE announcement_id IS NOT NULL;

-- Each selected group narrows the previous group. Never use a caller-supplied
-- list of student IDs. An eligibility message requires a currently open drive.
CREATE FUNCTION recruvia_private.announcement_recipients(a recruvia_private.announcements)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
    SELECT s.id FROM public.students s JOIN public.users u ON u.id=s.id
    LEFT JOIN public.jobs j ON j.id=(a).drive_id
    WHERE u.role='student' AND u.is_active
      AND (cardinality((a).semesters)=0 OR s.current_semester=ANY((a).semesters))
      AND (cardinality((a).branches)=0 OR EXISTS (
        SELECT FROM unnest((a).branches) b WHERE lower(public.academic_review_branch(b,NULL))
            =lower(public.academic_review_branch(s.branch,s.department))))
      AND CASE WHEN (a).audience IN ('eligible','outstanding') THEN
        j.id IS NOT NULL AND cardinality(recruvia_private.drive_rejection_reasons(s,u.is_active,j,statement_timestamp()))=0
        AND ((a).audience='eligible' OR NOT EXISTS (
            SELECT FROM public.applications app WHERE app.job_id=j.id AND app.student_id=s.id))
        ELSE (a).audience IN ('all','filtered') END;
$$;

CREATE FUNCTION recruvia_private.announcement_drive(p_drive uuid,p_time timestamptz)
RETURNS text LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=''
AS $$
    SELECT r.company_name||' · '||j.title FROM public.jobs j
    JOIN public.recruiters r ON r.id=j.recruiter_id JOIN public.users u ON u.id=r.id
    WHERE j.id=p_drive AND j.is_active AND j.cancelled_at IS NULL AND j.deadline>p_time
        AND u.is_active AND u.role='hr' AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    FOR SHARE OF j,r,u;
$$;

-- Row locks serialize cancellation, immediate publication, retries and cron.
-- Inbox, push queue and final state commit together or all roll back.
CREATE FUNCTION recruvia_private.deliver_announcement(p_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE
    item recruvia_private.announcements%ROWTYPE;
    problem text;
    delivered integer := 0;
BEGIN
    SELECT * INTO item FROM recruvia_private.announcements
        WHERE id=p_id AND state='scheduled' AND send_at<=clock_timestamp() FOR UPDATE;
    IF NOT FOUND THEN RETURN 0; END IF;
    PERFORM FROM public.users WHERE id=item.author_id AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN
        problem:='The author is no longer an approved placement officer.';
    ELSIF item.drive_id IS NOT NULL AND recruvia_private.announcement_drive(item.drive_id,clock_timestamp()) IS NULL THEN
        problem:='The drive is closed or its recruiter is unavailable.';
    ELSE
        INSERT INTO public.student_notifications(student_id,kind,announcement_id,announcement_title,announcement_body)
        SELECT recipient,'announcement',item.id,item.title,item.body
        FROM recruvia_private.announcement_recipients(item) recipient;
        GET DIAGNOSTICS delivered = ROW_COUNT;
        IF delivered=0 THEN problem:='No students matched at delivery time.'; END IF;
    END IF;
    UPDATE recruvia_private.announcements SET finished_at=clock_timestamp(),outcome=problem,
        state=CASE WHEN problem IS NULL THEN 'sent' ELSE 'skipped' END WHERE id=p_id;
    RETURN delivered;
END;
$$;

CREATE FUNCTION recruvia_private.dispatch_announcements()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE
    due uuid;
    total integer := 0;
BEGIN
    FOR due IN SELECT id FROM recruvia_private.announcements WHERE state='scheduled'
        AND send_at<=statement_timestamp() ORDER BY send_at,id LIMIT 50 FOR UPDATE SKIP LOCKED
    LOOP
        BEGIN
            total:=total+recruvia_private.deliver_announcement(due);
        EXCEPTION WHEN OTHERS THEN
            -- A failing delivery cannot block the other scheduled messages.
            UPDATE recruvia_private.announcements SET state='skipped',finished_at=clock_timestamp(),
                outcome='Delivery failed. Review and send again. Reference '||SQLSTATE WHERE id=due;
        END;
    END LOOP;
    RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.announcement_recipients(recruvia_private.announcements),
    recruvia_private.announcement_drive(uuid,timestamptz),recruvia_private.deliver_announcement(uuid),
    recruvia_private.dispatch_announcements() FROM PUBLIC,anon,authenticated,service_role;
SELECT cron.schedule('recruvia-announcements','* * * * *','SELECT recruvia_private.dispatch_announcements()');

-- A null expected count is a dry run. The confirmation rechecks the count and
-- the same message UUID prevents double publication after a lost response.
CREATE FUNCTION recruvia_private.prepare_announcement(p_id uuid,p_title text,p_body text,p_audience text,p_branches text[],p_semesters integer[],p_drive uuid,p_send_at timestamptz,p_expected integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    draft recruvia_private.announcements%ROWTYPE;
    recipients integer;
BEGIN
    SELECT email INTO draft.author FROM public.users
        WHERE id=auth.uid() AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Only active approved TPOs can send announcements.'; END IF;
    draft.title:=regexp_replace(p_title,'^[[:space:]]+|[[:space:]]+$','','g');
    draft.body:=regexp_replace(p_body,'^[[:space:]]+|[[:space:]]+$','','g');
    IF p_id IS NULL OR coalesce(length(draft.title),0) NOT BETWEEN 1 AND 140
        OR coalesce(length(draft.body),0) NOT BETWEEN 1 AND 3000 THEN
        RAISE invalid_parameter_value USING MESSAGE='Enter a title up to 140 characters and a message up to 3,000 characters.';
    END IF;
    IF p_audience IS NULL OR p_audience NOT IN ('all','filtered','eligible','outstanding')
        OR (p_audience IN ('eligible','outstanding'))<>(p_drive IS NOT NULL)
        OR p_branches IS NULL OR p_semesters IS NULL
        OR cardinality(p_branches)>80 OR cardinality(p_semesters)>8
        OR array_ndims(p_branches)>1 OR array_ndims(p_semesters)>1
        OR EXISTS (SELECT FROM unnest(p_branches) b WHERE public.academic_review_branch(b,NULL) IS NULL OR length(b)>160)
        OR EXISTS (SELECT FROM unnest(p_semesters) n WHERE n IS NULL OR n NOT BETWEEN 1 AND 8)
        OR (p_audience='all' AND cardinality(p_branches)+cardinality(p_semesters)<>0)
        OR (p_audience='filtered' AND cardinality(p_branches)+cardinality(p_semesters)=0) THEN
        RAISE invalid_parameter_value USING MESSAGE='Check the audience, branches, semesters and drive selection.';
    END IF;
    IF p_send_at IS NOT NULL AND (NOT isfinite(p_send_at) OR p_send_at<=clock_timestamp()) THEN
        RAISE invalid_parameter_value USING MESSAGE='Choose a future delivery time or send now.';
    END IF;
    draft.send_at:=coalesce(p_send_at,clock_timestamp());
    draft.audience:=p_audience;
    draft.branches:=p_branches;
    draft.semesters:=p_semesters;
    draft.drive_id:=p_drive;
    IF p_drive IS NOT NULL THEN
        draft.drive_label:=recruvia_private.announcement_drive(p_drive,draft.send_at);
        IF draft.drive_label IS NULL THEN
            RAISE invalid_parameter_value USING MESSAGE='Choose an approved open drive and send before its deadline.';
        END IF;
    END IF;
    IF p_expected IS NULL OR p_send_at IS NOT NULL THEN
        SELECT count(*) INTO recipients FROM recruvia_private.announcement_recipients(draft);
        IF p_expected IS NULL THEN RETURN recipients; END IF;
    END IF;
    INSERT INTO recruvia_private.announcements(id,author_id,author,title,body,audience,branches,semesters,drive_id,drive_label,send_at)
    VALUES(p_id,auth.uid(),draft.author,draft.title,draft.body,p_audience,p_branches,p_semesters,p_drive,draft.drive_label,draft.send_at);
    IF p_send_at IS NULL THEN recipients:=recruvia_private.deliver_announcement(p_id); END IF;
    IF recipients<>p_expected OR (p_send_at IS NULL AND recipients=0) THEN
        RAISE EXCEPTION USING ERRCODE='PAN01', MESSAGE='The audience is empty or changed. Preview the announcement again.';
    END IF;
    RETURN recipients;
END;
$$;

CREATE FUNCTION recruvia_private.cancel_announcement(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    actor text;
BEGIN
    SELECT email INTO actor FROM public.users
        WHERE id=auth.uid() AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    UPDATE recruvia_private.announcements SET state='cancelled',finished_at=clock_timestamp(),outcome='Cancelled by '||actor
    WHERE id=p_id AND state='scheduled';
    IF NOT FOUND THEN RAISE invalid_parameter_value USING MESSAGE='This message is no longer scheduled. Refresh the list.'; END IF;
END;
$$;

-- Count the inbox acknowledgements directly. No client-supplied counters or
-- individual read receipts. Students retain their existing own-row read policy.
CREATE FUNCTION recruvia_private.announcement_report(p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 1000000 THEN RAISE invalid_parameter_value; END IF;
    RETURN jsonb_build_object(
        'total',(SELECT count(*) FROM recruvia_private.announcements),
        'items',(SELECT coalesce(jsonb_agg((to_jsonb(a)-'author_id')||jsonb_build_object(
            'read',counts.seen,'unread',counts.unseen) ORDER BY a.created_at DESC,a.id),'[]'::jsonb)
            FROM (SELECT * FROM recruvia_private.announcements ORDER BY created_at DESC,id LIMIT 10 OFFSET p_page*10) a
            CROSS JOIN LATERAL (
                SELECT count(*) FILTER (WHERE n.is_read) seen,count(*) FILTER (WHERE NOT n.is_read) unseen
                FROM public.student_notifications n WHERE n.announcement_id=a.id
            ) counts)
    );
END;
$$;
CREATE FUNCTION public.prepare_announcement(p_id uuid,p_title text,p_body text,p_audience text,p_branches text[],p_semesters integer[],p_drive uuid,p_send_at timestamptz,p_expected integer)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.prepare_announcement(p_id,p_title,p_body,p_audience,p_branches,p_semesters,p_drive,p_send_at,p_expected); $$;
CREATE FUNCTION public.cancel_announcement(p_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.cancel_announcement(p_id); $$;
CREATE FUNCTION public.announcement_report(p_page integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.announcement_report(p_page); $$;
REVOKE ALL ON FUNCTION public.prepare_announcement(uuid,text,text,text,text[],integer[],uuid,timestamptz,integer),
    recruvia_private.prepare_announcement(uuid,text,text,text,text[],integer[],uuid,timestamptz,integer),
    public.cancel_announcement(uuid),recruvia_private.cancel_announcement(uuid),
    public.announcement_report(integer),recruvia_private.announcement_report(integer)
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_announcement(uuid,text,text,text,text[],integer[],uuid,timestamptz,integer),
    recruvia_private.prepare_announcement(uuid,text,text,text,text[],integer[],uuid,timestamptz,integer),
    public.cancel_announcement(uuid),recruvia_private.cancel_announcement(uuid),
    public.announcement_report(integer),recruvia_private.announcement_report(integer)
    TO authenticated;
NOTIFY pgrst, 'reload schema';
