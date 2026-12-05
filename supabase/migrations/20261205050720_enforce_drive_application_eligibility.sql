CREATE FUNCTION public.enforce_drive_application_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.student_id = OLD.student_id AND NEW.job_id = OLD.job_id THEN
            RETURN NEW;
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.students AS student
        JOIN public.jobs AS job ON job.id = NEW.job_id
        WHERE student.id = NEW.student_id
          AND student.is_blacklisted IS FALSE
          AND job.min_cgpa BETWEEN 0 AND 10
          AND student.cgpa BETWEEN job.min_cgpa AND 10
          AND student.active_backlogs BETWEEN 0 AND job.max_backlogs_allowed
          AND EXISTS (
              SELECT 1
              FROM unnest(job.allowed_departments) AS allowed(branch)
              WHERE lower(regexp_replace(allowed.branch, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = lower(coalesce(
                  nullif(regexp_replace(student.branch, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''),
                  nullif(regexp_replace(student.department, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '')
              ))
          )
    ) THEN
        RAISE EXCEPTION USING ERRCODE = 'PJE01',
            MESSAGE = 'The student profile does not meet the eligibility requirements for this drive.';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_drive_application_eligibility() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER enforce_drive_application_eligibility
BEFORE INSERT OR UPDATE OF student_id, job_id ON public.applications
FOR EACH ROW EXECUTE FUNCTION public.enforce_drive_application_eligibility();
