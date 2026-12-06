-- Offer decisions are final. One pending or accepted offer locks every drive.
ALTER TYPE public.application_status ADD VALUE IF NOT EXISTS 'declined';
ALTER TABLE public.placement_offers ALTER COLUMN accepted_by_student DROP DEFAULT;
ALTER TABLE public.students ADD COLUMN has_pending_offer boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_live_offer_per_student ON public.placement_offers(student_id)
    WHERE accepted_by_student IS DISTINCT FROM false;
CREATE UNIQUE INDEX one_offer_per_application ON public.placement_offers(job_id, student_id);
UPDATE public.students s SET has_pending_offer = o.accepted_by_student IS NULL,
    is_placed = o.accepted_by_student IS TRUE,
    current_offer_tier = CASE WHEN o.accepted_by_student THEN o.tier END
FROM public.placement_offers o
WHERE o.student_id = s.id AND o.accepted_by_student IS DISTINCT FROM false;

-- Keep small PDFs private and commit the letter and decision state in one transaction.
CREATE TABLE recruvia_private.offer_letters (
    offer_id uuid PRIMARY KEY REFERENCES public.placement_offers(id) ON DELETE CASCADE,
    pdf bytea NOT NULL CHECK (octet_length(pdf) BETWEEN 5 AND 5242880 AND substring(pdf FROM 1 FOR 5) = '%PDF-'::bytea)
);
REVOKE ALL ON recruvia_private.offer_letters FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE recruvia_private.offer_letters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.placement_offers, public.applications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.placement_offers, public.applications TO authenticated;
GRANT INSERT (job_id, student_id), UPDATE (status) ON public.applications TO authenticated;
-- Prevent cascading deletion of applications and offers, or changing a drive's tier after publication.
REVOKE DELETE, TRUNCATE, UPDATE ON public.jobs FROM PUBLIC, anon, authenticated;
GRANT UPDATE (deadline, is_active) ON public.jobs TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.students FROM PUBLIC, anon, authenticated;
GRANT INSERT (id, full_name, usn, department, phone_number, cgpa, active_backlogs, resume_url,
    tenth_marks_url, twelfth_marks_url, degree_marks_url, extracted_skills_text, skills_embedding,
    branch, current_semester, tenth_percentage, twelfth_percentage, degree_percentage),
    UPDATE (id, full_name, usn, department, phone_number, cgpa, active_backlogs, resume_url,
    tenth_marks_url, twelfth_marks_url, degree_marks_url, extracted_skills_text, skills_embedding,
    branch, current_semester, tenth_percentage, twelfth_percentage, degree_percentage,
    academic_verified_at, academic_verified_by)
ON public.students TO authenticated;

DROP POLICY "Students can manage own profile" ON public.students;
ALTER POLICY "Students can insert their own profile" ON public.students TO authenticated
    WITH CHECK (id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ));
DROP POLICY "Students can manage own offers" ON public.placement_offers;
DROP POLICY "HR can manage offers for their jobs" ON public.placement_offers;
CREATE POLICY "Students read their own offers" ON public.placement_offers FOR SELECT TO authenticated
    USING (student_id = (SELECT auth.uid()) AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ));

CREATE FUNCTION recruvia_private.approved_drive_owner(p_job_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.jobs j JOIN public.recruiters r ON r.id = j.recruiter_id
        JOIN public.users u ON u.id = r.id
        WHERE j.id = p_job_id AND r.id = auth.uid() AND r.is_verified_by_tpo
          AND r.approval_reviewed_at IS NOT NULL AND u.is_active AND u.role = 'hr'
    );
