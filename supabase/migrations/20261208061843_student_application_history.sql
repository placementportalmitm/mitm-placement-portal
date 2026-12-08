-- Keep applicant-facing events separate from internal application data and match scores.
ALTER TABLE public.applications
    ADD COLUMN interview_at timestamptz,
    ADD COLUMN interview_round text,
    ADD COLUMN interview_location text,
    ADD COLUMN interview_note text,
    ADD CONSTRAINT valid_interview_details CHECK (
        (interview_at IS NULL AND interview_round IS NULL AND interview_location IS NULL AND interview_note IS NULL)
        OR (status = 'interviewing' AND interview_at IS NOT NULL AND isfinite(interview_at)
            AND interview_round IS NOT NULL AND length(btrim(interview_round)) BETWEEN 1 AND 80
            AND interview_location IS NOT NULL AND length(btrim(interview_location)) BETWEEN 1 AND 500
            AND (interview_note IS NULL OR length(interview_note) <= 1000))
    );
-- Existing UPDATE policies require active, approved HR for this drive and protect offer decisions.
GRANT UPDATE (interview_at, interview_round, interview_location, interview_note)
    ON public.applications TO authenticated;

CREATE TABLE public.application_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
    student_id uuid NOT NULL,
    status public.application_status NOT NULL,
    kind text NOT NULL CHECK (kind IN ('submitted','stage','scheduled','rescheduled','updated','cancelled','snapshot')),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    interview_at timestamptz,
    interview_round text,
    interview_location text,
    interview_note text
);
CREATE INDEX application_events_timeline ON public.application_events (application_id, id DESC);
CREATE INDEX application_events_owner ON public.application_events (student_id, id DESC);
ALTER TABLE public.application_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.application_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.application_events_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.application_events TO authenticated;
CREATE POLICY "Students read their own application events" ON public.application_events
FOR SELECT TO authenticated USING (
    student_id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role='student' AND is_active
    )
);

-- Only submission time and current status are known for pre-migration applications.
INSERT INTO public.application_events(application_id, student_id, status, kind, recorded_at)
SELECT id, student_id, 'applied', 'submitted', applied_at FROM public.applications;
INSERT INTO public.application_events(application_id, student_id, status, kind)
SELECT id, student_id, status, 'snapshot' FROM public.applications WHERE status <> 'applied';

CREATE FUNCTION recruvia_private.prepare_interview_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    -- Finishing a round clears its live appointment. The schedule stays in the timeline.
    IF NEW.status <> 'interviewing' AND OLD.status = 'interviewing' THEN
        NEW.interview_at := NULL;
        NEW.interview_round := NULL;
        NEW.interview_location := NULL;
        NEW.interview_note := NULL;
    END IF;
    IF NEW.interview_at IS DISTINCT FROM OLD.interview_at AND NEW.interview_at <= clock_timestamp() THEN
        RAISE EXCEPTION USING ERRCODE='PIT01', MESSAGE='Choose a future interview time.';
    END IF;
    IF (NEW.status, NEW.interview_at, NEW.interview_round, NEW.interview_location, NEW.interview_note)
       IS DISTINCT FROM (OLD.status, OLD.interview_at, OLD.interview_round, OLD.interview_location, OLD.interview_note) THEN
        NEW.updated_at := clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION recruvia_private.record_application_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    action text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        action := 'submitted';
    ELSIF (NEW.status, NEW.interview_at, NEW.interview_round, NEW.interview_location, NEW.interview_note)
       IS NOT DISTINCT FROM (OLD.status, OLD.interview_at, OLD.interview_round, OLD.interview_location, OLD.interview_note) THEN
        RETURN NULL;
    ELSIF NEW.interview_at IS NOT NULL THEN
        action := CASE WHEN OLD.interview_at IS NULL THEN 'scheduled'
                       WHEN NEW.interview_at <> OLD.interview_at THEN 'rescheduled'
                       ELSE 'updated' END;
    ELSIF OLD.interview_at IS NOT NULL AND NEW.status = 'interviewing' THEN
        action := 'cancelled';
    ELSE
        action := 'stage';
    END IF;
    INSERT INTO public.application_events(application_id,student_id,status,kind,recorded_at,
        interview_at,interview_round,interview_location,interview_note)
    VALUES (NEW.id,NEW.student_id,NEW.status,action,
        CASE WHEN TG_OP='INSERT' THEN NEW.applied_at ELSE NEW.updated_at END,
        NEW.interview_at,NEW.interview_round,NEW.interview_location,NEW.interview_note);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.prepare_interview_update(), recruvia_private.record_application_event()
    FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER prepare_interview_update
BEFORE UPDATE OF status, interview_at, interview_round, interview_location, interview_note ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.prepare_interview_update();
CREATE TRIGGER record_application_event
AFTER INSERT OR UPDATE OF status, interview_at, interview_round, interview_location, interview_note ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.record_application_event();

ALTER PUBLICATION supabase_realtime ADD TABLE public.application_events;
NOTIFY pgrst, 'reload schema';
