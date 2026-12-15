-- Professional drafts stay private even after a recruiter receives a résumé.
-- Keep them separate from public.students, which TPOs and approved HR can read.
CREATE FUNCTION recruvia_private.valid_experience_entries(entries jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT CASE WHEN jsonb_typeof(entries) <> 'array' THEN false ELSE
        pg_column_size(entries) <= 64000 AND NOT EXISTS (
            SELECT FROM jsonb_array_elements(entries) AS e(item)
            WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
               OR jsonb_typeof(item->'title') IS DISTINCT FROM 'string'
               OR jsonb_typeof(item->'description') IS DISTINCT FROM 'string'
               OR length(btrim(item->>'title')) NOT BETWEEN 1 AND 120
               OR length(item->>'description') > 600
        ) END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.valid_experience_entries(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION recruvia_private.valid_experience_entries(jsonb) TO authenticated;

CREATE TABLE public.student_professional_profiles (
    student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
    projects jsonb NOT NULL DEFAULT '[]' CHECK (recruvia_private.valid_experience_entries(projects)),
    internships jsonb NOT NULL DEFAULT '[]' CHECK (recruvia_private.valid_experience_entries(internships)),
    certifications text[] NOT NULL DEFAULT '{}',
    achievements text[] NOT NULL DEFAULT '{}',
    languages text[] NOT NULL DEFAULT '{}',
    github_url text CHECK (length(github_url) <= 512 AND github_url ~* '^https://(www\.)?github\.com/[a-z0-9_-]+(/[^[:space:]]*)?$'),
    linkedin_url text CHECK (length(linkedin_url) <= 512 AND linkedin_url ~* '^https://([a-z]+\.)?linkedin\.com/in/[^[:space:]]+$'),
    portfolio_url text CHECK (length(portfolio_url) <= 512 AND portfolio_url ~* '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}([/?#][^[:space:]]*)?$'),
    CONSTRAINT valid_professional_lists CHECK (
        coalesce(array_ndims(certifications),1)=1 AND array_position(certifications,NULL) IS NULL
        AND coalesce(array_ndims(achievements),1)=1 AND array_position(achievements,NULL) IS NULL
        AND coalesce(array_ndims(languages),1)=1 AND array_position(languages,NULL) IS NULL
        AND length(array_to_string(certifications,E'\n'))<=2000
        AND length(array_to_string(achievements,E'\n'))<=2000
        AND length(array_to_string(languages,', '))<=300
    )
);
ALTER TABLE public.student_professional_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_professional_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.student_professional_profiles TO authenticated;
CREATE POLICY "Active students manage only their own professional profile"
ON public.student_professional_profiles FOR ALL TO authenticated
USING (
    student_id = (SELECT auth.uid()) AND EXISTS (
        SELECT FROM public.users WHERE id=(SELECT auth.uid()) AND role='student' AND is_active
    )
) WITH CHECK (
    student_id = (SELECT auth.uid()) AND EXISTS (
        SELECT FROM public.users WHERE id=(SELECT auth.uid()) AND role='student' AND is_active
    )
);

-- Both parts of Save profile commit together. Existing RLS, academic verification,
-- placement locks, private file validation and match refresh triggers still apply.
CREATE FUNCTION public.save_student_profile(p_profile jsonb, p_professional jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    s public.students%ROWTYPE;
    p public.student_professional_profiles%ROWTYPE;
BEGIN
    IF auth.uid() IS NULL OR (p_profile->>'id') IS DISTINCT FROM auth.uid()::text
        OR NOT EXISTS(SELECT FROM public.users WHERE id=auth.uid() AND role='student' AND is_active) THEN
        RAISE insufficient_privilege;
    END IF;
    IF jsonb_typeof(p_professional) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Professional profile unavailable. Refresh and try again.';
    END IF;
    s := jsonb_populate_record(NULL::public.students,p_profile);
    p := jsonb_populate_record(NULL::public.student_professional_profiles,p_professional);
    INSERT INTO public.students AS current_student (
        id, full_name, usn, department, branch, phone_number, current_semester, cgpa, active_backlogs,
        tenth_percentage, twelfth_percentage, extracted_skills_text, skills_embedding,
        resume_url, tenth_marks_url, twelfth_marks_url, degree_marks_url
    ) VALUES (
        auth.uid(), s.full_name, s.usn, s.department, s.branch, s.phone_number, s.current_semester, s.cgpa, s.active_backlogs,
        s.tenth_percentage, s.twelfth_percentage, s.extracted_skills_text, s.skills_embedding,
        s.resume_url, s.tenth_marks_url, s.twelfth_marks_url, s.degree_marks_url
    ) ON CONFLICT (id) DO UPDATE SET
        full_name=excluded.full_name, usn=excluded.usn, department=excluded.department, branch=excluded.branch,
        phone_number=excluded.phone_number, current_semester=excluded.current_semester,
        cgpa=excluded.cgpa, active_backlogs=excluded.active_backlogs,
        tenth_percentage=excluded.tenth_percentage, twelfth_percentage=excluded.twelfth_percentage,
        extracted_skills_text=excluded.extracted_skills_text,
        skills_embedding=CASE WHEN p_profile ? 'skills_embedding'
            OR current_student.extracted_skills_text IS DISTINCT FROM excluded.extracted_skills_text
            THEN excluded.skills_embedding ELSE current_student.skills_embedding END,
        resume_url=coalesce(excluded.resume_url,current_student.resume_url),
        tenth_marks_url=coalesce(excluded.tenth_marks_url,current_student.tenth_marks_url),
        twelfth_marks_url=coalesce(excluded.twelfth_marks_url,current_student.twelfth_marks_url),
        degree_marks_url=coalesce(excluded.degree_marks_url,current_student.degree_marks_url);

    INSERT INTO public.student_professional_profiles (
        student_id, projects, internships, certifications, achievements, languages, github_url, linkedin_url, portfolio_url
    ) VALUES (
        auth.uid(), coalesce(p.projects,'[]'), coalesce(p.internships,'[]'),
        coalesce(p.certifications,'{}'), coalesce(p.achievements,'{}'), coalesce(p.languages,'{}'),
        p.github_url, p.linkedin_url, p.portfolio_url
    ) ON CONFLICT (student_id) DO UPDATE SET
        projects=excluded.projects, internships=excluded.internships, certifications=excluded.certifications,
        achievements=excluded.achievements, languages=excluded.languages, github_url=excluded.github_url,
        linkedin_url=excluded.linkedin_url, portfolio_url=excluded.portfolio_url;
END;
$$;
REVOKE ALL ON FUNCTION public.save_student_profile(jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_student_profile(jsonb,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
