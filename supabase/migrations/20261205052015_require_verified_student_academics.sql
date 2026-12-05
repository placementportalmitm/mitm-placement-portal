ALTER TABLE public.students
    ADD COLUMN academic_verified_at timestamptz,
    ADD COLUMN academic_verified_by uuid,
    ADD CONSTRAINT student_academic_review_complete
        CHECK ((academic_verified_at IS NULL) = (academic_verified_by IS NULL));

-- Retain the reviewer's identity with the approval even if their login is later retired.
COMMENT ON COLUMN public.students.academic_verified_by IS 'Auth user ID of the TPO who verified the current academic record.';

CREATE FUNCTION public.academic_review_branch(branch text, department text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT coalesce(
        nullif(regexp_replace(branch, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''),
        nullif(regexp_replace(department, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '')
    );
$$;
REVOKE ALL ON FUNCTION public.academic_review_branch(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.academic_review_branch(text, text) TO authenticated, service_role;

CREATE FUNCTION public.guard_student_academic_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.academic_verified_at IS NOT NULL OR NEW.academic_verified_by IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'New student profiles must be reviewed before approval.';
        END IF;
        RETURN NEW;
    END IF;

    IF (NEW.id, NEW.usn, NEW.cgpa, NEW.active_backlogs, public.academic_review_branch(NEW.branch, NEW.department))
        IS DISTINCT FROM
       (OLD.id, OLD.usn, OLD.cgpa, OLD.active_backlogs, public.academic_review_branch(OLD.branch, OLD.department)) THEN
        NEW.academic_verified_at := NULL;
        NEW.academic_verified_by := NULL;
    ELSIF (NEW.academic_verified_at, NEW.academic_verified_by) IS DISTINCT FROM
          (OLD.academic_verified_at, OLD.academic_verified_by) THEN
        IF NOT public.is_approved_tpo() THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only an approved TPO can verify academic records.';
        END IF;
        IF NEW.cgpa IS NULL OR NEW.cgpa NOT BETWEEN 0 AND 10
           OR NEW.active_backlogs IS NULL OR NEW.active_backlogs < 0
           OR nullif(btrim(NEW.usn), '') IS NULL OR public.academic_review_branch(NEW.branch, NEW.department) IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'The student academic record is incomplete.';
        END IF;
        NEW.academic_verified_by := auth.uid();
        NEW.academic_verified_at := statement_timestamp();
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_student_academic_review() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_student_academic_review BEFORE INSERT OR UPDATE ON public.students
FOR EACH ROW EXECUTE FUNCTION public.guard_student_academic_review();

CREATE FUNCTION public.verify_student_academics(
    p_student_id uuid, p_usn text, p_cgpa numeric, p_backlogs integer, p_branch text
) RETURNS timestamptz LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    verified_at timestamptz;
BEGIN
    IF NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only an approved TPO can verify academic records.';
    END IF;

    -- Match the actual values shown to the reviewer, including after a concurrent profile save.
    UPDATE public.students AS s
    SET academic_verified_at = coalesce(s.academic_verified_at, statement_timestamp()),
        academic_verified_by = coalesce(s.academic_verified_by, auth.uid())
    WHERE s.id = p_student_id AND s.usn = p_usn AND s.cgpa = p_cgpa
      AND s.active_backlogs = p_backlogs AND public.academic_review_branch(s.branch, s.department) = p_branch
    RETURNING s.academic_verified_at INTO verified_at;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'PJV03', MESSAGE = 'The student record changed. Review the latest details before verifying.';
    END IF;
    RETURN verified_at;
END;
$$;
REVOKE ALL ON FUNCTION public.verify_student_academics(uuid, text, numeric, integer, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.verify_student_academics(uuid, text, numeric, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_drive_application_eligibility()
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

    -- Serialize application checks with a concurrent edit to the reviewed profile.
    PERFORM 1 FROM public.students
    WHERE id = NEW.student_id AND academic_verified_at IS NOT NULL
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'PJV01', MESSAGE = 'TPO academic verification is pending.';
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
              WHERE lower(regexp_replace(allowed.branch, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = lower(public.academic_review_branch(student.branch, student.department))
          )
    ) THEN
        RAISE EXCEPTION USING ERRCODE = 'PJE01',
            MESSAGE = 'The student profile does not meet the eligibility requirements for this drive.';
    END IF;

    RETURN NEW;
END;
$$;
