-- Keep drafts and existing applications intact. Report only the caller's own missing
-- requirements. PDF metadata cannot be read through the normal dashboard SELECT policy.
CREATE FUNCTION recruvia_private.student_application_gaps()
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    s public.students%ROWTYPE;
    missing text[] := '{}';
    doc record;
BEGIN
    SELECT st.* INTO s FROM public.students st
    JOIN public.users u ON u.id = st.id
    WHERE st.id = auth.uid() AND u.is_active AND u.role = 'student';
    IF NOT FOUND THEN RETURN ARRAY['Student profile']; END IF;

    IF s.usn IS NULL OR s.usn !~ '^[0-9][A-Z]{2}[0-9]{2}[A-Z]{2}[0-9]{3}$' THEN
        missing := array_append(missing, 'Valid USN');
    END IF;
    IF public.academic_review_branch(s.branch, s.department) IS NULL THEN
        missing := array_append(missing, 'Branch or department');
    END IF;
    IF s.current_semester IS NULL OR s.current_semester NOT BETWEEN 1 AND 8 THEN
        missing := array_append(missing, 'Current semester');
    END IF;
    IF s.cgpa IS NULL OR s.cgpa NOT BETWEEN 0 AND 10 THEN
        missing := array_append(missing, 'Current CGPA');
    END IF;
    IF s.active_backlogs IS NULL OR s.active_backlogs NOT BETWEEN 0 AND 20 THEN
        missing := array_append(missing, 'Active backlog count');
    END IF;
    IF s.tenth_percentage IS NULL OR s.tenth_percentage NOT BETWEEN 0 AND 100 THEN
        missing := array_append(missing, 'Class 10 percentage');
    END IF;
    IF s.twelfth_percentage IS NULL OR s.twelfth_percentage NOT BETWEEN 0 AND 100 THEN
        missing := array_append(missing, 'Class 12 percentage');
    END IF;

    -- Recheck the current Storage entries, including older profile links and missing objects.
    FOR doc IN SELECT * FROM (VALUES
        ('tenth', s.tenth_marks_url, 'Class 10 marks card'),
        ('twelfth', s.twelfth_marks_url, 'Class 12 marks card'),
        ('degree', s.degree_marks_url, 'Degree marks cards'),
        ('resume', s.resume_url, 'Résumé')
    ) AS required(kind, path, label)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM storage.objects o
            WHERE o.bucket_id = 'student-documents' AND o.name = doc.path
              AND o.owner_id = s.id::text
              AND o.name ~ ('^' || s.id::text || '/' || doc.kind || '/[0-9a-f-]{36}[.]pdf$')
              AND o.metadata->>'mimetype' = 'application/pdf'
              AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,7}$'
                  THEN (o.metadata->>'size')::integer BETWEEN 5 AND 5242880 ELSE false END
        ) THEN
            missing := array_append(missing, doc.label);
        END IF;
    END LOOP;
    RETURN missing;
END;
$$;

CREATE FUNCTION public.student_application_gaps()
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.student_application_gaps(); $$;
REVOKE ALL ON FUNCTION public.student_application_gaps(), recruvia_private.student_application_gaps()
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.student_application_gaps(), recruvia_private.student_application_gaps()
    TO authenticated;

CREATE FUNCTION recruvia_private.require_complete_application_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    missing text[];
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.student_id = OLD.student_id AND NEW.job_id = OLD.job_id THEN
        RETURN NEW;
    END IF;
    IF auth.uid() IS NULL OR NEW.student_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Students may only apply for themselves.';
    END IF;
    -- check_placement_lock already holds the student row FOR SHARE until commit.
    missing := recruvia_private.student_application_gaps();
    IF cardinality(missing) > 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'PPC01',
            MESSAGE = 'Complete your profile before applying. Missing or invalid items: ' || array_to_string(missing, ', ');
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.require_complete_application_profile() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER enforce_student_application_profile
BEFORE INSERT OR UPDATE OF job_id, student_id ON public.applications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.require_complete_application_profile();
NOTIFY pgrst, 'reload schema';
