-- Only live appointments occupy time. Completed rounds retain their original times in history.
-- Both environments had zero scheduled interviews when checked. Do not invent end times
-- if someone scheduled a new interview between that check and this migration.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

ALTER TABLE public.applications ADD COLUMN interview_end_at timestamptz;
ALTER TABLE public.application_events ADD COLUMN interview_end_at timestamptz;
ALTER TABLE public.student_notifications ADD COLUMN interview_end_at timestamptz;

-- Half-open intervals allow one interview to begin exactly when another ends.
-- Postgres also checks conflicting uncommitted writes from concurrent HR sessions.
ALTER TABLE public.applications
    ADD CONSTRAINT interview_time_pair CHECK (
        (interview_at IS NULL AND interview_end_at IS NULL) OR
        (interview_at IS NOT NULL AND interview_end_at IS NOT NULL AND
         isfinite(interview_end_at) AND interview_end_at > interview_at)
    ),
    ADD CONSTRAINT student_interview_no_overlap EXCLUDE USING gist
        (student_id WITH =, tstzrange(interview_at, interview_end_at, '[)') WITH &&)
        WHERE (interview_at IS NOT NULL);
GRANT UPDATE (interview_end_at) ON public.applications TO authenticated;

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
    IF (NEW.interview_at,NEW.interview_end_at) IS DISTINCT FROM (OLD.interview_at,OLD.interview_end_at)
       AND NEW.interview_at <= clock_timestamp() THEN
        RAISE EXCEPTION USING ERRCODE='PIT01', MESSAGE='Choose a future interview time.';
    END IF;
    IF (NEW.interview_at IS NULL) <> (NEW.interview_end_at IS NULL)
       OR NEW.interview_end_at <= NEW.interview_at OR NOT isfinite(NEW.interview_end_at) THEN
        RAISE EXCEPTION USING ERRCODE='PIT02', MESSAGE='Enter both times with the end after the start.';
    END IF;
    IF (NEW.status, NEW.interview_at, NEW.interview_end_at, NEW.interview_round, NEW.interview_location, NEW.interview_note)
       IS DISTINCT FROM (OLD.status, OLD.interview_at, OLD.interview_end_at, OLD.interview_round, OLD.interview_location, OLD.interview_note) THEN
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
    ELSIF (NEW.status, NEW.interview_at, NEW.interview_end_at, NEW.interview_round, NEW.interview_location, NEW.interview_note)
       IS NOT DISTINCT FROM (OLD.status, OLD.interview_at, OLD.interview_end_at, OLD.interview_round, OLD.interview_location, OLD.interview_note) THEN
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
    INSERT INTO public.application_events(application_id,student_id,status,kind,recorded_at,
        interview_at,interview_end_at,interview_round,interview_location,interview_note)
    VALUES (NEW.id,NEW.student_id,NEW.status,action,
        CASE WHEN TG_OP='INSERT' THEN NEW.applied_at ELSE NEW.updated_at END,
        NEW.interview_at,NEW.interview_end_at,NEW.interview_round,NEW.interview_location,NEW.interview_note);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.prepare_interview_update(), recruvia_private.record_application_event()
    FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER prepare_interview_update ON public.applications;
DROP TRIGGER record_application_event ON public.applications;
CREATE TRIGGER prepare_interview_update
BEFORE UPDATE OF status, interview_at, interview_end_at, interview_round, interview_location, interview_note ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.prepare_interview_update();
CREATE TRIGGER record_application_event
AFTER INSERT OR UPDATE OF status, interview_at, interview_end_at, interview_round, interview_location, interview_note ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.record_application_event();

CREATE OR REPLACE FUNCTION recruvia_private.notify_application_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF NEW.kind='submitted' THEN
        UPDATE public.student_notifications SET is_read=true
        WHERE student_id=NEW.student_id AND job_id=(SELECT job_id FROM public.applications WHERE id=NEW.application_id)
            AND deadline IS NOT NULL AND NOT is_read;
    ELSIF NEW.kind <> 'snapshot' AND NEW.status NOT IN ('accepted','declined') THEN
        INSERT INTO public.student_notifications(student_id,job_id,kind,event_id,event_kind,stage,interview_at,interview_end_at)
        SELECT NEW.student_id,a.job_id,CASE NEW.status
            WHEN 'shortlisted' THEN 'shortlist' WHEN 'interviewing' THEN 'interview'
            WHEN 'offered' THEN 'offer' ELSE 'stage' END, NEW.id,NEW.kind,NEW.status,NEW.interview_at,NEW.interview_end_at
        FROM public.applications a JOIN public.users u ON u.id=a.student_id
        WHERE a.id=NEW.application_id AND u.role='student' AND u.is_active
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
END;
$$;

-- Return only free times for the requesting recruiter's own applicant. Never return
-- the other drive's name, interviewer, meeting location or list of reservations.
CREATE FUNCTION recruvia_private.interview_alternatives(
    p_application_id uuid, p_start timestamptz, p_end timestamptz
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
        WHERE a.student_id=applicant AND a.id<>p_application_id AND a.interview_at IS NOT NULL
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
    p_application_id uuid, p_start timestamptz, p_end timestamptz
) RETURNS TABLE (slot_start timestamptz,slot_end timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM recruvia_private.interview_alternatives(p_application_id,p_start,p_end); $$;
REVOKE ALL ON FUNCTION public.interview_alternatives(uuid,timestamptz,timestamptz),
    recruvia_private.interview_alternatives(uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interview_alternatives(uuid,timestamptz,timestamptz),
    recruvia_private.interview_alternatives(uuid,timestamptz,timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
