CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Share the existing application validator with the scheduler. Only the no-argument
-- wrapper is callable by students. The scheduler never impersonates another user.
CREATE FUNCTION recruvia_private.profile_gaps_for_notifications(p_student uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    s public.students%ROWTYPE;
    missing text[] := '{}';
    doc record;
BEGIN
    SELECT st.* INTO s FROM public.students st
    JOIN public.users u ON u.id = st.id
    WHERE st.id = p_student AND u.is_active AND u.role = 'student';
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
REVOKE ALL ON FUNCTION recruvia_private.profile_gaps_for_notifications(uuid)
    FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION recruvia_private.student_application_gaps()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT recruvia_private.profile_gaps_for_notifications(auth.uid()); $$;

CREATE TABLE public.student_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('drive','deadline','shortlist','interview','offer','stage')),
    event_id bigint UNIQUE REFERENCES public.application_events(id) ON DELETE CASCADE,
    event_kind text,
    stage public.application_status,
    deadline timestamptz,
    interview_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    is_read boolean NOT NULL DEFAULT false,
    UNIQUE (student_id,job_id,deadline,kind)
);
CREATE INDEX notification_inbox ON public.student_notifications(student_id,created_at DESC,id DESC);
CREATE INDEX notification_job ON public.student_notifications(job_id);
ALTER TABLE public.student_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (is_read) ON public.student_notifications TO authenticated;
CREATE POLICY "Student owns inbox" ON public.student_notifications
FOR SELECT TO authenticated USING (student_id=(SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.users WHERE id=(SELECT auth.uid()) AND role='student' AND is_active
));
CREATE POLICY "Student acknowledges own notifications" ON public.student_notifications
FOR UPDATE TO authenticated USING (student_id=(SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.users WHERE id=(SELECT auth.uid()) AND role='student' AND is_active
)) WITH CHECK (student_id=(SELECT auth.uid()) AND is_read);
ALTER PUBLICATION supabase_realtime ADD TABLE public.student_notifications;

-- No mail or browser session is required for delivery to the inbox.
CREATE FUNCTION recruvia_private.notify_application_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF NEW.kind='submitted' THEN
        UPDATE public.student_notifications SET is_read=true
        WHERE student_id=NEW.student_id AND job_id=(SELECT job_id FROM public.applications WHERE id=NEW.application_id)
            AND deadline IS NOT NULL AND NOT is_read;
    ELSIF NEW.kind <> 'snapshot' AND NEW.status NOT IN ('accepted','declined') THEN
        INSERT INTO public.student_notifications(student_id,job_id,kind,event_id,event_kind,stage,interview_at)
        SELECT NEW.student_id,a.job_id,CASE NEW.status
            WHEN 'shortlisted' THEN 'shortlist' WHEN 'interviewing' THEN 'interview'
            WHEN 'offered' THEN 'offer' ELSE 'stage' END, NEW.id,NEW.kind,NEW.status,NEW.interview_at
        FROM public.applications a JOIN public.users u ON u.id=a.student_id
        WHERE a.id=NEW.application_id AND u.role='student' AND u.is_active
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER notify_application_event AFTER INSERT ON public.application_events
FOR EACH ROW EXECUTE FUNCTION recruvia_private.notify_application_event();

CREATE FUNCTION recruvia_private.check_drive_notifications(p_job uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
    WITH open_drives AS MATERIALIZED (
        SELECT j.id,j.deadline,j.min_cgpa,j.max_backlogs_allowed,j.allowed_departments,
            CASE WHEN j.deadline <= now()+interval '24 hours' THEN 'deadline' ELSE 'drive' END AS kind
        FROM public.jobs j JOIN public.recruiters r ON r.id=j.recruiter_id
        JOIN public.users hr ON hr.id=r.id
        WHERE (p_job IS NULL OR j.id=p_job) AND j.is_active AND j.deadline>now()
            AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND hr.role='hr' AND hr.is_active
    ), candidates AS MATERIALIZED (
        SELECT s.id,s.cgpa,s.active_backlogs,lower(public.academic_review_branch(s.branch,s.department)) AS branch
        FROM public.students s JOIN public.users u ON u.id=s.id
        WHERE u.role='student' AND u.is_active AND s.academic_verified_at IS NOT NULL
            AND s.is_blacklisted IS FALSE AND s.is_placed IS FALSE AND s.has_pending_offer IS FALSE
            AND EXISTS (SELECT 1 FROM open_drives)
            AND cardinality(recruvia_private.profile_gaps_for_notifications(s.id))=0
    )
    INSERT INTO public.student_notifications(student_id,job_id,kind,deadline)
    SELECT s.id,j.id,j.kind,j.deadline FROM open_drives j JOIN candidates s
        ON s.cgpa BETWEEN j.min_cgpa AND 10 AND s.active_backlogs BETWEEN 0 AND j.max_backlogs_allowed
        AND EXISTS (SELECT FROM unnest(j.allowed_departments) AS d(branch)
            WHERE lower(public.academic_review_branch(d.branch,NULL))=s.branch)
    WHERE NOT EXISTS (SELECT FROM public.applications a WHERE a.job_id=j.id AND a.student_id=s.id)
        AND NOT EXISTS (SELECT FROM public.student_notifications n WHERE n.student_id=s.id AND n.job_id=j.id
            AND n.deadline=j.deadline AND n.kind=j.kind)
    ON CONFLICT DO NOTHING;
$$;
CREATE FUNCTION recruvia_private.notify_new_drive()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    PERFORM recruvia_private.check_drive_notifications(NEW.id);
    RETURN NULL;
END;
$$;
CREATE TRIGGER notify_new_drive AFTER INSERT OR UPDATE OF is_active,deadline,min_cgpa,max_backlogs_allowed,allowed_departments
ON public.jobs FOR EACH ROW WHEN (NEW.is_active) EXECUTE FUNCTION recruvia_private.notify_new_drive();
REVOKE ALL ON FUNCTION recruvia_private.notify_application_event(), recruvia_private.notify_new_drive(),
    recruvia_private.check_drive_notifications(uuid) FROM PUBLIC, anon, authenticated, service_role;
-- Also catch newly verified students, lifted offer locks and the final 24 hours.
SELECT cron.schedule('recruvia-drive-inbox','*/5 * * * *','SELECT recruvia_private.check_drive_notifications()');
SELECT recruvia_private.check_drive_notifications();
NOTIFY pgrst, 'reload schema';
