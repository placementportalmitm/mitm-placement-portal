-- One row per application is a permanent offer receipt. Applications already
-- have an append-only timeline. Do not manufacture past response timestamps.
ALTER TABLE public.placement_offers
    ADD COLUMN expires_at timestamptz,
    ADD COLUMN responded_at timestamptz,
    ADD COLUMN expired_at timestamptz,
    ADD COLUMN issued_by uuid,
    ADD COLUMN company_at_issue text;
-- If an old client issued an offer during rollout, allow a full response window.
UPDATE public.placement_offers SET expires_at=greatest(issued_at,clock_timestamp()) + interval '7 days';
ALTER TABLE public.placement_offers
    ALTER COLUMN expires_at SET NOT NULL,
    ADD CONSTRAINT valid_offer_deadline CHECK (isfinite(expires_at) AND expires_at>issued_at),
    ADD CONSTRAINT valid_offer_expiry CHECK (expired_at IS NULL OR
        (expired_at>=expires_at AND accepted_by_student IS NULL AND responded_at IS NULL)),
    ADD CONSTRAINT valid_offer_response CHECK (responded_at IS NULL OR
        (accepted_by_student IS NOT NULL AND responded_at>=issued_at AND responded_at<expires_at));

DROP INDEX public.one_live_offer_per_student;
CREATE UNIQUE INDEX one_live_offer_per_student ON public.placement_offers(student_id)
    WHERE accepted_by_student IS DISTINCT FROM false AND expired_at IS NULL;
CREATE INDEX pending_offer_deadlines ON public.placement_offers(expires_at,student_id)
    WHERE accepted_by_student IS NULL AND expired_at IS NULL;

ALTER POLICY "HR can update applications" ON public.applications
    USING (recruvia_private.approved_drive_owner(job_id)
        AND status NOT IN ('offered','accepted','declined','offer_expired'))
    WITH CHECK (recruvia_private.approved_drive_owner(job_id)
        AND status NOT IN ('offered','accepted','declined','offer_expired'));

