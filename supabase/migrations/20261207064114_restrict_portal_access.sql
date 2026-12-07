-- Apply as one transaction. Keep historical applications visible to their student
-- even if a recruiter loses approval. No client can browse the retired offers bucket.
DROP POLICY IF EXISTS "Anyone can view offer letters" ON storage.objects;
DROP POLICY IF EXISTS "HR can upload offer letters" ON storage.objects;
UPDATE storage.buckets SET public = false WHERE id = 'offers' AND public;

REVOKE ALL ON public.jobs, public.students, public.recruiters, public.users,
    public.applications, public.placement_offers, public.post_drive_feedback FROM PUBLIC, anon;
REVOKE ALL ON public.post_drive_feedback FROM authenticated;
REVOKE TRIGGER, REFERENCES, TRUNCATE ON public.jobs, public.students, public.recruiters,
    public.users, public.applications, public.placement_offers FROM authenticated;

-- Newer projects may not have the automatic RLS event trigger. Its owner still
-- runs it on DDL. It never needs to be callable by the Data API.
DO $event$
BEGIN
    IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
    END IF;
END;
$event$;

-- The owner and applicants must lose access immediately when their account is inactive.
ALTER POLICY "HR can manage own profile" ON public.recruiters
    USING (id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'hr' AND is_active
    ));

ALTER POLICY "Students can view their own profile" ON public.students TO authenticated
    USING (id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ));
ALTER POLICY "Students can update their own profile" ON public.students TO authenticated
    USING (id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ))
    WITH CHECK (id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ));
ALTER POLICY "Students can view own applications" ON public.applications TO authenticated
    USING (student_id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ));

-- Use the same active, TPO-reviewed ownership check as status changes and offers.
ALTER POLICY "HR can view applicants for their jobs" ON public.applications TO authenticated
    USING (recruvia_private.approved_drive_owner(job_id));
ALTER POLICY "HR can view applicant profiles" ON public.students TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.applications a
        WHERE a.student_id = students.id AND recruvia_private.approved_drive_owner(a.job_id)
    ));

-- Students cannot directly read recruiters or other students' applications.
-- A narrowly scoped predicate avoids recursive jobs -> applications -> jobs RLS.
CREATE FUNCTION recruvia_private.student_can_view_drive(p_job_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.users u JOIN public.students s ON s.id = u.id
        WHERE u.id = auth.uid() AND u.is_active AND u.role = 'student'
    ) AND (
        EXISTS (
            SELECT 1 FROM public.jobs j JOIN public.recruiters r ON r.id = j.recruiter_id
            JOIN public.users u ON u.id = r.id
            WHERE j.id = p_job_id AND j.is_active AND u.is_active AND u.role = 'hr'
                AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
        ) OR EXISTS (
            SELECT 1 FROM public.applications a
            WHERE a.job_id = p_job_id AND a.student_id = auth.uid()
        )
    );
$$;
REVOKE ALL ON FUNCTION recruvia_private.student_can_view_drive(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.student_can_view_drive(uuid) TO authenticated;

DROP POLICY "Anyone can view jobs" ON public.jobs;
CREATE POLICY "Students see published drives and their application history" ON public.jobs
    FOR SELECT TO authenticated USING (recruvia_private.student_can_view_drive(id));
-- Do not use approved_drive_owner here: it reads jobs and would recurse.
ALTER POLICY "HR can manage own jobs" ON public.jobs TO authenticated
    USING (recruiter_id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.recruiters r JOIN public.users u ON u.id = r.id
        WHERE r.id = (SELECT auth.uid()) AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
            AND u.role = 'hr' AND u.is_active
    ))
    WITH CHECK (recruiter_id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.recruiters r JOIN public.users u ON u.id = r.id
        WHERE r.id = (SELECT auth.uid()) AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
            AND u.role = 'hr' AND u.is_active
    ));

-- Move the existing extension without dropping its types, indexes or saved embeddings.
ALTER EXTENSION vector SET SCHEMA extensions;
CREATE OR REPLACE FUNCTION public.score_drive_application()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    distance double precision;
BEGIN
    SELECT s.skills_embedding OPERATOR(extensions.<=>) j.requirement_embedding INTO distance
    FROM public.students s JOIN public.jobs j ON j.id = NEW.job_id
    WHERE s.id = NEW.student_id;
    NEW.match_score := CASE WHEN distance IS NULL OR distance = 'NaN'::double precision THEN NULL
        ELSE round(greatest(0, least(100, (1 - distance) * 100))::numeric, 2) END;
    RETURN NEW;
END;
$$;
NOTIFY pgrst, 'reload schema';
