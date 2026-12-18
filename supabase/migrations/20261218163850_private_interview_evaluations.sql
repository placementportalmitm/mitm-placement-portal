-- Feedback is never a student-facing interview note, application event, or
-- browser notification. No private data is added to the Realtime publication.
CREATE TABLE recruvia_private.interview_evaluations (
    application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
    recruiter_id uuid NOT NULL REFERENCES public.recruiters(id) ON DELETE CASCADE,
    round_name text NOT NULL CHECK (length(round_name) BETWEEN 1 AND 80),
    round_key text GENERATED ALWAYS AS (lower(round_name)) STORED,
    technical smallint NOT NULL CHECK (technical BETWEEN 1 AND 5),
    communication smallint NOT NULL CHECK (communication BETWEEN 1 AND 5),
    recommendation text NOT NULL CHECK (recommendation IN ('advance','hold','do_not_advance')),
    feedback text NOT NULL DEFAULT '' CHECK (length(feedback)<=2000),
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (application_id,round_key)
);
CREATE INDEX interview_evaluation_recruiter ON recruvia_private.interview_evaluations(recruiter_id);
ALTER TABLE recruvia_private.interview_evaluations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.interview_evaluations FROM PUBLIC, anon, authenticated, service_role;

-- Only the drive's currently approved recruiter can review saved rounds.
-- Round names survive when a stage transition clears an appointment.
CREATE FUNCTION recruvia_private.read_interview_evaluations(p_application_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    reviewer uuid := auth.uid();
    cancelled boolean;
BEGIN
    SELECT j.cancelled_at IS NOT NULL INTO cancelled
    FROM public.applications a JOIN public.jobs j ON a.job_id=j.id
    WHERE a.id=p_application_id AND j.recruiter_id=reviewer
      AND recruvia_private.approved_drive_owner(j.id);
    IF NOT FOUND THEN
        RAISE insufficient_privilege USING MESSAGE='Only the approved recruiter for this drive can access evaluations.';
    END IF;
    RETURN jsonb_build_object(
        'read_only', cancelled,
        'rounds', coalesce((
            SELECT jsonb_agg(r.name ORDER BY r.latest DESC) FROM (
                SELECT e.interview_round AS name,max(e.id) AS latest
                FROM public.application_events e
                WHERE e.application_id=p_application_id AND nullif(btrim(e.interview_round),'') IS NOT NULL
                GROUP BY e.interview_round
            ) r
        ),'[]'::jsonb),
        'evaluations', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'round_name',v.round_name,'technical',v.technical,'communication',v.communication,
                'recommendation',v.recommendation,'feedback',v.feedback,'revision',v.revision,
                'created_at',v.created_at,'updated_at',v.updated_at
            ) ORDER BY v.created_at DESC,v.round_key)
            FROM recruvia_private.interview_evaluations v
            WHERE v.application_id=p_application_id AND v.recruiter_id=reviewer
        ),'[]'::jsonb)
    );
END;
$$;

-- Zero creates a named round. A positive revision edits just that round.
-- A duplicate or stale form never silently overwrites a recommendation.
CREATE FUNCTION recruvia_private.save_interview_evaluation(
    p_application_id uuid, p_round text, p_technical numeric, p_communication numeric,
    p_recommendation text, p_feedback text, p_revision integer
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    reviewer uuid := auth.uid();
    name text := btrim(regexp_replace(p_round,'[[:space:]]+',' ','g'));
    notes text := btrim(coalesce(p_feedback,''));
    result integer;
BEGIN
    -- Serialize with changes to drive ownership, approval and cancellation.
    PERFORM 1 FROM public.applications a JOIN public.jobs j ON j.id=a.job_id
    JOIN public.recruiters r ON r.id=j.recruiter_id JOIN public.users u ON u.id=r.id
    WHERE a.id=p_application_id AND r.id=reviewer AND u.is_active AND u.role='hr'
      AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND j.cancelled_at IS NULL
    FOR SHARE OF j,r,u;
    IF NOT FOUND THEN
        RAISE insufficient_privilege USING MESSAGE='Only the approved recruiter for a non-cancelled drive can save evaluations.';
    END IF;
    IF name IS NULL OR length(name) NOT BETWEEN 1 AND 80 OR length(notes)>2000
       OR p_technical IS NULL OR p_technical NOT IN (1,2,3,4,5)
       OR p_communication IS NULL OR p_communication NOT IN (1,2,3,4,5)
       OR p_recommendation IS NULL OR p_recommendation NOT IN ('advance','hold','do_not_advance')
       OR p_revision IS NULL OR p_revision<0 THEN
        RAISE invalid_parameter_value USING MESSAGE='Check the round name, both ratings, recommendation and feedback length.';
    END IF;

    IF p_revision=0 THEN
        INSERT INTO recruvia_private.interview_evaluations
            (application_id,recruiter_id,round_name,technical,communication,recommendation,feedback)
        VALUES (p_application_id,reviewer,name,p_technical,p_communication,p_recommendation,notes)
        ON CONFLICT (application_id,round_key) DO NOTHING RETURNING revision INTO result;
    ELSE
        UPDATE recruvia_private.interview_evaluations
        SET technical=p_technical,communication=p_communication,recommendation=p_recommendation,
            feedback=notes,updated_at=clock_timestamp(),revision=revision+1
        WHERE application_id=p_application_id AND round_key=lower(name)
          AND recruiter_id=reviewer AND revision=p_revision
        RETURNING revision INTO result;
    END IF;
    IF result IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='PEV01', MESSAGE='This round was already saved or has changed. Review the latest evaluation.';
    END IF;
    RETURN result;
END;
$$;

CREATE FUNCTION public.read_interview_evaluations(p_application_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.read_interview_evaluations(p_application_id); $$;
CREATE FUNCTION public.save_interview_evaluation(
    p_application_id uuid, p_round text, p_technical numeric, p_communication numeric,
    p_recommendation text, p_feedback text, p_revision integer
) RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.save_interview_evaluation(
    p_application_id,p_round,p_technical,p_communication,p_recommendation,p_feedback,p_revision
); $$;

REVOKE ALL ON FUNCTION public.read_interview_evaluations(uuid),recruvia_private.read_interview_evaluations(uuid),
    public.save_interview_evaluation(uuid,text,numeric,numeric,text,text,integer),
    recruvia_private.save_interview_evaluation(uuid,text,numeric,numeric,text,text,integer)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.read_interview_evaluations(uuid),recruvia_private.read_interview_evaluations(uuid),
    public.save_interview_evaluation(uuid,text,numeric,numeric,text,text,integer),
    recruvia_private.save_interview_evaluation(uuid,text,numeric,numeric,text,text,integer)
    TO authenticated;
NOTIFY pgrst, 'reload schema';
