ALTER TABLE public.recruiters
    ADD COLUMN approval_reviewed_at timestamptz,
    ADD COLUMN approval_reviewed_by uuid,
    ADD CONSTRAINT recruiter_review_complete CHECK ((approval_reviewed_at IS NULL) = (approval_reviewed_by IS NULL));

-- Profile upserts may update their own id on conflict. RLS pins both versions to the same user.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.recruiters FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT (id, full_name, company_name, company_website, designation),
      UPDATE (id, full_name, company_name, company_website, designation)
    ON public.recruiters TO authenticated;
ALTER POLICY "HR can manage own profile" ON public.recruiters TO authenticated
    USING (id = (SELECT auth.uid()))
    WITH CHECK (id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'hr' AND is_active
    ));
DROP POLICY "TPOs can update recruiters" ON public.recruiters;

-- Only this narrowly scoped review operation can write the decision from the portal.
CREATE SCHEMA IF NOT EXISTS recruvia_private;
GRANT USAGE ON SCHEMA recruvia_private TO authenticated;
CREATE FUNCTION recruvia_private.review_recruiter(p_recruiter_id uuid, p_approved boolean)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    reviewed_at timestamptz;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only an approved TPO can review recruiters.';
    END IF;
    IF p_approved IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22004', MESSAGE = 'Choose an approval decision.';
    END IF;
    IF p_approved THEN
        PERFORM 1 FROM public.users WHERE id = p_recruiter_id AND role = 'hr' AND is_active FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Only active HR accounts can receive approval.';
        END IF;
    END IF;
    UPDATE public.recruiters
    SET is_verified_by_tpo = p_approved, approval_reviewed_at = clock_timestamp(), approval_reviewed_by = auth.uid()
    WHERE id = p_recruiter_id RETURNING approval_reviewed_at INTO STRICT reviewed_at;
    RETURN reviewed_at;
END;
$$;

CREATE FUNCTION public.review_recruiter(p_recruiter_id uuid, p_approved boolean)
RETURNS timestamptz LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.review_recruiter(p_recruiter_id, p_approved); $$;
REVOKE ALL ON FUNCTION recruvia_private.review_recruiter(uuid, boolean), public.review_recruiter(uuid, boolean)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.review_recruiter(uuid, boolean), public.review_recruiter(uuid, boolean)
    TO authenticated;

CREATE FUNCTION public.guard_drive_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.recruiter_id IS DISTINCT FROM OLD.recruiter_id THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'The owner of a campus drive cannot be changed.';
        END IF;
        IF NOT NEW.is_active OR (OLD.is_active AND NEW.deadline <= OLD.deadline) THEN
            RETURN NEW;
        END IF;
    END IF;

    -- Hold the approval row through publication so it serializes with a TPO revocation.
    PERFORM 1 FROM public.recruiters AS r JOIN public.users AS u ON u.id = r.id
    WHERE r.id = NEW.recruiter_id AND r.id = auth.uid()
      AND u.role = 'hr' AND u.is_active AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    FOR SHARE OF r;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'PHR01', MESSAGE = 'Current TPO approval is required to publish or reopen a campus drive.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_drive_publication() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_drive_publication BEFORE INSERT OR UPDATE OF recruiter_id, is_active, deadline ON public.jobs
FOR EACH ROW EXECUTE FUNCTION public.guard_drive_publication();
