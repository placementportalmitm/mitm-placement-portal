-- A drive review belongs to a real application. The original feedback table
-- had no client access or records. Fail rather than invent values for old rows.
CREATE FUNCTION recruvia_private.valid_feedback_rounds(items jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT CASE WHEN jsonb_typeof(items) IS DISTINCT FROM 'array' THEN false ELSE
        jsonb_array_length(items) <= 8 AND NOT EXISTS (
            SELECT FROM jsonb_array_elements(items) AS r(item)
            WHERE CASE WHEN jsonb_typeof(item) <> 'object' THEN true ELSE
                item - ARRAY['name','difficulty','questions'] <> '{}'::jsonb
                OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
                OR length(item->>'name') > 80 OR item->>'name' !~ '[^[:space:]]'
                OR jsonb_typeof(item->'difficulty') IS DISTINCT FROM 'number'
                OR item->>'difficulty' !~ '^[1-5]$'
                OR jsonb_typeof(item->'questions') IS DISTINCT FROM 'string'
                OR length(item->>'questions') > 800
            END
        ) END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.valid_feedback_rounds(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION recruvia_private.valid_feedback_rounds(jsonb) TO authenticated;

ALTER TABLE public.post_drive_feedback
    ALTER COLUMN reviewer_id SET DEFAULT auth.uid(),
    ALTER COLUMN created_at SET DEFAULT now(),
    ALTER COLUMN difficulty_level SET NOT NULL,
    ALTER COLUMN experience_rating SET NOT NULL,
    ALTER COLUMN feedback_text SET NOT NULL,
    ADD CONSTRAINT feedback_summary_length CHECK (
        length(feedback_text) <= 2000 AND feedback_text ~ '[^[:space:]]'
    ),
    ADD COLUMN preparation_tips text NOT NULL DEFAULT '' CHECK (length(preparation_tips) <= 1000),
    ADD COLUMN rounds jsonb NOT NULL DEFAULT '[]' CHECK (recruvia_private.valid_feedback_rounds(rounds)),
    ADD CONSTRAINT one_review_per_application UNIQUE (reviewer_id,job_id),
    ADD CONSTRAINT feedback_application FOREIGN KEY (job_id,reviewer_id)
        REFERENCES public.applications(job_id,student_id) ON DELETE CASCADE;

CREATE INDEX feedback_drive_recent ON public.post_drive_feedback(job_id,created_at DESC,id);
CREATE INDEX feedback_recent ON public.post_drive_feedback(created_at DESC,id);

-- A rejection may occur at screening, so round notes are optional. Pending
-- offers, in-progress applications and absences do not qualify for feedback.
CREATE FUNCTION recruvia_private.can_review_drive(drive uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT FROM public.applications a JOIN public.users u ON u.id=a.student_id
        WHERE a.job_id=drive AND a.student_id=auth.uid() AND u.role='student' AND u.is_active
          AND a.status IN ('accepted','declined','rejected')
    );
$$;
REVOKE ALL ON FUNCTION recruvia_private.can_review_drive(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION recruvia_private.can_review_drive(uuid) TO authenticated;

ALTER TABLE public.post_drive_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.post_drive_feedback FROM PUBLIC, anon, authenticated;
-- Don't return reviewer IDs to the dashboard. Author, drive and submission
-- time are fixed on insert. The client cannot set author or timestamps.
GRANT SELECT (id,job_id,created_at,experience_rating,difficulty_level,feedback_text,rounds,preparation_tips),
    INSERT (job_id,experience_rating,difficulty_level,feedback_text,rounds,preparation_tips),
    UPDATE (experience_rating,difficulty_level,feedback_text,rounds,preparation_tips)
    ON public.post_drive_feedback TO authenticated;

CREATE POLICY "Author and approved TPOs can read feedback" ON public.post_drive_feedback
FOR SELECT TO authenticated USING (
    (SELECT public.is_approved_tpo()) OR (
        reviewer_id=(SELECT auth.uid()) AND EXISTS (
            SELECT FROM public.users WHERE id=(SELECT auth.uid()) AND role='student' AND is_active
        )
    )
);
CREATE POLICY "Applicants can review a final result" ON public.post_drive_feedback
FOR INSERT TO authenticated WITH CHECK (
    reviewer_id=(SELECT auth.uid()) AND recruvia_private.can_review_drive(job_id)
);
CREATE POLICY "Applicants can revise their own final review" ON public.post_drive_feedback
FOR UPDATE TO authenticated USING (
    reviewer_id=(SELECT auth.uid()) AND recruvia_private.can_review_drive(job_id)
);
