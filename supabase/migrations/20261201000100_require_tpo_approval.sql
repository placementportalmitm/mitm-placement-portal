BEGIN;

-- Existing TPO rows retain their identity and role for roster review.
-- A trusted database administrator records approval after verifying the account.
ALTER TABLE public.users
    ADD COLUMN tpo_approved_at timestamptz,
    ADD CONSTRAINT tpo_approval_requires_tpo_role
        CHECK (tpo_approved_at IS NULL OR role = 'tpo'::public.user_role);

REVOKE ALL PRIVILEGES ON TABLE public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.users TO authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.users (id, email, role, is_active)
    VALUES (NEW.id, NEW.email,
        CASE WHEN NEW.raw_user_meta_data ->> 'role' = 'hr'
             THEN 'hr'::public.user_role ELSE 'student'::public.user_role END,
        true);
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO supabase_auth_admin;

CREATE OR REPLACE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- The existing own-row SELECT policy on public.users applies to this lookup.
CREATE FUNCTION public.is_approved_tpo()
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.users
        WHERE id = (SELECT auth.uid())
          AND role = 'tpo'::public.user_role
          AND is_active
          AND tpo_approved_at IS NOT NULL
    );
$$;

REVOKE EXECUTE ON FUNCTION public.is_approved_tpo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved_tpo() TO authenticated;

ALTER POLICY "TPOs can view all students" ON public.students TO authenticated
    USING ((SELECT public.is_approved_tpo()));
ALTER POLICY "TPOs can update all students" ON public.students TO authenticated
    USING ((SELECT public.is_approved_tpo())) WITH CHECK ((SELECT public.is_approved_tpo()));
ALTER POLICY "TPOs can view all recruiters" ON public.recruiters TO authenticated
    USING ((SELECT public.is_approved_tpo()));
ALTER POLICY "TPOs can update recruiters" ON public.recruiters TO authenticated
    USING ((SELECT public.is_approved_tpo())) WITH CHECK ((SELECT public.is_approved_tpo()));
ALTER POLICY "TPOs can view all jobs" ON public.jobs TO authenticated
    USING ((SELECT public.is_approved_tpo()));
ALTER POLICY "TPOs can view all offers" ON public.placement_offers TO authenticated
    USING ((SELECT public.is_approved_tpo()));

COMMIT;
