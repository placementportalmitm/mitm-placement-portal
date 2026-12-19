-- A single read-only snapshot for the TPO dashboard and workbook. No student
-- identifiers, documents or applicant-level records leave this function.
CREATE FUNCTION recruvia_private.tpo_placement_analytics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    checked timestamptz := statement_timestamp();
    report jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Only active, approved TPOs can view placement analytics.';
    END IF;

    WITH drives AS MATERIALIZED (
        SELECT j.id, coalesce(nullif(btrim(regexp_replace(r.company_name,'[[:space:]]+',' ','g')),''),'Unspecified') AS company
        FROM public.jobs j LEFT JOIN public.recruiters r ON r.id=j.recruiter_id
    ), offers AS MATERIALIZED (
        SELECT o.student_id, o.job_id, o.offered_ctc AS ctc,
            date_trunc('month',o.issued_at AT TIME ZONE 'Asia/Kolkata') AS month,
            CASE o.tier::text WHEN 'dream' THEN 'Dream' WHEN 'mass_recruitment' THEN 'Mass'
                WHEN 'non_dream' THEN 'Non-dream' ELSE coalesce(o.tier::text,'Unspecified') END AS tier,
            CASE WHEN o.accepted_by_student THEN 'accepted'
                 WHEN o.accepted_by_student IS FALSE THEN 'declined'
                 WHEN o.expired_at IS NOT NULL OR o.expires_at<=checked THEN 'expired'
                 ELSE 'pending' END AS outcome
        FROM public.placement_offers o
    ), accepted AS (
        -- One accepted offer per student, also protected by one_live_offer_per_student.
        SELECT student_id, ctc FROM offers WHERE outcome='accepted'
    ), directory AS (
        SELECT coalesce(public.academic_review_branch(s.branch,s.department),'Unspecified') AS branch,
            s.is_placed IS TRUE OR a.student_id IS NOT NULL AS placed, a.ctc,
            s.is_placed IS TRUE AND a.student_id IS NULL AS manual
        FROM public.students s LEFT JOIN accepted a ON a.student_id=s.id
    ), placement AS (
        SELECT CASE WHEN grouping(lower(branch))=0 THEN min(branch) END AS label,
            count(*) AS students, count(*) FILTER (WHERE placed) AS placed,
            count(*) FILTER (WHERE manual) AS manual, count(ctc) AS salaries,
            max(ctc) AS highest, min(ctc) AS lowest, round(avg(ctc),2) AS average,
            round((percentile_cont(0.5) WITHIN GROUP (ORDER BY ctc))::numeric,2) AS median
        FROM directory GROUP BY GROUPING SETS ((),(lower(branch)))
    ), companies AS (
        -- Aggregate applications separately so one drive with many applicants
        -- cannot multiply an offer or weight its salary more than once.
        SELECT min(d.company) AS label, count(DISTINCT d.id) AS drives, count(a.id) AS applications,
            count(DISTINCT a.student_id) AS applicants
        FROM drives d LEFT JOIN public.applications a ON a.job_id=d.id
        GROUP BY lower(d.company)
    ), outcomes AS (
        SELECT CASE WHEN grouping(lower(d.company))=0 THEN lower(d.company) END AS company,
            o.tier, o.month, grouping(lower(d.company),o.tier,o.month) AS bucket,
            count(*) AS issued, count(*) FILTER (WHERE outcome='accepted') AS accepted,
            count(*) FILTER (WHERE outcome='declined') AS declined,
            count(*) FILTER (WHERE outcome='pending') AS pending,
            count(*) FILTER (WHERE outcome='expired') AS expired,
            round(avg(ctc) FILTER (WHERE outcome='accepted'),2) AS average,
            max(ctc) FILTER (WHERE outcome='accepted') AS highest
        FROM offers o LEFT JOIN drives d ON d.id=o.job_id
        GROUP BY GROUPING SETS ((),(lower(d.company)),(o.tier),(o.month))
    ), by_company AS (
        SELECT c.*, coalesce(o.issued,0) AS issued, coalesce(o.accepted,0) AS accepted,
            coalesce(o.declined,0) AS declined, coalesce(o.pending,0) AS pending, coalesce(o.expired,0) AS expired,
            o.average, o.highest
        FROM companies c LEFT JOIN outcomes o ON o.bucket=3 AND o.company=lower(c.label)
    ), by_month AS (
        SELECT to_char(m,'YYYY-MM') AS label, coalesce(o.issued,0) AS issued, coalesce(o.accepted,0) AS accepted,
            coalesce(o.declined,0) AS declined, coalesce(o.pending,0) AS pending, coalesce(o.expired,0) AS expired
        FROM generate_series((SELECT min(month) FROM offers),
            greatest((SELECT max(month) FROM offers),date_trunc('month',checked AT TIME ZONE 'Asia/Kolkata')),interval '1 month') m
        LEFT JOIN outcomes o ON o.bucket=6 AND o.month=m
    ), by_tier AS (
        SELECT t.label, coalesce(o.issued,0) AS issued, coalesce(o.accepted,0) AS accepted,
            coalesce(o.declined,0) AS declined, coalesce(o.pending,0) AS pending, coalesce(o.expired,0) AS expired
        FROM (SELECT unnest(ARRAY['Mass','Core','Dream','Super Dream']) AS label UNION SELECT tier FROM offers) t
        LEFT JOIN outcomes o ON o.bucket=5 AND o.tier=t.label
    )
    SELECT jsonb_build_object(
        'checked_at', checked,
        'summary', (SELECT to_jsonb(p)-'label' FROM placement p WHERE label IS NULL),
        'branches', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY placed DESC, label) FROM placement p WHERE label IS NOT NULL),'[]'::jsonb),
        'companies', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY accepted DESC,issued DESC,label) FROM by_company c),'[]'::jsonb),
        'offers', (SELECT to_jsonb(o)-ARRAY['bucket','tier','month','company','average','highest'] FROM outcomes o WHERE bucket=7),
        'months', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY label) FROM by_month m),'[]'::jsonb),
        'tiers', (SELECT jsonb_agg(to_jsonb(t) ORDER BY array_position(ARRAY['Mass','Core','Dream','Super Dream'],label),label) FROM by_tier t)
    ) INTO report;
    RETURN report;
END;
$$;

CREATE FUNCTION public.tpo_placement_analytics()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.tpo_placement_analytics(); $$;
REVOKE ALL ON FUNCTION public.tpo_placement_analytics(), recruvia_private.tpo_placement_analytics()
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.tpo_placement_analytics(), recruvia_private.tpo_placement_analytics()
    TO authenticated;
