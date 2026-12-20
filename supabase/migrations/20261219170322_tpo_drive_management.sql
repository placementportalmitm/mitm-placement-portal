-- A TPO acts as themselves. The selected recruiter remains the drive owner.
-- No additional table write grants or impersonation of the recruiter.
CREATE FUNCTION recruvia_private.drive_company_key(company text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT nullif(lower(btrim(regexp_replace(company,'[[:space:]]+',' ','g'))),''); $$;
REVOKE ALL ON FUNCTION recruvia_private.drive_company_key(text) FROM PUBLIC,anon,authenticated,service_role;

-- Recruiters previously could relabel an approved account (and all its drives)
-- through a profile update. Such a change must not establish a company match.
CREATE FUNCTION recruvia_private.guard_drive_company()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND recruvia_private.drive_company_key(NEW.company_name)
        IS DISTINCT FROM recruvia_private.drive_company_key(OLD.company_name)
        AND (OLD.is_verified_by_tpo OR EXISTS (SELECT FROM public.jobs WHERE recruiter_id=OLD.id)) THEN
        RAISE insufficient_privilege USING MESSAGE='An approved recruiter or drive owner cannot switch companies through a profile edit.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.guard_drive_company() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_drive_company BEFORE UPDATE OF company_name ON public.recruiters
FOR EACH ROW EXECUTE FUNCTION recruvia_private.guard_drive_company();

CREATE OR REPLACE FUNCTION public.guard_drive_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    reassigned boolean := false;
BEGIN
    IF TG_OP='UPDATE' THEN
        reassigned := NEW.recruiter_id IS DISTINCT FROM OLD.recruiter_id;
        IF reassigned AND NOT public.is_approved_tpo() THEN
            RAISE insufficient_privilege USING MESSAGE='Only an approved TPO can reassign a drive.';
        END IF;
        IF NOT reassigned AND (NOT NEW.is_active OR (OLD.is_active AND NEW.deadline<=OLD.deadline)) THEN
            RETURN NEW;
        END IF;
    END IF;
    PERFORM 1 FROM public.recruiters r JOIN public.users u ON u.id=r.id
    WHERE r.id=NEW.recruiter_id AND (r.id=auth.uid() OR public.is_approved_tpo())
      AND u.role='hr' AND u.is_active AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    FOR SHARE OF r;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='PHR01',MESSAGE='Current TPO approval is required to publish, reassign or reopen a campus drive.';
    END IF;
    RETURN NEW;
END;
$$;

-- Keep an append-only record of actual writes by HR and TPO, including HR's
-- existing direct publication path. Store only the changed business fields.
CREATE TABLE recruvia_private.drive_changes (
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    revision integer NOT NULL,
    action text NOT NULL,
    actor_id uuid,
    actor_name text NOT NULL,
    actor_role text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    changes jsonb NOT NULL,
    PRIMARY KEY(job_id,revision)
);
ALTER TABLE recruvia_private.drive_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.drive_changes FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.drive_snapshot(j public.jobs)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
    SELECT jsonb_build_object(
        'recruiter', (SELECT jsonb_build_object('id',r.id,'name',r.full_name,'company',r.company_name)
                      FROM public.recruiters r WHERE r.id=j.recruiter_id),
        'title',j.title,'description',j.description,'location',j.location,'required_skills',j.required_skills,
        'ctc_lpa',j.ctc_lpa,'tier',j.tier,'min_cgpa',j.min_cgpa,'max_backlogs_allowed',j.max_backlogs_allowed,
        'allowed_departments',j.allowed_departments,'deadline',j.deadline,'is_active',j.is_active,
        'cancellation_reason',j.cancellation_reason
    );
$$;
REVOKE ALL ON FUNCTION recruvia_private.drive_snapshot(public.jobs) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.record_drive_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    previous jsonb := '{}'::jsonb;
    details jsonb;
    operation text := 'create';
    actor text;
    kind text;
BEGIN
    IF TG_OP='UPDATE' THEN
        previous := recruvia_private.drive_snapshot(OLD);
        operation := CASE WHEN NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at THEN 'cancel'
            WHEN NEW.recruiter_id IS DISTINCT FROM OLD.recruiter_id THEN 'assign'
            WHEN NEW.is_active IS FALSE AND OLD.is_active THEN 'close'
            WHEN NEW.deadline IS DISTINCT FROM OLD.deadline THEN
                CASE WHEN OLD.is_active AND OLD.deadline>statement_timestamp() THEN 'extend' ELSE 'reopen' END
            ELSE 'edit' END;
    END IF;
    SELECT jsonb_object_agg(k,jsonb_build_object('before',previous->k,'after',v)) INTO details
    FROM jsonb_each(recruvia_private.drive_snapshot(NEW)) fields(k,v)
    WHERE coalesce(previous->k,'null'::jsonb) IS DISTINCT FROM v;
    IF details IS NULL THEN RETURN NULL; END IF;
    SELECT coalesce(r.full_name,u.email),u.role::text INTO actor,kind
    FROM public.users u LEFT JOIN public.recruiters r ON r.id=u.id AND u.role='hr' WHERE u.id=auth.uid();
    INSERT INTO recruvia_private.drive_changes(job_id,revision,action,actor_id,actor_name,actor_role,changes)
    VALUES(NEW.id,NEW.revision,operation,auth.uid(),coalesce(actor,'System'),coalesce(kind,'system'),details);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.record_drive_change() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER record_drive_change AFTER INSERT OR UPDATE OF revision ON public.jobs
FOR EACH ROW EXECUTE FUNCTION recruvia_private.record_drive_change();

CREATE FUNCTION recruvia_private.tpo_drive_history(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(c)-ARRAY['job_id','actor_id'] ORDER BY revision DESC),'[]'::jsonb)
            FROM recruvia_private.drive_changes c WHERE c.job_id=p_job_id);
