-- A disciplinary hold never changes an application, an interview, or an existing offer.
-- Keep the old flag for the eligibility trigger and HR clients. Reasons never go on
-- the shared student profile. Only the placement office can read the case history.
CREATE TABLE recruvia_private.placement_suspensions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    started_by uuid,
    officer text NOT NULL,
    reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500 AND reason ~ '[^[:space:]]'),
    expires_at timestamptz,
    ended_at timestamptz,
    resolution text,
    ended_by uuid,
    restored_by text,
    resolution_reason text,
    CHECK (expires_at IS NULL OR (isfinite(expires_at) AND expires_at > started_at)),
    CHECK ((resolution IS NULL) = (ended_at IS NULL)),
    CHECK (resolution IS NULL OR resolution IN ('restored','expired')),
    CHECK (resolution IS DISTINCT FROM 'restored' OR (ended_by IS NOT NULL AND restored_by IS NOT NULL
        AND resolution_reason IS NOT NULL AND length(resolution_reason) BETWEEN 1 AND 500)),
    CHECK (resolution IS DISTINCT FROM 'expired' OR (expires_at IS NOT NULL AND ended_at=expires_at))
);
CREATE UNIQUE INDEX one_active_suspension ON recruvia_private.placement_suspensions(student_id) WHERE ended_at IS NULL;
CREATE INDEX suspension_deadlines ON recruvia_private.placement_suspensions(expires_at) WHERE ended_at IS NULL;
CREATE INDEX suspension_history ON recruvia_private.placement_suspensions(student_id,started_at DESC,id);
ALTER TABLE recruvia_private.placement_suspensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.placement_suspensions FROM PUBLIC,anon,authenticated,service_role;

-- Block legacy toggles even from older dashboard tabs. Preserve manual placement
-- edits separately, including the existing pending/accepted offer protection.
CREATE OR REPLACE FUNCTION recruvia_private.set_student_restriction(p_student_id uuid, p_blacklisted boolean,
    p_placed boolean, p_tier public.job_tier)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() OR p_blacklisted IS NOT NULL THEN
        RAISE insufficient_privilege USING MESSAGE='Use the placement suspension review to change restrictions.';
    END IF;
    IF p_placed IS NULL OR p_placed <> (p_tier IS NOT NULL) THEN RAISE invalid_parameter_value; END IF;
    PERFORM FROM public.students WHERE id=p_student_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Student profile unavailable.'; END IF;
    IF EXISTS (SELECT FROM public.placement_offers WHERE student_id=p_student_id
               AND accepted_by_student IS DISTINCT FROM false AND expired_at IS NULL) THEN
        RAISE EXCEPTION 'A pending or accepted offer controls this placement.';
    END IF;
    IF p_placed AND EXISTS (SELECT FROM recruvia_private.placement_suspensions WHERE student_id=p_student_id
        AND ended_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())) THEN
        RAISE EXCEPTION USING ERRCODE='PSU01', MESSAGE='Restore placement eligibility before marking this student as placed.';
    END IF;
    UPDATE public.students SET is_placed=p_placed,current_offer_tier=p_tier WHERE id=p_student_id;
END;
$$;

-- Preserve any earlier restriction without inventing a reason or attributing it to a TPO.
INSERT INTO recruvia_private.placement_suspensions(student_id,officer,reason)
SELECT id,'Imported restriction','This restriction predates disciplinary history. Contact the placement office.'
FROM public.students WHERE is_blacklisted;

ALTER TABLE public.student_notifications
    ALTER COLUMN job_id DROP NOT NULL,
    DROP CONSTRAINT student_notifications_kind_check,
    ADD CONSTRAINT student_notifications_kind_check CHECK (kind IN
        ('drive','deadline','shortlist','interview','offer','stage','drive_update','placement')),
    ADD COLUMN placement_reason text,
    ADD COLUMN placement_until timestamptz,
    ADD CONSTRAINT placement_notice_shape CHECK (
        (kind='placement' AND job_id IS NULL AND event_kind IS NOT NULL AND event_kind IN ('suspended','restored','expired')
            AND placement_reason IS NOT NULL AND length(placement_reason) BETWEEN 1 AND 500)
        OR (kind<>'placement' AND job_id IS NOT NULL AND placement_reason IS NULL AND placement_until IS NULL));

