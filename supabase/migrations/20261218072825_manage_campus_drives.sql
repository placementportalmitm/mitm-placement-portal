-- Commit the new enum value before using it in policies or triggers.
ALTER TYPE public.application_status ADD VALUE 'drive_cancelled';

ALTER TABLE public.jobs
    ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    ADD COLUMN cancelled_at timestamptz,
    ADD COLUMN cancellation_reason text,
    ADD CONSTRAINT cancelled_drive_state CHECK (
        (cancelled_at IS NULL AND cancellation_reason IS NULL) OR
        (cancelled_at IS NOT NULL AND is_active IS FALSE AND cancellation_reason IS NOT NULL
            AND length(btrim(cancellation_reason)) BETWEEN 1 AND 500)
    );

-- Only the management function can set the new lifecycle fields.
REVOKE INSERT ON public.jobs FROM authenticated;
GRANT INSERT (id, recruiter_id, title, description, location, ctc_lpa, tier, min_cgpa,
    max_backlogs_allowed, allowed_departments, requirement_embedding, deadline, is_active,
    created_at, required_skills) ON public.jobs TO authenticated;

-- Keep a readable snapshot even when a withdrawn drive is no longer listed.
ALTER TABLE public.student_notifications
    DROP CONSTRAINT student_notifications_kind_check,
    ADD CONSTRAINT student_notifications_kind_check CHECK (kind IN
        ('drive','deadline','shortlist','interview','offer','stage','drive_update')),
    ADD COLUMN drive_label text,
    ADD COLUMN drive_summary text,
    ADD COLUMN drive_revision integer,
    ADD COLUMN drive_deadline timestamptz;
CREATE UNIQUE INDEX student_drive_change_once ON public.student_notifications(student_id,job_id,drive_revision)
    WHERE drive_revision IS NOT NULL;
NOTIFY pgrst, 'reload schema';
