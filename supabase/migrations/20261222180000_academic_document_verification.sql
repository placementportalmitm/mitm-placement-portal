-- A private audit per TPO decision. No PDF bytes, links or OCR transcripts.
CREATE TABLE recruvia_private.marks_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    officer_id uuid NOT NULL,
    reviewed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    verified boolean NOT NULL,
    results jsonb NOT NULL,
    note text CHECK (length(note) BETWEEN 1 AND 500)
);
CREATE INDEX marks_reviews_by_student ON recruvia_private.marks_reviews(student_id, reviewed_at DESC);
ALTER TABLE recruvia_private.marks_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.marks_reviews FROM PUBLIC, anon, authenticated, service_role;

-- Existing approvals stay valid until the reviewed record changes. No client write grant.
ALTER TABLE public.students ADD COLUMN marks_review_id uuid;
REVOKE INSERT (marks_review_id), UPDATE (marks_review_id) ON public.students FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.guard_student_academic_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.marks_review_id IS NOT NULL OR NEW.academic_verified_at IS NOT NULL OR NEW.academic_verified_by IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'New student profiles must be reviewed before approval.';
        END IF;
        RETURN NEW;
    END IF;

    IF (NEW.id, NEW.usn, NEW.cgpa, NEW.active_backlogs, NEW.tenth_percentage, NEW.twelfth_percentage,
        NEW.tenth_marks_url, NEW.twelfth_marks_url, NEW.degree_marks_url, public.academic_review_branch(NEW.branch, NEW.department))
        IS DISTINCT FROM
       (OLD.id, OLD.usn, OLD.cgpa, OLD.active_backlogs, OLD.tenth_percentage, OLD.twelfth_percentage,
        OLD.tenth_marks_url, OLD.twelfth_marks_url, OLD.degree_marks_url, public.academic_review_branch(OLD.branch, OLD.department)) THEN
        NEW.marks_review_id := NULL;
        NEW.academic_verified_at := NULL;
        NEW.academic_verified_by := NULL;
    ELSIF (NEW.marks_review_id, NEW.academic_verified_at, NEW.academic_verified_by) IS DISTINCT FROM
          (OLD.marks_review_id, OLD.academic_verified_at, OLD.academic_verified_by) THEN
        IF NOT public.is_approved_tpo() THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only an approved TPO can verify academic records.';
        END IF;
        IF OLD.marks_review_id IS NOT NULL AND NEW.marks_review_id IS NOT DISTINCT FROM OLD.marks_review_id THEN
            RAISE EXCEPTION USING ERRCODE = 'PJV03', MESSAGE = 'Reopen the marks cards and review the current record.';
        END IF;
        IF NEW.marks_review_id IS DISTINCT FROM OLD.marks_review_id AND NEW.academic_verified_at IS NULL THEN
            NEW.academic_verified_by := NULL;
            RETURN NEW;
        END IF;
        IF NEW.cgpa IS NULL OR NEW.cgpa NOT BETWEEN 0 AND 10
           OR NEW.active_backlogs IS NULL OR NEW.active_backlogs < 0
           OR nullif(btrim(NEW.usn), '') IS NULL OR public.academic_review_branch(NEW.branch, NEW.department) IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'The student academic record is incomplete.';
        END IF;
        NEW.academic_verified_by := auth.uid();
        NEW.academic_verified_at := statement_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION recruvia_private.review_marks_cards(
    p_student_id uuid, p_snapshot jsonb, p_readings jsonb, p_verify boolean, p_note text
) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    s public.students%ROWTYPE;
    card record;
    reading jsonb;
    actual numeric;
    source text;
    status text;
    report jsonb := '{}';
    reason text := nullif(btrim(p_note, E' \t\n\r'), '');
    needs_reason boolean := false;
    review_id uuid;
    approved_at timestamptz;
