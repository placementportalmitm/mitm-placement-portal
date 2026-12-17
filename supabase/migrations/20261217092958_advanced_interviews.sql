-- Live links are kept on applications only. The student's private history
-- records interviewer changes without preserving obsolete meeting links.
ALTER TABLE public.applications
    ADD COLUMN interviewer_name text,
    ADD COLUMN interview_url text,
    ADD COLUMN interview_owner uuid,
    ADD CONSTRAINT interview_panel_name CHECK (interviewer_name IS NULL OR
        (interview_at IS NOT NULL AND interview_owner IS NOT NULL AND length(interviewer_name) BETWEEN 1 AND 100)),
    ADD CONSTRAINT valid_meeting_link CHECK (interview_url IS NULL OR
        (interview_at IS NOT NULL AND length(interview_url)<=500 AND
         interview_url ~* '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]\\]*)?$')),
    ADD CONSTRAINT panel_no_overlap EXCLUDE USING gist (
        interview_owner WITH =, lower(interviewer_name) WITH =,
        tstzrange(interview_at,interview_end_at,'[)') WITH &&
    ) WHERE (interviewer_name IS NOT NULL);
ALTER TABLE public.application_events ADD COLUMN interviewer_name text;
GRANT UPDATE (interviewer_name,interview_url) ON public.applications TO authenticated;
CREATE INDEX upcoming_interviews ON public.applications(interview_at,id) WHERE interview_at IS NOT NULL;

CREATE OR REPLACE FUNCTION recruvia_private.prepare_interview_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    -- Finishing a round clears its live appointment. The schedule stays in the timeline.
    IF NEW.status <> 'interviewing' AND OLD.status = 'interviewing' THEN
        NEW.interview_at := NULL;
        NEW.interview_end_at := NULL;
        NEW.interview_round := NULL;
        NEW.interview_location := NULL;
        NEW.interview_note := NULL;
    END IF;
    IF NEW.interview_at IS NULL THEN
        NEW.interviewer_name := NULL;
        NEW.interview_url := NULL;
        NEW.interview_owner := NULL;
    ELSE
        NEW.interviewer_name := nullif(btrim(NEW.interviewer_name),'');
        NEW.interview_url := nullif(btrim(NEW.interview_url),'');
        SELECT recruiter_id INTO STRICT NEW.interview_owner FROM public.jobs WHERE id=NEW.job_id;
    END IF;
    IF (NEW.interview_at,NEW.interview_end_at) IS DISTINCT FROM (OLD.interview_at,OLD.interview_end_at)
       AND NEW.interview_at <= clock_timestamp() THEN
        RAISE EXCEPTION USING ERRCODE='PIT01', MESSAGE='Choose a future interview time.';
    END IF;
    IF (NEW.interview_at IS NULL) <> (NEW.interview_end_at IS NULL)
       OR NEW.interview_end_at <= NEW.interview_at OR NOT isfinite(NEW.interview_end_at) THEN
        RAISE EXCEPTION USING ERRCODE='PIT02', MESSAGE='Enter both times with the end after the start.';
    END IF;
    IF (NEW.status, NEW.interview_at, NEW.interview_end_at, NEW.interview_round, NEW.interview_location, NEW.interview_note, NEW.interviewer_name, NEW.interview_url)
       IS DISTINCT FROM (OLD.status, OLD.interview_at, OLD.interview_end_at, OLD.interview_round, OLD.interview_location, OLD.interview_note, OLD.interviewer_name, OLD.interview_url) THEN
        NEW.updated_at := clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION recruvia_private.record_application_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    action text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        action := 'submitted';
    ELSIF (NEW.status, NEW.interview_at, NEW.interview_end_at, NEW.interview_round, NEW.interview_location, NEW.interview_note, NEW.interviewer_name, NEW.interview_url)
       IS NOT DISTINCT FROM (OLD.status, OLD.interview_at, OLD.interview_end_at, OLD.interview_round, OLD.interview_location, OLD.interview_note, OLD.interviewer_name, OLD.interview_url) THEN
        RETURN NULL;
    ELSIF NEW.interview_at IS NOT NULL THEN
        action := CASE WHEN OLD.interview_at IS NULL THEN 'scheduled'
                       WHEN (NEW.interview_at,NEW.interview_end_at) IS DISTINCT FROM
                            (OLD.interview_at,OLD.interview_end_at) THEN 'rescheduled'
                       ELSE 'updated' END;
    ELSIF OLD.interview_at IS NOT NULL AND NEW.status = 'interviewing' THEN
        action := 'cancelled';
    ELSE
        action := 'stage';
    END IF;
    -- A reminder refers to a particular appointment, not the entire application.
    IF TG_OP='UPDATE' AND OLD.interview_at IS NOT NULL AND OLD.interview_at IS DISTINCT FROM NEW.interview_at THEN
        UPDATE public.student_notifications SET is_read=true, event_kind='reminder_retired'
        WHERE student_id=OLD.student_id AND job_id=OLD.job_id AND interview_at=OLD.interview_at
            AND event_kind IN ('reminder_day','reminder_hour');
    END IF;
    INSERT INTO public.application_events(application_id,student_id,status,kind,recorded_at,
        interview_at,interview_end_at,interview_round,interview_location,interview_note,interviewer_name)
    VALUES (NEW.id,NEW.student_id,NEW.status,action,
        CASE WHEN TG_OP='INSERT' THEN NEW.applied_at ELSE NEW.updated_at END,
        NEW.interview_at,NEW.interview_end_at,NEW.interview_round,NEW.interview_location,NEW.interview_note,NEW.interviewer_name);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.prepare_interview_update(), recruvia_private.record_application_event()
    FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER prepare_interview_update ON public.applications;