-- Both the scheduler and a request at the exact deadline can end a suspension.
-- Always lock the student first. Only the transaction closing the case sends a notice.
CREATE FUNCTION recruvia_private.expire_suspensions(p_student_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE
    due record;
    n integer := 0;
BEGIN
    FOR due IN
        SELECT h.id,h.student_id FROM recruvia_private.placement_suspensions h
        JOIN public.students s ON s.id=h.student_id
        WHERE h.ended_at IS NULL AND h.expires_at<=clock_timestamp()
          AND (p_student_id IS NULL OR s.id=p_student_id)
        ORDER BY s.id FOR UPDATE OF s SKIP LOCKED
    LOOP
        UPDATE recruvia_private.placement_suspensions SET resolution='expired',ended_at=expires_at
        WHERE id=due.id AND ended_at IS NULL AND expires_at<=clock_timestamp();
        IF NOT FOUND THEN CONTINUE; END IF;
        UPDATE public.students SET is_blacklisted=false WHERE id=due.student_id;
        INSERT INTO public.student_notifications(student_id,kind,event_kind,placement_reason)
        VALUES(due.student_id,'placement','expired','Your suspension ended automatically. The usual placement rules still apply.');
        n:=n+1;
    END LOOP;
    RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.expire_suspensions(uuid) FROM PUBLIC,anon,authenticated,service_role;
SELECT cron.schedule('recruvia-expire-suspensions','* * * * *','SELECT recruvia_private.expire_suspensions()');

CREATE FUNCTION recruvia_private.suspension_history(p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF p_student_id IS NULL OR auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    PERFORM recruvia_private.expire_suspensions(p_student_id);
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(h)-ARRAY['student_id','started_by','ended_by']
                    ORDER BY h.started_at DESC,h.id),'[]'::jsonb)
        FROM recruvia_private.placement_suspensions h WHERE h.student_id=p_student_id);
END;
$$;