BEGIN
    IF NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only approved TPOs can review marks cards.';
    END IF;
    SELECT st.* INTO s FROM public.students st
    JOIN public.users u ON st.id=u.id AND u.role='student' AND u.is_active
    WHERE st.id=p_student_id FOR UPDATE OF st;
    IF NOT FOUND OR p_snapshot IS DISTINCT FROM jsonb_build_object(
        'usn', s.usn, 'branch', public.academic_review_branch(s.branch,s.department), 'backlogs', s.active_backlogs,
        'tenth', s.tenth_percentage, 'twelfth', s.twelfth_percentage, 'degree', s.cgpa,
        'tenthFile', s.tenth_marks_url, 'twelfthFile', s.twelfth_marks_url, 'degreeFile', s.degree_marks_url,
        'reviewId', s.marks_review_id, 'verifiedAt', s.academic_verified_at
    ) THEN
        RAISE EXCEPTION USING ERRCODE = 'PJV03', MESSAGE = 'This record changed. Reopen the marks cards before reviewing.';
    END IF;
    IF p_verify IS NULL OR length(reason)>500 THEN
        RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'Choose a decision and keep the note within 500 characters.';
    END IF;
    FOR card IN SELECT * FROM (VALUES
        ('tenth',s.tenth_percentage,s.tenth_marks_url,100),
        ('twelfth',s.twelfth_percentage,s.twelfth_marks_url,100),
        ('degree',s.cgpa,s.degree_marks_url,10)
    ) AS c(kind,declared,path,maximum)
    LOOP
        reading := p_readings -> card.kind;
        source := reading ->> 'method';
        IF source IS NULL OR source NOT IN ('ocr','text','manual','missing')
           OR (source='missing') IS DISTINCT FROM (card.path IS NULL)
           OR jsonb_typeof(reading -> 'value') IS DISTINCT FROM
               (CASE WHEN source IN ('ocr','text') THEN 'number' ELSE 'null' END) THEN
            RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'Invalid marks card reading.';
        END IF;
        actual := (reading ->> 'value')::numeric;
        IF actual NOT BETWEEN 0 AND card.maximum OR actual <> round(actual,2) THEN
            RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'Invalid extracted mark.';
        END IF;
        IF card.path IS NULL OR card.declared IS NULL OR card.declared NOT BETWEEN 0 AND card.maximum THEN
            IF p_verify THEN
                RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'All three marks cards and profile marks are required.';
            END IF;
            status := 'missing';
        ELSIF actual IS NULL THEN status := 'manual';
        ELSIF actual <> round(card.declared,2) THEN status := 'mismatch';
        ELSE status := 'match';
        END IF;
        needs_reason := needs_reason OR status <> 'match';
        report := report || jsonb_build_object(card.kind, jsonb_build_object(
            'profile',card.declared,'value',actual,'method',source,'status',status));
    END LOOP;
    IF (NOT p_verify OR needs_reason) AND coalesce(length(reason),0) < 8 THEN
        RAISE EXCEPTION USING ERRCODE = 'PJV02', MESSAGE = 'Explain the correction or manual check in at least 8 characters.';
    END IF;
    INSERT INTO recruvia_private.marks_reviews(student_id,officer_id,verified,results,note)
    VALUES(s.id,auth.uid(),p_verify,report,reason) RETURNING id INTO review_id;
    UPDATE public.students SET marks_review_id=review_id,
        academic_verified_at=CASE WHEN p_verify THEN statement_timestamp() END,
        academic_verified_by=CASE WHEN p_verify THEN auth.uid() END
    WHERE id=s.id RETURNING academic_verified_at INTO approved_at;
    RETURN approved_at;
END;
$$;

CREATE FUNCTION public.review_marks_cards(
    p_student_id uuid, p_snapshot jsonb, p_readings jsonb, p_verify boolean, p_note text
) RETURNS timestamptz LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.review_marks_cards($1,$2,$3,$4,$5); $$;

-- Students only see their own correction request. Manual-approval notes stay private.
CREATE FUNCTION recruvia_private.current_marks_review(p_student_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT CASE WHEN public.is_approved_tpo() THEN
        jsonb_build_object('verified',r.verified,'date',r.reviewed_at,'results',r.results,'note',r.note)
    WHEN s.id=auth.uid() AND NOT r.verified AND EXISTS (
        SELECT 1 FROM public.users u WHERE u.id=s.id AND u.role='student' AND u.is_active
    ) THEN jsonb_build_object('note',r.note) END
    FROM public.students s JOIN recruvia_private.marks_reviews r ON r.id=s.marks_review_id AND r.student_id=s.id
    WHERE s.id=p_student_id;
$$;

CREATE FUNCTION public.current_marks_review(p_student_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.current_marks_review($1); $$;

REVOKE ALL ON FUNCTION recruvia_private.review_marks_cards(uuid,jsonb,jsonb,boolean,text),
    public.review_marks_cards(uuid,jsonb,jsonb,boolean,text), recruvia_private.current_marks_review(uuid),
    public.current_marks_review(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.review_marks_cards(uuid,jsonb,jsonb,boolean,text),
    public.review_marks_cards(uuid,jsonb,jsonb,boolean,text), recruvia_private.current_marks_review(uuid),
    public.current_marks_review(uuid) TO authenticated;
