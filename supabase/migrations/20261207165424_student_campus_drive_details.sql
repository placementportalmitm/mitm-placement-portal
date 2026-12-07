-- Recruiter profiles remain private. Never accept a caller-supplied recruiter id:
-- derive the company from the same drive that passed the student's visibility check.
CREATE FUNCTION recruvia_private.drive_company(p_job_id uuid)
RETURNS TABLE (company_name text, company_website text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT nullif(btrim(r.company_name), ''), nullif(btrim(r.company_website), '')
    FROM public.jobs j JOIN public.recruiters r ON r.id = j.recruiter_id
    WHERE j.id = p_job_id AND (SELECT auth.uid()) IS NOT NULL
      AND recruvia_private.student_can_view_drive(j.id);
$$;
REVOKE ALL ON FUNCTION recruvia_private.drive_company(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.drive_company(uuid) TO authenticated;

-- The job and own application reads are subject to the caller's RLS policies.
-- One snapshot covers current listings and previously applied drives, including closed ones.
CREATE FUNCTION public.student_campus_drives()
RETURNS TABLE (
    id uuid, company_name text, company_website text, title text, description text,
    location text, ctc_lpa numeric, tier text, required_skills text[], min_cgpa numeric,
    max_backlogs_allowed integer, allowed_departments text[], deadline timestamptz,
    is_active boolean, application_status text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT j.id, c.company_name, c.company_website, j.title, j.description, j.location,
           j.ctc_lpa, j.tier::text, j.required_skills, j.min_cgpa, j.max_backlogs_allowed,
           j.allowed_departments, j.deadline, j.is_active, a.status::text
    FROM public.jobs j
    CROSS JOIN LATERAL recruvia_private.drive_company(j.id) AS c
    LEFT JOIN public.applications a ON a.job_id = j.id AND a.student_id = (SELECT auth.uid())
    ORDER BY (j.is_active AND j.deadline > now()) DESC, j.created_at DESC, j.id;
$$;
REVOKE ALL ON FUNCTION public.student_campus_drives() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.student_campus_drives() TO authenticated;
NOTIFY pgrst, 'reload schema';