END;
$$;
CREATE FUNCTION public.tpo_drive_history(p_job_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.tpo_drive_history(p_job_id); $$;

CREATE FUNCTION recruvia_private.tpo_drive_recruiters()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'full_name',r.full_name,
                'company_name',r.company_name,'designation',r.designation) ORDER BY r.company_name,r.full_name,r.id),'[]'::jsonb)
            FROM public.recruiters r JOIN public.users u ON u.id=r.id
            WHERE r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND u.role='hr' AND u.is_active
                AND recruvia_private.drive_company_key(r.company_name) IS NOT NULL);
END;
$$;
CREATE FUNCTION public.tpo_drive_recruiters()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.tpo_drive_recruiters(); $$;

-- One implementation for both actor-specific endpoints. Only the private
-- wrappers can call this internal routine, and they supply the actor mode.
CREATE FUNCTION recruvia_private.apply_drive_change(
    p_job_id uuid, p_revision integer, p_action text, p_changes jsonb, p_tpo boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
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
    next_owner uuid;
    next_company text;
    actor text := CASE WHEN p_tpo THEN 'The placement office' ELSE 'HR' END;
BEGIN
    IF p_tpo THEN
        PERFORM FROM public.users WHERE id=auth.uid() AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL FOR SHARE;
        IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Only active, approved TPOs can manage company drives.'; END IF;
    ELSIF p_action IN ('create','assign') THEN
        RAISE insufficient_privilege USING MESSAGE='Only an approved TPO may assign a recruiter.';
    END IF;
    IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;

    IF p_action='create' THEN
        IF p_revision IS DISTINCT FROM 0 THEN RAISE invalid_parameter_value; END IF;
        previous.recruiter_id := (p_changes->>'recruiter_id')::uuid;
        previous.deadline := (p_changes->>'deadline')::timestamptz;
        IF previous.deadline IS NULL OR NOT isfinite(previous.deadline) OR previous.deadline<=clock_timestamp() THEN
            RAISE invalid_parameter_value USING MESSAGE='Select a future application deadline.';
        END IF;
        p_changes := p_changes - ARRAY['recruiter_id','deadline'];
    ELSE
        SELECT * INTO previous FROM public.jobs WHERE id=p_job_id AND (p_tpo OR recruiter_id=auth.uid()) FOR UPDATE;
        IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Drive unavailable.'; END IF;
        IF previous.revision IS DISTINCT FROM p_revision THEN
            RAISE EXCEPTION USING ERRCODE='PDC02',MESSAGE='Another session changed this drive. Refresh and review its latest details.';
        END IF;
        IF previous.cancelled_at IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE='PDC01',MESSAGE='A cancelled drive cannot be changed or reopened.';
        END IF;
    END IF;
    -- Revoked recruiters cannot publish or manage. TPOs can still stop a drive
    -- or hand it to a currently approved colleague at the same company.
    SELECT r.company_name INTO employer FROM public.recruiters r JOIN public.users u ON u.id=r.id
    WHERE r.id=previous.recruiter_id AND (
        (p_tpo AND p_action IN ('close','cancel','assign')) OR
        (u.role='hr' AND u.is_active AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL)
    ) FOR SHARE OF r,u;
    IF NOT FOUND OR (p_tpo AND recruvia_private.drive_company_key(employer) IS NULL) THEN
        RAISE insufficient_privilege USING MESSAGE='Select an active, approved recruiter with a company.';
    END IF;
    was_open := previous.is_active AND previous.deadline>clock_timestamp();
    edited := previous;
    IF p_action IN ('create','edit') THEN
        IF EXISTS (SELECT FROM jsonb_each(p_changes) e(k,v)
            WHERE (k IN ('required_skills','allowed_departments') AND jsonb_typeof(v)<>'array')
                OR (k IN ('title','description','location') AND (jsonb_typeof(v)<>'string' OR v#>>'{}' !~ '[^[:space:]]'))) THEN
            RAISE invalid_parameter_value USING MESSAGE='Check the title, job description, location, skills and branches.';
        END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements(coalesce(p_changes->'allowed_departments','[]') ||
                    coalesce(p_changes->'required_skills','[]')) v
                   WHERE jsonb_typeof(v)<>'string' OR v#>>'{}' !~ '[^[:space:]]') THEN
            RAISE invalid_parameter_value USING MESSAGE='Enter a name for each skill and branch.';
        END IF;
        IF (p_action='create' OR p_changes ? 'tier') AND
            (p_changes->>'tier' IS NULL OR (p_changes->>'tier' NOT IN ('Mass','Core','Dream','Super Dream')
            AND p_changes->>'tier' IS DISTINCT FROM previous.tier::text)) THEN
            RAISE invalid_parameter_value USING MESSAGE='Choose a valid drive tier.';
        END IF;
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
        IF p_action='create' THEN
            INSERT INTO public.jobs(id,recruiter_id,title,description,location,ctc_lpa,tier,min_cgpa,max_backlogs_allowed,
                    required_skills,allowed_departments,requirement_embedding,deadline,is_active)
            VALUES(coalesce(p_job_id,gen_random_uuid()),previous.recruiter_id,edited.title,edited.description,edited.location,
                edited.ctc_lpa,edited.tier,edited.min_cgpa,edited.max_backlogs_allowed,edited.required_skills,
                edited.allowed_departments,(p_changes->>'requirement_embedding')::extensions.vector(3072),previous.deadline,true)
            RETURNING * INTO edited;
            -- The existing insert trigger sends the eligible drive announcement once.
            SELECT count(*) INTO delivered FROM public.student_notifications
                WHERE job_id=edited.id AND kind IN ('drive','deadline');
            RETURN jsonb_build_object('id',edited.id,'revision',edited.revision,'notified',delivered);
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
        summary := actor||' updated the '||array_to_string(changes,', ')||'. Existing applications remain on file.';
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
        summary:=CASE WHEN p_action='extend' THEN actor||' extended the application deadline.' ELSE actor||' reopened applications.' END;
    ELSIF p_action='close' THEN
        IF NOT was_open OR p_changes<>'{}'::jsonb THEN RAISE invalid_parameter_value USING MESSAGE='Applications are already closed.'; END IF;
        edited.is_active:=false;
        summary:=actor||' closed applications early. Existing applications and interviews will continue.';
    ELSIF p_action='assign' THEN
        IF p_changes - 'recruiter_id' <> '{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
        next_owner := (p_changes->>'recruiter_id')::uuid;
        SELECT r.company_name INTO next_company FROM public.recruiters r JOIN public.users u ON u.id=r.id
        WHERE r.id=next_owner AND u.role='hr' AND u.is_active AND r.is_verified_by_tpo
            AND r.approval_reviewed_at IS NOT NULL FOR SHARE OF r,u;
        IF NOT FOUND OR next_owner=previous.recruiter_id OR
            recruvia_private.drive_company_key(next_company) IS DISTINCT FROM recruvia_private.drive_company_key(employer) THEN
            RAISE invalid_parameter_value USING MESSAGE='Select another approved recruiter from this company.';
        END IF;
        edited.recruiter_id:=next_owner;
        summary:='The placement office assigned a new recruiter from the same company. Applications and interview times are unchanged.';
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

    UPDATE public.jobs SET recruiter_id=edited.recruiter_id,title=edited.title,description=edited.description,location=edited.location,
        ctc_lpa=edited.ctc_lpa,tier=edited.tier,min_cgpa=edited.min_cgpa,max_backlogs_allowed=edited.max_backlogs_allowed,
        required_skills=edited.required_skills,allowed_departments=edited.allowed_departments,
        requirement_embedding=edited.requirement_embedding,deadline=edited.deadline,is_active=edited.is_active,
        cancelled_at=edited.cancelled_at,cancellation_reason=edited.cancellation_reason,revision=previous.revision+1
    WHERE id=p_job_id RETURNING * INTO edited;

    IF p_action='assign' THEN
        -- Move panel reservations atomically. The same exclusion constraint
        -- used by interview scheduling rejects a conflict on the new calendar.
        BEGIN
            UPDATE public.applications SET interview_owner=next_owner
            WHERE job_id=p_job_id AND interview_at IS NOT NULL;
        EXCEPTION WHEN exclusion_violation THEN
            RAISE invalid_parameter_value USING MESSAGE='The new recruiter has an overlapping panel. Resolve the interview clash before reassigning.';
        END;
    ELSIF p_action='cancel' THEN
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
    RETURN jsonb_build_object('id',edited.id,'revision',edited.revision,'notified',delivered);
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.apply_drive_change(uuid,integer,text,jsonb,boolean)
    FROM PUBLIC,anon,authenticated,service_role;

-- Keep the HR endpoint and its integer receipt compatible with existing clients.
CREATE OR REPLACE FUNCTION recruvia_private.manage_campus_drive(
    p_job_id uuid, p_revision integer, p_action text, p_changes jsonb
) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$ SELECT (recruvia_private.apply_drive_change(p_job_id,p_revision,p_action,p_changes,false)->>'notified')::integer; $$;

CREATE FUNCTION recruvia_private.tpo_manage_drive(
    p_job_id uuid, p_revision integer, p_action text, p_changes jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$ SELECT recruvia_private.apply_drive_change(p_job_id,p_revision,p_action,p_changes,true); $$;

CREATE FUNCTION public.tpo_manage_drive(
    p_job_id uuid, p_revision integer, p_action text, p_changes jsonb
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.tpo_manage_drive(p_job_id,p_revision,p_action,p_changes); $$;

REVOKE ALL ON FUNCTION public.tpo_manage_drive(uuid,integer,text,jsonb),
    recruvia_private.tpo_manage_drive(uuid,integer,text,jsonb),
    public.tpo_drive_history(uuid), recruvia_private.tpo_drive_history(uuid),
    public.tpo_drive_recruiters(), recruvia_private.tpo_drive_recruiters() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.tpo_manage_drive(uuid,integer,text,jsonb),
    recruvia_private.tpo_manage_drive(uuid,integer,text,jsonb),
    public.tpo_drive_history(uuid), recruvia_private.tpo_drive_history(uuid),
    public.tpo_drive_recruiters(), recruvia_private.tpo_drive_recruiters() TO authenticated;
NOTIFY pgrst, 'reload schema';
