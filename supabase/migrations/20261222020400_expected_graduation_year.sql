-- A student's expected year is separate from the official, TPO-assigned reporting year.
ALTER TABLE public.students ADD COLUMN expected_graduation_year integer
    CHECK (expected_graduation_year BETWEEN 2000 AND 2099);
GRANT INSERT (expected_graduation_year),UPDATE (expected_graduation_year) ON public.students TO authenticated;

CREATE OR REPLACE FUNCTION public.save_student_profile(p_profile jsonb, p_professional jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    IF p_profile ? 'expected_graduation_year' AND (
        jsonb_typeof(p_profile->'expected_graduation_year') IS DISTINCT FROM 'number'
        OR (p_profile->>'expected_graduation_year') !~ '^20[0-9]{2}$') THEN
        RAISE invalid_parameter_value USING MESSAGE='Enter the expected graduation year as four digits.';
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
$function$;
NOTIFY pgrst,'reload schema';