$$;
REVOKE ALL ON FUNCTION recruvia_private.approved_drive_owner(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.approved_drive_owner(uuid) TO authenticated;
CREATE POLICY "Approved HR read their drive offers" ON public.placement_offers FOR SELECT TO authenticated
    USING (recruvia_private.approved_drive_owner(job_id));
ALTER POLICY "HR can update applications" ON public.applications TO authenticated
    USING (recruvia_private.approved_drive_owner(job_id)
           AND status::text NOT IN ('offered', 'accepted', 'declined'))
    WITH CHECK (recruvia_private.approved_drive_owner(job_id)
           AND status::text NOT IN ('offered', 'accepted', 'declined'));
ALTER POLICY "Students can insert own applications" ON public.applications TO authenticated
    WITH CHECK (student_id = (SELECT auth.uid()) AND status = 'applied' AND EXISTS (
        SELECT 1 FROM public.users WHERE id = (SELECT auth.uid()) AND role = 'student' AND is_active
    ));

CREATE FUNCTION public.check_placement_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    pending boolean;
    placed boolean;
BEGIN
    -- Hold the same row used by issue, accept, decline and TPO actions until commit.
    SELECT has_pending_offer, is_placed INTO STRICT pending, placed
    FROM public.students WHERE id = NEW.student_id FOR SHARE;
    IF pending OR placed THEN
        RAISE EXCEPTION USING ERRCODE = 'PLO01', MESSAGE = CASE WHEN pending
            THEN 'Respond to your pending offer before applying to another drive.'
            ELSE 'You are already placed. Further applications are closed.' END;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_placement_lock() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_placement_lock BEFORE INSERT OR UPDATE OF student_id, job_id ON public.applications
FOR EACH ROW EXECUTE FUNCTION public.check_placement_lock();

-- Preserve the existing TPO controls for manual placements and disciplinary restrictions.
CREATE FUNCTION recruvia_private.set_student_restriction(p_student_id uuid, p_blacklisted boolean,
    p_placed boolean, p_tier public.job_tier)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only an approved TPO can change placement restrictions.';
    END IF;
    IF p_blacklisted IS NOT NULL AND p_placed IS NULL AND p_tier IS NULL THEN
        UPDATE public.students SET is_blacklisted = p_blacklisted WHERE id = p_student_id;
    ELSIF p_blacklisted IS NULL AND p_placed IS NOT NULL AND p_placed = (p_tier IS NOT NULL) THEN
        PERFORM 1 FROM public.students WHERE id = p_student_id FOR UPDATE;
        IF EXISTS (SELECT 1 FROM public.placement_offers WHERE student_id = p_student_id
                   AND accepted_by_student IS DISTINCT FROM false) THEN
            RAISE EXCEPTION 'A pending or accepted offer controls this placement.';
        END IF;
        UPDATE public.students SET is_placed = p_placed, current_offer_tier = p_tier WHERE id = p_student_id;
    ELSE
        RAISE EXCEPTION 'Invalid placement restriction.';
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Student profile unavailable.'; END IF;
END;
$$;

CREATE FUNCTION recruvia_private.issue_placement_offer(p_application_id uuid, p_ctc numeric, p_pdf text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    applicant uuid;
    drive uuid;
    drive_tier public.job_tier;
    offer_id uuid;
    student public.students%ROWTYPE;
    letter bytea;
BEGIN
    SELECT a.student_id, a.job_id, j.tier INTO applicant, drive, drive_tier
    FROM public.applications a JOIN public.jobs j ON j.id = a.job_id
    JOIN public.recruiters r ON r.id = j.recruiter_id JOIN public.users u ON u.id = r.id
    WHERE a.id = p_application_id AND r.id = auth.uid() AND u.role = 'hr' AND u.is_active
      AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    FOR SHARE OF r, u, j;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only approved HR can issue offers for their own applicants.';
    END IF;
    SELECT s.* INTO student FROM public.students s JOIN public.users u ON u.id = s.id
    WHERE s.id = applicant AND u.role = 'student' AND u.is_active FOR UPDATE OF s;
    IF NOT FOUND OR student.is_blacklisted OR student.academic_verified_at IS NULL THEN
        RAISE EXCEPTION 'An active, unrestricted student with verified academics is required.';
    END IF;
    IF student.has_pending_offer OR student.is_placed THEN
        RAISE EXCEPTION USING ERRCODE = 'PLO01', MESSAGE = 'This student already has a pending offer or placement.';
    END IF;
    IF p_ctc IS NULL OR p_ctc NOT BETWEEN 0.01 AND 999.99 OR round(p_ctc, 2) <> p_ctc THEN
        RAISE EXCEPTION 'Enter a valid positive CTC with at most two decimal places.';
    END IF;
    IF p_pdf IS NULL OR length(p_pdf) > 6990508 THEN RAISE EXCEPTION 'A PDF of up to 5 MB is required.'; END IF;
    letter := decode(p_pdf, 'base64');
    IF octet_length(letter) > 5242880 OR substring(letter FROM 1 FOR 5) <> '%PDF-'::bytea THEN
        RAISE EXCEPTION 'A PDF of up to 5 MB is required.';
    END IF;
    UPDATE public.applications SET status = 'offered', updated_at = now()
    WHERE id = p_application_id AND student_id = applicant AND job_id = drive
      AND status::text NOT IN ('absent', 'rejected', 'offered', 'accepted', 'declined');
    IF NOT FOUND THEN RAISE EXCEPTION 'This application is no longer eligible for an offer.'; END IF;
    INSERT INTO public.placement_offers(student_id, job_id, tier, offered_ctc, accepted_by_student)
    VALUES (applicant, drive, drive_tier, p_ctc, NULL) RETURNING id INTO offer_id;
    INSERT INTO recruvia_private.offer_letters(offer_id, pdf) VALUES (offer_id, letter);
    UPDATE public.students SET has_pending_offer = true WHERE id = applicant;
    RETURN offer_id;
END;
$$;

CREATE FUNCTION recruvia_private.respond_to_placement_offer(p_offer_id uuid, p_accept boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    recipient_id uuid := auth.uid();
    offer public.placement_offers%ROWTYPE;
BEGIN
    IF p_accept IS NULL THEN RAISE EXCEPTION 'Choose Accept or Decline.'; END IF;
    PERFORM 1 FROM public.students s JOIN public.users u ON u.id = s.id
    WHERE s.id = recipient_id AND u.role = 'student' AND u.is_active FOR UPDATE OF s;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Active student account required.'; END IF;
    SELECT * INTO offer FROM public.placement_offers
    WHERE id = p_offer_id AND student_id = recipient_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Offer unavailable.'; END IF;
    IF offer.accepted_by_student = p_accept THEN RETURN; END IF;
    IF offer.accepted_by_student IS NOT NULL THEN RAISE EXCEPTION 'This decision is final.'; END IF;
    UPDATE public.students SET has_pending_offer = false, is_placed = p_accept,
        current_offer_tier = CASE WHEN p_accept THEN offer.tier END
    WHERE id = recipient_id AND has_pending_offer AND NOT is_placed;
    IF NOT FOUND THEN RAISE EXCEPTION 'This offer requires TPO review.'; END IF;
    UPDATE public.placement_offers SET accepted_by_student = p_accept WHERE id = p_offer_id;
    UPDATE public.applications SET status = (CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END)::public.application_status,
        updated_at = now()
    WHERE job_id = offer.job_id AND student_id = recipient_id AND status = 'offered';
    IF NOT FOUND THEN RAISE EXCEPTION 'The application requires TPO review.'; END IF;
END;
$$;

CREATE FUNCTION recruvia_private.read_offer_letter(p_offer_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT encode(l.pdf, 'base64') FROM recruvia_private.offer_letters l
    JOIN public.placement_offers o ON o.id = l.offer_id
    JOIN public.users u ON u.id = o.student_id
    WHERE o.id = p_offer_id AND o.student_id = auth.uid() AND u.is_active AND u.role = 'student';
$$;

CREATE FUNCTION public.set_student_restriction(p_student_id uuid, p_blacklisted boolean, p_placed boolean, p_tier public.job_tier)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.set_student_restriction(p_student_id, p_blacklisted, p_placed, p_tier); $$;
REVOKE ALL ON FUNCTION public.set_student_restriction(uuid, boolean, boolean, public.job_tier), recruvia_private.set_student_restriction(uuid, boolean, boolean, public.job_tier)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_student_restriction(uuid, boolean, boolean, public.job_tier), recruvia_private.set_student_restriction(uuid, boolean, boolean, public.job_tier)
    TO authenticated;

CREATE FUNCTION public.issue_placement_offer(p_application_id uuid, p_ctc numeric, p_pdf text)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.issue_placement_offer(p_application_id, p_ctc, p_pdf); $$;
REVOKE ALL ON FUNCTION public.issue_placement_offer(uuid, numeric, text), recruvia_private.issue_placement_offer(uuid, numeric, text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.issue_placement_offer(uuid, numeric, text), recruvia_private.issue_placement_offer(uuid, numeric, text)
    TO authenticated;

CREATE FUNCTION public.respond_to_placement_offer(p_offer_id uuid, p_accept boolean)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.respond_to_placement_offer(p_offer_id, p_accept); $$;
REVOKE ALL ON FUNCTION public.respond_to_placement_offer(uuid, boolean), recruvia_private.respond_to_placement_offer(uuid, boolean)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.respond_to_placement_offer(uuid, boolean), recruvia_private.respond_to_placement_offer(uuid, boolean)
    TO authenticated;

CREATE FUNCTION public.read_offer_letter(p_offer_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.read_offer_letter(p_offer_id); $$;
REVOKE ALL ON FUNCTION public.read_offer_letter(uuid), recruvia_private.read_offer_letter(uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_offer_letter(uuid), recruvia_private.read_offer_letter(uuid)
    TO authenticated;