-- Lock students first, as issue, response and placement changes do. The cron
-- worker skips a competing transaction, then retries on the next pass.
CREATE FUNCTION recruvia_private.expire_due_offers(p_student_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    due record;
    changed int := 0;
BEGIN
    FOR due IN
        SELECT o.id,o.student_id,o.job_id FROM public.placement_offers o
        JOIN public.students s ON s.id=o.student_id
        WHERE o.accepted_by_student IS NULL AND o.expired_at IS NULL
          AND o.expires_at<=statement_timestamp() AND (p_student_id IS NULL OR s.id=p_student_id)
        ORDER BY s.id FOR UPDATE OF s SKIP LOCKED
    LOOP
        UPDATE public.placement_offers SET expired_at=clock_timestamp()
        WHERE id=due.id AND accepted_by_student IS NULL AND expired_at IS NULL
            AND expires_at<=clock_timestamp();
        IF NOT FOUND THEN CONTINUE; END IF;
        UPDATE public.students SET has_pending_offer=false WHERE id=due.student_id AND has_pending_offer;
        UPDATE public.applications SET status='offer_expired'
            WHERE job_id=due.job_id AND student_id=due.student_id AND status='offered';
        changed := changed+1;
    END LOOP;
    RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.expire_due_offers(uuid) FROM PUBLIC,anon,authenticated,service_role;
SELECT cron.schedule('recruvia-expire-offers','* * * * *','SELECT recruvia_private.expire_due_offers()');

-- A student can refresh only their own deadline. Also run before the existing
-- placement lock trigger, so a valid application never has to wait for cron.
CREATE FUNCTION recruvia_private.refresh_my_offer_deadline()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    student uuid := auth.uid();
BEGIN
    IF student IS NULL OR NOT EXISTS(SELECT FROM public.users WHERE id=student AND role='student' AND is_active)
        THEN RAISE insufficient_privilege; END IF;
    RETURN recruvia_private.expire_due_offers(student);
END;
$$;
CREATE FUNCTION public.refresh_my_offer_deadline()
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.refresh_my_offer_deadline(); $$;
REVOKE ALL ON FUNCTION public.refresh_my_offer_deadline(),recruvia_private.refresh_my_offer_deadline()
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.refresh_my_offer_deadline(),recruvia_private.refresh_my_offer_deadline() TO authenticated;

CREATE FUNCTION recruvia_private.apply_after_expiry()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    IF auth.uid()=NEW.student_id THEN PERFORM public.refresh_my_offer_deadline(); END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.apply_after_expiry() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER apply_after_expiry BEFORE INSERT ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.apply_after_expiry();

CREATE OR REPLACE FUNCTION recruvia_private.set_student_restriction(p_student_id uuid, p_blacklisted boolean,
    p_placed boolean, p_tier public.job_tier)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only an approved TPO can change placement restrictions.';
    END IF;
    IF p_blacklisted IS NOT NULL AND p_placed IS NULL AND p_tier IS NULL THEN
        UPDATE public.students SET is_blacklisted = p_blacklisted WHERE id = p_student_id;
    ELSIF p_blacklisted IS NULL AND p_placed IS NOT NULL AND p_placed = (p_tier IS NOT NULL) THEN
        PERFORM 1 FROM public.students WHERE id = p_student_id FOR UPDATE;
        IF EXISTS (SELECT 1 FROM public.placement_offers WHERE student_id = p_student_id
                   AND accepted_by_student IS DISTINCT FROM false AND expired_at IS NULL) THEN
            RAISE EXCEPTION 'A pending or accepted offer controls this placement.';
        END IF;
        UPDATE public.students SET is_placed = p_placed, current_offer_tier = p_tier WHERE id = p_student_id;
    ELSE
        RAISE EXCEPTION 'Invalid placement restriction.';
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Student profile unavailable.'; END IF;
END;
$$;

CREATE FUNCTION recruvia_private.issue_placement_offer(p_application_id uuid, p_ctc numeric, p_pdf text, p_expires_at timestamptz)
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
    IF NOT FOUND OR student.is_blacklisted OR student.academic_verified_at IS NULL THEN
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

CREATE FUNCTION public.issue_placement_offer(p_application_id uuid, p_ctc numeric, p_pdf text, p_expires_at timestamptz)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.issue_placement_offer(p_application_id,p_ctc,p_pdf,p_expires_at); $$;
REVOKE ALL ON FUNCTION public.issue_placement_offer(uuid,numeric,text,timestamptz),
    recruvia_private.issue_placement_offer(uuid,numeric,text,timestamptz) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.issue_placement_offer(uuid,numeric,text,timestamptz),
    recruvia_private.issue_placement_offer(uuid,numeric,text,timestamptz) TO authenticated;

-- Existing clients also get a real deadline and use the same guarded path.
CREATE OR REPLACE FUNCTION recruvia_private.issue_placement_offer(p_application_id uuid, p_ctc numeric, p_pdf text)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.issue_placement_offer(p_application_id,p_ctc,p_pdf,clock_timestamp()+interval '7 days'); $$;

CREATE OR REPLACE FUNCTION recruvia_private.respond_to_placement_offer(p_offer_id uuid, p_accept boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    recipient_id uuid := auth.uid();
    decision_time timestamptz;
    offer public.placement_offers%ROWTYPE;
BEGIN
    IF p_accept IS NULL THEN RAISE EXCEPTION 'Choose Accept or Decline.'; END IF;
    PERFORM 1 FROM public.students s JOIN public.users u ON u.id = s.id
    WHERE s.id = recipient_id AND u.role = 'student' AND u.is_active FOR UPDATE OF s;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Active student account required.'; END IF;
    SELECT * INTO offer FROM public.placement_offers
    WHERE id = p_offer_id AND student_id = recipient_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Offer unavailable.'; END IF;
    IF offer.accepted_by_student = p_accept THEN RETURN; END IF;
    IF offer.accepted_by_student IS NOT NULL THEN RAISE EXCEPTION 'This decision is final.'; END IF;
    -- Read the clock after both locks. A late response must never look successful.
    decision_time := clock_timestamp();
    IF offer.expired_at IS NOT NULL OR offer.expires_at<=decision_time THEN
        RAISE EXCEPTION USING ERRCODE='PLO02', MESSAGE='This offer has expired. The deadline has passed.';
    END IF;
    UPDATE public.students SET has_pending_offer = false, is_placed = p_accept,
        current_offer_tier = CASE WHEN p_accept THEN offer.tier END
    WHERE id = recipient_id AND has_pending_offer AND NOT is_placed;
    IF NOT FOUND THEN RAISE EXCEPTION 'This offer requires TPO review.'; END IF;
    UPDATE public.placement_offers SET accepted_by_student = p_accept, responded_at=decision_time WHERE id = p_offer_id;
    UPDATE public.applications SET status = (CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END)::public.application_status,
        updated_at = now()
    WHERE job_id = offer.job_id AND student_id = recipient_id AND status = 'offered';
    IF NOT FOUND THEN RAISE EXCEPTION 'The application requires TPO review.'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION recruvia_private.read_offer_letter(p_offer_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT encode(l.pdf, 'base64') FROM recruvia_private.offer_letters l
    JOIN public.placement_offers o ON o.id = l.offer_id
    JOIN public.users u ON u.id = o.student_id
    WHERE o.id = p_offer_id AND (
        (o.student_id=auth.uid() AND u.is_active AND u.role='student')
        OR (o.issued_by=auth.uid() AND recruvia_private.approved_drive_owner(o.job_id))
    );
$$;

CREATE OR REPLACE FUNCTION recruvia_private.hr_recruitment_funnel(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    recruiter uuid := auth.uid();
BEGIN
    IF NOT EXISTS (
        SELECT FROM public.users u JOIN public.recruiters r ON r.id=u.id
        WHERE u.id=recruiter AND u.role='hr' AND u.is_active
          AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    ) OR (p_job_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.jobs WHERE id=p_job_id AND recruiter_id=recruiter
    )) THEN
        RAISE insufficient_privilege USING MESSAGE='Only approved recruiters can view their own drive analytics.';
    END IF;

    RETURN (
        WITH cohort AS MATERIALIZED (
            SELECT a.id,a.student_id,a.status::text AS stage,
                coalesce(nullif(btrim(s.branch),''),nullif(btrim(s.department),''),'Not recorded') AS branch,
                CASE WHEN a.match_score IS NULL THEN 'unscored'
                     WHEN a.match_score >= 90 THEN 'from90'
                     WHEN a.match_score >= 75 THEN 'from75'
                     WHEN a.match_score >= 60 THEN 'from60'
                     WHEN a.match_score >= 40 THEN 'from40'
                     ELSE 'under40' END AS score_band,
                o.id AS offer_id,o.accepted_by_student AS decision,
                o.expired_at IS NOT NULL OR (o.accepted_by_student IS NULL AND o.expires_at<=statement_timestamp()) AS expired
            FROM public.jobs j JOIN public.applications a ON a.job_id=j.id
            LEFT JOIN public.students s ON s.id=a.student_id
            LEFT JOIN public.placement_offers o ON o.job_id=a.job_id AND o.student_id=a.student_id
            WHERE j.recruiter_id=recruiter AND (p_job_id IS NULL OR j.id=p_job_id)
        ),
        -- An application always reached submission. Do not infer skipped
        -- rounds from later outcomes, including legacy tracking snapshots.
        visits AS (
            SELECT application_id,stage,min(seq) AS first_seen,max(seq) AS last_seen
            FROM (
                SELECT id AS application_id,'applied' AS stage,0::bigint AS seq FROM cohort
                UNION ALL
                SELECT e.application_id,e.status::text,e.id
                FROM public.application_events e JOIN cohort c ON c.id=e.application_id
            ) events
            GROUP BY application_id,stage
        ),
        steps(stage,prior) AS (VALUES
            ('applied',NULL),('shortlisted','applied'),('aptitude_cleared','shortlisted'),
            ('interviewing','aptitude_cleared'),('technical_cleared','interviewing'),
            ('hr_cleared','technical_cleared'),('offered','hr_cleared'),('accepted','offered')
        ),
        progression AS (
            SELECT step.stage,step.prior,count(v.application_id) AS reached,
                   count(prev.application_id) AS converted
            FROM steps step LEFT JOIN visits v ON v.stage=step.stage
            LEFT JOIN visits prev ON prev.application_id=v.application_id
                AND prev.stage=step.prior AND prev.first_seen < v.last_seen
            GROUP BY step.stage,step.prior
        ),
        branches AS (
            SELECT min(branch) AS label,count(*) AS n FROM cohort GROUP BY lower(branch)
        )
        SELECT jsonb_build_object(
            'total',count(*),'students',count(DISTINCT student_id),
            'progression',(SELECT jsonb_object_agg(stage,jsonb_build_object(
                'reached',reached,'converted',converted,'prior',prior)) FROM progression),
            'current',coalesce((SELECT jsonb_object_agg(stage,n) FROM (
                SELECT stage,count(*) AS n FROM cohort GROUP BY stage
            ) x),'{}'::jsonb),
            'branches',coalesce((SELECT jsonb_agg(jsonb_build_object('label',label,'count',n)
                ORDER BY n DESC,label) FROM branches),'[]'::jsonb),
            'scores',coalesce((SELECT jsonb_object_agg(score_band,n) FROM (
                SELECT score_band,count(*) AS n FROM cohort GROUP BY score_band
            ) x),'{}'::jsonb),
            'offers',jsonb_build_object(
                'accepted',count(*) FILTER (WHERE decision IS TRUE),
                'declined',count(*) FILTER (WHERE decision IS FALSE),
                'pending',count(offer_id) FILTER (WHERE decision IS NULL AND NOT expired),
                'expired',count(offer_id) FILTER (WHERE expired)
            )
        ) FROM cohort
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.current_placement_rules()
RETURNS TABLE (version integer, rules text[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT 2, ARRAY[
        'I have reviewed the job description and eligibility requirements for this drive.',
        'I will follow the dress code and other instructions announced for this drive.',
        'I will report on time at the assigned venue or meeting link for each round.',
        'I will attend scheduled rounds and inform the placement office if I cannot attend.',
        'My academic details are accurate. I will provide the documents requested for this drive.',
        'I understand that an offer pauses new applications. Declining it or letting its response deadline pass releases the hold. Accepting it ends all further applications, including higher tiers.'
    ]::text[];
$$;

NOTIFY pgrst, 'reload schema';
