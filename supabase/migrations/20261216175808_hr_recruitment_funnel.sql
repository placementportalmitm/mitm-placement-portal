-- Only students can read individual timeline rows. Aggregate in a private
-- function so HR never receives interview notes or other students' histories.
CREATE FUNCTION recruvia_private.hr_recruitment_funnel(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    recruiter uuid := auth.uid();
BEGIN
    IF NOT EXISTS (
        SELECT FROM public.users u JOIN public.recruiters r ON r.id=u.id
        WHERE u.id=recruiter AND u.role='hr' AND u.is_active
          AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL
    ) OR (p_job_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.jobs WHERE id=p_job_id AND recruiter_id=recruiter
    )) THEN
        RAISE insufficient_privilege USING MESSAGE='Only approved recruiters can view their own drive analytics.';
    END IF;

    RETURN (
        WITH cohort AS MATERIALIZED (
            SELECT a.id,a.student_id,a.status::text AS stage,
                coalesce(nullif(btrim(s.branch),''),nullif(btrim(s.department),''),'Not recorded') AS branch,
                CASE WHEN a.match_score IS NULL THEN 'unscored'
                     WHEN a.match_score >= 90 THEN 'from90'
                     WHEN a.match_score >= 75 THEN 'from75'
                     WHEN a.match_score >= 60 THEN 'from60'
                     WHEN a.match_score >= 40 THEN 'from40'
                     ELSE 'under40' END AS score_band,
                o.id AS offer_id,o.accepted_by_student AS decision
            FROM public.jobs j JOIN public.applications a ON a.job_id=j.id
            LEFT JOIN public.students s ON s.id=a.student_id
            LEFT JOIN public.placement_offers o ON o.job_id=a.job_id AND o.student_id=a.student_id
            WHERE j.recruiter_id=recruiter AND (p_job_id IS NULL OR j.id=p_job_id)
        ),
        -- An application always reached submission. Do not infer skipped
        -- rounds from later outcomes, including legacy tracking snapshots.
        visits AS (
            SELECT application_id,stage,min(seq) AS first_seen,max(seq) AS last_seen
            FROM (
                SELECT id AS application_id,'applied' AS stage,0::bigint AS seq FROM cohort
                UNION ALL
                SELECT e.application_id,e.status::text,e.id
                FROM public.application_events e JOIN cohort c ON c.id=e.application_id
            ) events
            GROUP BY application_id,stage
        ),
        steps(stage,prior) AS (VALUES
            ('applied',NULL),('shortlisted','applied'),('aptitude_cleared','shortlisted'),
            ('interviewing','aptitude_cleared'),('technical_cleared','interviewing'),
            ('hr_cleared','technical_cleared'),('offered','hr_cleared'),('accepted','offered')
        ),
        progression AS (
            SELECT step.stage,step.prior,count(v.application_id) AS reached,
                   count(prev.application_id) AS converted
            FROM steps step LEFT JOIN visits v ON v.stage=step.stage
            LEFT JOIN visits prev ON prev.application_id=v.application_id
                AND prev.stage=step.prior AND prev.first_seen < v.last_seen
            GROUP BY step.stage,step.prior
        ),
        branches AS (
            SELECT min(branch) AS label,count(*) AS n FROM cohort GROUP BY lower(branch)
        )
        SELECT jsonb_build_object(
            'total',count(*),'students',count(DISTINCT student_id),
            'progression',(SELECT jsonb_object_agg(stage,jsonb_build_object(
                'reached',reached,'converted',converted,'prior',prior)) FROM progression),
            'current',coalesce((SELECT jsonb_object_agg(stage,n) FROM (
                SELECT stage,count(*) AS n FROM cohort GROUP BY stage
            ) x),'{}'::jsonb),
            'branches',coalesce((SELECT jsonb_agg(jsonb_build_object('label',label,'count',n)
                ORDER BY n DESC,label) FROM branches),'[]'::jsonb),
            'scores',coalesce((SELECT jsonb_object_agg(score_band,n) FROM (
                SELECT score_band,count(*) AS n FROM cohort GROUP BY score_band
            ) x),'{}'::jsonb),
            'offers',jsonb_build_object(
                'accepted',count(*) FILTER (WHERE decision IS TRUE),
                'declined',count(*) FILTER (WHERE decision IS FALSE),
                'pending',count(offer_id) FILTER (WHERE decision IS NULL)
            )
        ) FROM cohort
    );
END;
$$;

CREATE FUNCTION public.hr_recruitment_funnel(p_job_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.hr_recruitment_funnel(p_job_id); $$;

REVOKE ALL ON FUNCTION public.hr_recruitment_funnel(uuid),recruvia_private.hr_recruitment_funnel(uuid)
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hr_recruitment_funnel(uuid),recruvia_private.hr_recruitment_funnel(uuid)
    TO authenticated;
NOTIFY pgrst, 'reload schema';