DROP TRIGGER record_application_event ON public.applications;
CREATE TRIGGER prepare_interview_update
BEFORE UPDATE OF status, interview_at, interview_end_at, interview_round, interview_location, interview_note, interviewer_name, interview_url ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.prepare_interview_update();
CREATE TRIGGER record_application_event
AFTER INSERT OR UPDATE OF status, interview_at, interview_end_at, interview_round, interview_location, interview_note, interviewer_name, interview_url ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.record_application_event();

-- Retain the three-argument API for existing clients.
CREATE FUNCTION recruvia_private.interview_alternatives(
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
      AND a.status NOT IN ('rejected','absent','offered','accepted','declined');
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
CREATE FUNCTION public.interview_alternatives(
    p_application_id uuid, p_start timestamptz, p_end timestamptz, p_interviewer text
) RETURNS TABLE (slot_start timestamptz,slot_end timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM recruvia_private.interview_alternatives(p_application_id,p_start,p_end,p_interviewer); $$;
REVOKE ALL ON FUNCTION public.interview_alternatives(uuid,timestamptz,timestamptz,text),
    recruvia_private.interview_alternatives(uuid,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interview_alternatives(uuid,timestamptz,timestamptz,text),
    recruvia_private.interview_alternatives(uuid,timestamptz,timestamptz,text) TO authenticated;

-- The ordered selection is the preview order. Lock rows consistently and
-- roll back all times, history and notifications if any applicant is stale.
CREATE FUNCTION public.schedule_drive_interviews(
    p_job_id uuid, p_applications jsonb, p_start timestamptz, p_minutes int, p_gap int,
    p_round text, p_interviewer text, p_location text, p_url text, p_note text
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    scheduled integer;
BEGIN
    IF NOT recruvia_private.approved_drive_owner(p_job_id) THEN RAISE insufficient_privilege; END IF;
    IF jsonb_typeof(p_applications) IS DISTINCT FROM 'array' OR p_applications='[]'::jsonb
        OR p_start IS NULL OR NOT isfinite(p_start) OR p_start <= clock_timestamp()
        OR p_minutes IS NULL OR p_minutes<=0 OR p_gap IS NULL OR p_gap<0
        OR nullif(btrim(p_interviewer),'') IS NULL OR nullif(btrim(p_round),'') IS NULL
        OR (nullif(btrim(p_location),'') IS NULL AND nullif(btrim(p_url),'') IS NULL) THEN
        RAISE invalid_parameter_value USING MESSAGE='Check the students, panel, venue and interview times.';
    END IF;
    WITH chosen AS (
        SELECT a.id,p_start + (pick.ord-1)*(p_minutes+p_gap)*interval '1 minute' AS begins
        FROM jsonb_array_elements(p_applications) WITH ORDINALITY AS pick(item,ord)
        JOIN public.applications a ON a.id=(pick.item->>'id')::uuid
            AND a.updated_at=(pick.item->>'updated_at')::timestamptz
        WHERE a.job_id=p_job_id AND a.interview_at IS NULL
            AND a.status IN ('applied','shortlisted','aptitude_cleared','interviewing','technical_cleared','hr_cleared')
        ORDER BY a.id FOR UPDATE OF a
    )
    UPDATE public.applications a SET status='interviewing', interview_at=c.begins,
        interview_end_at=c.begins+p_minutes*interval '1 minute',interview_round=btrim(p_round),
        interviewer_name=btrim(p_interviewer),interview_url=nullif(btrim(p_url),''),
        interview_location=coalesce(nullif(btrim(p_location),''),'Online'),interview_note=nullif(btrim(p_note),'')
    FROM chosen c WHERE a.id=c.id AND a.job_id=p_job_id;
    GET DIAGNOSTICS scheduled = ROW_COUNT;
    IF scheduled<>jsonb_array_length(p_applications) THEN
        RAISE EXCEPTION USING ERRCODE='PBK01', MESSAGE='Selection changed. Refresh applicants and try again.';
    END IF;
    RETURN scheduled;
END;
$$;
REVOKE ALL ON FUNCTION public.schedule_drive_interviews(uuid,jsonb,timestamptz,int,int,text,text,text,text,text)
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.schedule_drive_interviews(uuid,jsonb,timestamptz,int,int,text,text,text,text,text)
    TO authenticated;

-- Reuse the durable inbox and opt-in push queue. A late booking gets only
-- the nearest reminder. Changes to instructions never duplicate reminders.
CREATE UNIQUE INDEX interview_reminder_once ON public.student_notifications(student_id,job_id,interview_at,event_kind)
    WHERE event_kind IN ('reminder_day','reminder_hour');

CREATE FUNCTION recruvia_private.send_interview_reminders()
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
    WITH due AS (
        SELECT a.student_id,a.job_id,a.interview_at,a.interview_end_at,
            CASE WHEN a.interview_at<=now()+interval '1 hour' THEN 'reminder_hour' ELSE 'reminder_day' END AS reminder
        FROM public.applications a
        JOIN public.users s ON s.id=a.student_id AND s.role='student' AND s.is_active
        JOIN public.jobs j ON j.id=a.job_id
        JOIN public.users hr ON hr.id=j.recruiter_id AND hr.role='hr' AND hr.is_active
        JOIN public.recruiters r ON r.id=hr.id AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
        WHERE a.status='interviewing' AND a.interview_at>now() AND a.interview_at<=now()+interval '24 hours'
        FOR UPDATE OF a SKIP LOCKED
    )
    INSERT INTO public.student_notifications(student_id,job_id,kind,event_kind,stage,interview_at,interview_end_at)
    SELECT d.student_id,d.job_id,'interview',d.reminder,'interviewing',d.interview_at,d.interview_end_at
    FROM due d WHERE NOT EXISTS (
        SELECT FROM public.student_notifications n WHERE n.student_id=d.student_id AND n.job_id=d.job_id
            AND n.interview_at=d.interview_at AND n.event_kind=d.reminder
    ) ON CONFLICT DO NOTHING;
$$;
REVOKE ALL ON FUNCTION recruvia_private.send_interview_reminders() FROM PUBLIC,anon,authenticated,service_role;
SELECT cron.schedule('recruvia-interview-reminders','*/5 * * * *','SELECT recruvia_private.send_interview_reminders()');
NOTIFY pgrst, 'reload schema';
