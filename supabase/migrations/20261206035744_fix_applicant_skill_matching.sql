ALTER TABLE public.jobs ADD COLUMN required_skills text[] NOT NULL DEFAULT '{}';

-- Compute in the application write so clients cannot submit their own match percentage.
CREATE FUNCTION public.score_drive_application()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    distance double precision;
BEGIN
    SELECT s.skills_embedding OPERATOR(public.<=>) j.requirement_embedding INTO distance
    FROM public.students s JOIN public.jobs j ON j.id = NEW.job_id
    WHERE s.id = NEW.student_id;

    NEW.match_score := CASE WHEN distance IS NULL OR distance = 'NaN'::double precision THEN NULL
        ELSE round(greatest(0, least(100, (1 - distance) * 100))::numeric, 2) END;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.score_drive_application() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER score_drive_application
BEFORE INSERT OR UPDATE OF match_score, job_id, student_id ON public.applications
FOR EACH ROW EXECUTE FUNCTION public.score_drive_application();

-- A student can edit their skills but cannot directly update application rows.
-- Re-run the scoring trigger only for the affected applications.
CREATE FUNCTION recruvia_private.refresh_application_matches()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF TG_RELID = 'public.students'::regclass THEN
        UPDATE public.applications SET match_score = NULL WHERE student_id = NEW.id;
    ELSIF TG_RELID = 'public.jobs'::regclass THEN
        UPDATE public.applications SET match_score = NULL WHERE job_id = NEW.id;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.refresh_application_matches() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER refresh_student_matches AFTER UPDATE OF skills_embedding ON public.students
FOR EACH ROW WHEN (OLD.skills_embedding IS DISTINCT FROM NEW.skills_embedding)
EXECUTE FUNCTION recruvia_private.refresh_application_matches();
CREATE TRIGGER refresh_drive_matches AFTER UPDATE OF requirement_embedding ON public.jobs
FOR EACH ROW WHEN (OLD.requirement_embedding IS DISTINCT FROM NEW.requirement_embedding)
EXECUTE FUNCTION recruvia_private.refresh_application_matches();

-- Older dashboard versions request the score separately after inserting the application.
CREATE OR REPLACE FUNCTION public.calculate_application_match(app_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT match_score FROM public.applications WHERE id = app_id; $$;
REVOKE ALL ON FUNCTION public.calculate_application_match(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_application_match(uuid) TO authenticated;

-- Replace legacy placeholder zeros using the same rule as a new application.
UPDATE public.applications SET match_score = NULL;
