-- The retired bucket has unassigned objects. Only its access settings change.
UPDATE storage.buckets SET public = false WHERE id = 'resumes' AND public;
DROP POLICY IF EXISTS "Allow authenticated users to upload resumes" ON storage.objects;

INSERT INTO storage.buckets (id, name, public, allowed_mime_types, file_size_limit)
VALUES ('student-documents', 'student-documents', false, ARRAY['application/pdf'], 5242880);

-- Each replacement gets its own key. Only the current profile references are readable.
CREATE POLICY "Students upload private PDFs" ON storage.objects
FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'student-documents'
    AND split_part(name, '/', 1) = (SELECT auth.uid()::text)
    AND name ~ '^[0-9a-f-]{36}/(resume|tenth|twelfth|degree)/[0-9a-f-]{36}[.]pdf$'
    AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = (SELECT auth.uid()) AND u.role = 'student' AND u.is_active
    )
);

-- Validate the stored owner and category before publishing an attachment on a profile.
-- The trigger needs metadata access before the normal download policy can see the file.
CREATE FUNCTION recruvia_private.validate_student_documents()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    document record;
BEGIN
    FOR document IN SELECT * FROM (VALUES
        ('resume', NEW.resume_url, OLD.resume_url),
        ('tenth', NEW.tenth_marks_url, OLD.tenth_marks_url),
        ('twelfth', NEW.twelfth_marks_url, OLD.twelfth_marks_url),
        ('degree', NEW.degree_marks_url, OLD.degree_marks_url)
    ) AS input(kind, path, previous_path)
    LOOP
        CONTINUE WHEN document.path IS NOT DISTINCT FROM document.previous_path;
        IF NEW.id IS DISTINCT FROM auth.uid() OR NOT EXISTS (
            SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'student' AND is_active
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only the student can change these documents.';
        END IF;
        CONTINUE WHEN document.path IS NULL;
        PERFORM 1 FROM storage.objects o
        WHERE o.bucket_id = 'student-documents' AND o.name = document.path
          AND o.owner_id = NEW.id::text
          AND o.name ~ ('^' || NEW.id::text || '/' || document.kind || '/[0-9a-f-]{36}[.]pdf$')
          AND o.metadata->>'mimetype' = 'application/pdf'
          AND (o.metadata->>'size')::bigint BETWEEN 5 AND 5242880
        FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = 'PDC01', MESSAGE = 'Choose your own uploaded PDF for the correct document type.';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.validate_student_documents() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER validate_student_documents
BEFORE INSERT OR UPDATE OF resume_url, tenth_marks_url, twelfth_marks_url, degree_marks_url
ON public.students FOR EACH ROW EXECUTE FUNCTION recruvia_private.validate_student_documents();

-- Never delegate access via listing, copying or signed URLs. Approval is checked on every read.
CREATE POLICY "Read current student PDFs by role" ON storage.objects
FOR SELECT TO authenticated USING (
    bucket_id = 'student-documents'
    AND storage.allow_any_operation(ARRAY['object.get_authenticated', 'object.get_authenticated_info'])
    AND EXISTS (
        SELECT 1 FROM public.students s
        WHERE s.id::text = storage.objects.owner_id
          AND (
            (storage.objects.name = s.resume_url AND (
                s.id = (SELECT auth.uid()) OR EXISTS (
                    SELECT 1 FROM public.applications a
                    WHERE a.student_id = s.id AND recruvia_private.approved_drive_owner(a.job_id)
                )
            ))
            OR (storage.objects.name IN (s.tenth_marks_url, s.twelfth_marks_url, s.degree_marks_url)
                AND (s.id = (SELECT auth.uid()) OR (SELECT public.is_approved_tpo())))
          )
    )
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.is_active)
);

-- Cleanup can only target the caller's unattached uploads in the new bucket.
CREATE FUNCTION recruvia_private.unlinked_student_document(object_name text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL OR split_part(object_name, '/', 1) <> auth.uid()::text THEN RETURN false; END IF;
    PERFORM 1 FROM public.students s WHERE s.id = auth.uid()
        AND object_name IN (s.resume_url, s.tenth_marks_url, s.twelfth_marks_url, s.degree_marks_url)
        FOR SHARE;
    RETURN NOT FOUND;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.unlinked_student_document(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.unlinked_student_document(text) TO authenticated;
CREATE POLICY "Find own unused PDFs for cleanup" ON storage.objects
FOR SELECT TO authenticated USING (
    bucket_id = 'student-documents' AND owner_id = (SELECT auth.uid()::text)
    AND storage.allow_any_operation(ARRAY['object.delete', 'object.delete_many'])
    AND recruvia_private.unlinked_student_document(name)
);
CREATE POLICY "Remove own unused PDFs" ON storage.objects
FOR DELETE TO authenticated USING (
    bucket_id = 'student-documents' AND owner_id = (SELECT auth.uid()::text)
    AND recruvia_private.unlinked_student_document(name)
);
