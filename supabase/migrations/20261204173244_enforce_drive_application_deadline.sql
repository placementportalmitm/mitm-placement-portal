CREATE FUNCTION public.enforce_drive_application_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.job_id = OLD.job_id AND NEW.student_id = OLD.student_id THEN
            RETURN NEW;
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.jobs AS job
        WHERE job.id = NEW.job_id
          AND job.is_active
          AND job.deadline > clock_timestamp()
    ) THEN
        RAISE EXCEPTION USING ERRCODE = 'PJD01', MESSAGE = 'Applications closed';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_drive_application_deadline() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER enforce_drive_application_deadline
BEFORE INSERT OR UPDATE OF job_id, student_id ON public.applications
FOR EACH ROW EXECUTE FUNCTION public.enforce_drive_application_deadline();