CREATE FUNCTION recruvia_private.change_suspension(
    p_student_id uuid,p_action text,p_reason text,p_expires_at timestamptz,p_expected_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    actor text;
    prior recruvia_private.placement_suspensions%ROWTYPE;
    stamp timestamptz;
    notice text;
BEGIN
    SELECT email INTO actor FROM public.users WHERE id=auth.uid() AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Only active approved TPOs may change suspensions.'; END IF;
    p_reason:=regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g');
    IF p_reason IS NULL OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_action IS NULL OR p_action NOT IN ('suspend','restore') THEN
        RAISE invalid_parameter_value USING MESSAGE='Select a valid action and enter a reason of 1 to 500 characters.';
    END IF;
    PERFORM FROM public.students s JOIN public.users u ON u.id=s.id
    WHERE s.id=p_student_id AND u.role='student' FOR UPDATE OF s FOR SHARE OF u;
    IF NOT FOUND THEN RAISE invalid_parameter_value USING MESSAGE='Student profile unavailable.'; END IF;
    PERFORM recruvia_private.expire_suspensions(p_student_id);
    SELECT * INTO prior FROM recruvia_private.placement_suspensions WHERE student_id=p_student_id ORDER BY started_at DESC,id LIMIT 1;
    stamp:=clock_timestamp();
    IF p_expected_id IS DISTINCT FROM prior.id OR
       ((prior.id IS NOT NULL AND prior.ended_at IS NULL) <> (p_action='restore')) THEN
        RAISE EXCEPTION USING ERRCODE='PSU02', MESSAGE='The suspension status changed. Refresh and review the latest history.';
    END IF;
    IF p_action='suspend' THEN
        IF p_expires_at IS NOT NULL AND (NOT isfinite(p_expires_at) OR p_expires_at<=stamp) THEN
            RAISE invalid_parameter_value USING MESSAGE='Choose a future expiry time.';
        END IF;
        INSERT INTO recruvia_private.placement_suspensions(student_id,started_at,started_by,officer,reason,expires_at)
        VALUES(p_student_id,stamp,auth.uid(),actor,p_reason,p_expires_at);
        notice:='suspended';
    ELSE
        IF p_expires_at IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
        UPDATE recruvia_private.placement_suspensions SET resolution='restored',ended_at=stamp,
            ended_by=auth.uid(),restored_by=actor,resolution_reason=p_reason WHERE id=prior.id AND ended_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='PSU02', MESSAGE='This suspension has already ended.'; END IF;
        notice:='restored';
    END IF;
    UPDATE public.students SET is_blacklisted=(p_action='suspend') WHERE id=p_student_id;
    INSERT INTO public.student_notifications(student_id,kind,event_kind,placement_reason,placement_until)
    VALUES(p_student_id,'placement',notice,p_reason,p_expires_at);
    RETURN recruvia_private.suspension_history(p_student_id);
END;
$$;

CREATE FUNCTION recruvia_private.my_placement_suspension()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    student uuid:=auth.uid();
BEGIN
    IF student IS NULL OR NOT EXISTS (SELECT FROM public.users WHERE id=student AND role='student' AND is_active)
        THEN RAISE insufficient_privilege; END IF;
    PERFORM recruvia_private.expire_suspensions(student);
    RETURN (SELECT jsonb_build_object('reason',reason,'expires_at',expires_at)
        FROM recruvia_private.placement_suspensions WHERE student_id=student AND ended_at IS NULL);
END;
$$;

CREATE FUNCTION public.my_placement_suspension()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.my_placement_suspension(); $$;
CREATE FUNCTION public.suspension_history(p_student_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.suspension_history(p_student_id); $$;
CREATE FUNCTION public.change_suspension(p_student_id uuid,p_action text,p_reason text,p_expires_at timestamptz,p_expected_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.change_suspension(p_student_id,p_action,p_reason,p_expires_at,p_expected_id); $$;

REVOKE ALL ON FUNCTION public.my_placement_suspension(),recruvia_private.my_placement_suspension(),
    public.suspension_history(uuid),recruvia_private.suspension_history(uuid),
    public.change_suspension(uuid,text,text,timestamptz,uuid),recruvia_private.change_suspension(uuid,text,text,timestamptz,uuid)
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.my_placement_suspension(),recruvia_private.my_placement_suspension(),
    public.suspension_history(uuid),recruvia_private.suspension_history(uuid),
    public.change_suspension(uuid,text,text,timestamptz,uuid),recruvia_private.change_suspension(uuid,text,text,timestamptz,uuid)
    TO authenticated;

-- Run before the existing academic, placement and profile checks. A late cron
-- run must never delay an otherwise eligible application.
CREATE FUNCTION recruvia_private.check_application_suspension()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF auth.uid()=NEW.student_id THEN
        PERFORM FROM public.students WHERE id=NEW.student_id FOR UPDATE;
        PERFORM recruvia_private.expire_suspensions(NEW.student_id);
        IF EXISTS (SELECT FROM public.students WHERE id=NEW.student_id AND is_blacklisted) THEN
            RAISE EXCEPTION USING ERRCODE='PSU01',MESSAGE='Placement applications are suspended. Check your notifications for details.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.check_application_suspension() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER check_application_suspension BEFORE INSERT ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.check_application_suspension();

-- Leave the original offer lock and eligibility checks intact. Ignore expired
-- holds in read-only reports, and reconcile the flag under the offer row lock.
CREATE FUNCTION recruvia_private.suspension_due(p_student_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT EXISTS (SELECT FROM recruvia_private.placement_suspensions WHERE student_id=p_student_id
    AND ended_at IS NULL AND expires_at<=statement_timestamp()); $$;
REVOKE ALL ON FUNCTION recruvia_private.suspension_due(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION recruvia_private.issue_placement_offer(p_application_id uuid, p_ctc numeric, p_pdf text, p_expires_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    applicant uuid;
    drive uuid;
    drive_tier public.job_tier;
    offer_id uuid;
    student public.students%ROWTYPE;
    letter bytea;
BEGIN
    SELECT a.student_id, a.job_id, j.tier INTO applicant, drive, drive_tier
    FROM public.applications a JOIN public.jobs j ON j.id = a.job_id
    JOIN public.recruiters r ON r.id = j.recruiter_id JOIN public.users u ON u.id = r.id
    WHERE a.id = p_application_id AND r.id = auth.uid() AND u.role = 'hr' AND u.is_active
      AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    FOR SHARE OF r, u, j;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only approved HR can issue offers for their own applicants.';
    END IF;
    SELECT s.* INTO student FROM public.students s JOIN public.users u ON u.id = s.id
    WHERE s.id = applicant AND u.role = 'student' AND u.is_active FOR UPDATE OF s;
    IF FOUND AND student.is_blacklisted AND recruvia_private.expire_suspensions(applicant)>0 THEN
        student.is_blacklisted := false;
    END IF;
    IF student.id IS NULL OR student.is_blacklisted OR student.academic_verified_at IS NULL THEN
        RAISE EXCEPTION 'An active, unrestricted student with verified academics is required.';
    END IF;
    IF p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at<=clock_timestamp() THEN
        RAISE EXCEPTION USING ERRCODE='PLO03',MESSAGE='Choose a future offer deadline.';
    END IF;
    IF student.has_pending_offer AND recruvia_private.expire_due_offers(applicant)>0 THEN
        student.has_pending_offer := false;
    END IF;
    IF student.has_pending_offer OR student.is_placed THEN
        RAISE EXCEPTION USING ERRCODE = 'PLO01', MESSAGE = 'This student already has a pending offer or placement.';
    END IF;
    IF p_ctc IS NULL OR p_ctc NOT BETWEEN 0.01 AND 999.99 OR round(p_ctc, 2) <> p_ctc THEN
        RAISE EXCEPTION 'Enter a valid positive CTC with at most two decimal places.';
    END IF;
    IF p_pdf IS NULL OR length(p_pdf) > 6990508 THEN RAISE EXCEPTION 'A PDF of up to 5 MB is required.'; END IF;
    letter := decode(p_pdf, 'base64');
    IF octet_length(letter) > 5242880 OR substring(letter FROM 1 FOR 5) <> '%PDF-'::bytea THEN
        RAISE EXCEPTION 'A PDF of up to 5 MB is required.';
    END IF;
    UPDATE public.applications SET status = 'offered', updated_at = now()
    WHERE id = p_application_id AND student_id = applicant AND job_id = drive
      AND status::text NOT IN ('absent', 'rejected', 'offered', 'accepted', 'declined', 'offer_expired');
    IF NOT FOUND THEN RAISE EXCEPTION 'This application is no longer eligible for an offer.'; END IF;
    INSERT INTO public.placement_offers(student_id, job_id, tier, offered_ctc, accepted_by_student,
        issued_at,expires_at,issued_by,company_at_issue)
    VALUES (applicant, drive, drive_tier, p_ctc, NULL, clock_timestamp(), p_expires_at, auth.uid(),
        (SELECT company_name FROM public.recruiters WHERE id=auth.uid())) RETURNING id INTO offer_id;
    INSERT INTO recruvia_private.offer_letters(offer_id, pdf) VALUES (offer_id, letter);
    UPDATE public.students SET has_pending_offer = true WHERE id = applicant;
    RETURN offer_id;
END;
$$;

CREATE OR REPLACE FUNCTION recruvia_private.preview_final_selection(p_job_id uuid, p_revision integer, p_usns text[])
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
                WHEN u.role<>'student' OR NOT u.is_active OR (s.is_blacklisted AND NOT recruvia_private.suspension_due(s.id)) OR s.academic_verified_at IS NULL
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
            array_remove(ARRAY[
                CASE WHEN u.is_active IS NOT TRUE THEN 'Inactive student account' END,
                CASE WHEN s.is_blacklisted IS NOT FALSE AND NOT recruvia_private.suspension_due(s.id) THEN 'Placement restriction' END,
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

NOTIFY pgrst, 'reload schema';
