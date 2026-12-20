-- Graduation is assigned explicitly. Registration date, semester and USN do
-- not reliably identify a graduating class (transfers, breaks and backlogs).
ALTER TABLE public.students ADD COLUMN graduation_year integer
    CHECK (graduation_year BETWEEN 1900 AND 2200);
REVOKE INSERT (graduation_year), UPDATE (graduation_year) ON public.students FROM PUBLIC,anon,authenticated;
CREATE INDEX students_graduation_year ON public.students(graduation_year);

CREATE FUNCTION recruvia_private.set_graduation_year(p_students jsonb,p_year integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    expected integer;
    matched integer;
BEGIN
    PERFORM FROM public.users WHERE id=auth.uid() AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Only approved TPOs can assign graduation years.'; END IF;
    IF jsonb_typeof(p_students) IS DISTINCT FROM 'array' OR p_year NOT BETWEEN 1900 AND 2200 THEN
        RAISE invalid_parameter_value USING MESSAGE='Use a four-digit graduation year or clear the assignment.';
    END IF;
    expected:=jsonb_array_length(p_students);
    IF expected NOT BETWEEN 1 AND 500 OR expected<>(SELECT count(DISTINCT x.id)
        FROM jsonb_to_recordset(p_students) x(id uuid)) OR EXISTS(
        SELECT FROM jsonb_array_elements(p_students) e WHERE NOT e ?& ARRAY['id','usn','year']) THEN
        RAISE invalid_parameter_value USING MESSAGE='Select between 1 and 500 distinct students.';
    END IF;

    -- Reject the whole edit if another officer changed a year after review.
    PERFORM s.id FROM public.students s JOIN jsonb_to_recordset(p_students) x(id uuid,usn text,year integer) ON x.id=s.id
        WHERE s.usn IS NOT DISTINCT FROM x.usn AND s.graduation_year IS NOT DISTINCT FROM x.year
        ORDER BY s.id FOR UPDATE OF s;
    GET DIAGNOSTICS matched=ROW_COUNT;
    IF matched<>expected THEN
        RAISE EXCEPTION USING ERRCODE='PBY01',MESSAGE='A student record changed. Reload the directory before saving.';
    END IF;
    UPDATE public.students s SET graduation_year=p_year
    FROM jsonb_to_recordset(p_students) x(id uuid) WHERE s.id=x.id;
    RETURN matched;
END;
$$;
CREATE FUNCTION public.set_graduation_year(p_students jsonb,p_year integer)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.set_graduation_year(p_students,p_year); $$;

-- A single consistent snapshot for the preview and both file types. No auth
-- identifiers, document URLs, contact information, or disciplinary notes.
-- NULL year = all batches. Zero selects only students awaiting assignment.
CREATE FUNCTION recruvia_private.tpo_placement_report(p_year integer,p_branch text,p_company text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    checked timestamptz:=statement_timestamp();
    report jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN
        RAISE insufficient_privilege USING MESSAGE='Only active approved TPOs can generate placement reports.';
    END IF;
    IF (p_year<>0 AND p_year NOT BETWEEN 1900 AND 2200) OR btrim(p_branch)='' OR btrim(p_company)='' THEN
        RAISE invalid_parameter_value USING MESSAGE='Check the report filters.';
    END IF;
    WITH directory AS MATERIALIZED (
        SELECT s.id,s.usn,s.full_name AS name,s.graduation_year AS year,
            coalesce(public.academic_review_branch(s.branch,s.department),'Unspecified') AS branch,
            s.is_placed IS TRUE AS marked
        FROM public.students s
    ), cohort AS MATERIALIZED (
        SELECT * FROM directory WHERE (p_year IS NULL OR coalesce(year,0)=p_year)
          AND (p_branch IS NULL OR lower(branch)=lower(p_branch))
    ), drives AS MATERIALIZED (
        SELECT j.id,j.title,coalesce(nullif(btrim(regexp_replace(r.company_name,'[[:space:]]+',' ','g')),''),'Unspecified') AS company
        FROM public.jobs j LEFT JOIN public.recruiters r ON r.id=j.recruiter_id
    ), offers AS MATERIALIZED (
        SELECT o.student_id,o.issued_at,o.offered_ctc AS ctc,d.title,
            coalesce(nullif(btrim(regexp_replace(o.company_at_issue,'[[:space:]]+',' ','g')),''),d.company) AS company,
            CASE WHEN o.accepted_by_student IS TRUE THEN 'accepted'
                 WHEN o.accepted_by_student IS FALSE THEN 'declined'
                 WHEN o.expired_at IS NOT NULL OR o.expires_at<=checked THEN 'expired' ELSE 'pending' END AS outcome
        FROM public.placement_offers o JOIN drives d ON d.id=o.job_id
    ), applications AS (
        SELECT a.student_id,count(*) AS n FROM public.applications a JOIN drives d ON d.id=a.job_id
        WHERE p_company IS NULL OR lower(d.company)=lower(p_company) GROUP BY a.student_id
    ), scoped AS MATERIALIZED (
        SELECT o.* FROM offers o JOIN cohort s ON s.id=o.student_id
        WHERE p_company IS NULL OR lower(o.company)=lower(p_company)
    ), accepted AS (
        SELECT * FROM offers WHERE outcome='accepted'
    ), participants AS MATERIALIZED (
        SELECT s.usn,s.name,s.branch,s.year,coalesce(a.n,0) AS applications,
            CASE WHEN o.student_id IS NOT NULL AND (p_company IS NULL OR lower(o.company)=lower(p_company)) THEN 'accepted'
                 WHEN o.student_id IS NOT NULL THEN 'elsewhere'
                 WHEN s.marked AND p_company IS NULL THEN 'manual'
                 WHEN s.marked THEN 'unattributed' ELSE 'unplaced' END AS result,
            CASE WHEN p_company IS NULL OR lower(o.company)=lower(p_company) THEN o.company END AS company,
            CASE WHEN p_company IS NULL OR lower(o.company)=lower(p_company) THEN o.title END AS title,
            CASE WHEN p_company IS NULL OR lower(o.company)=lower(p_company) THEN o.ctc END AS ctc
        FROM cohort s LEFT JOIN applications a ON a.student_id=s.id LEFT JOIN accepted o ON o.student_id=s.id
        WHERE p_company IS NULL OR a.n>0 OR EXISTS(SELECT FROM scoped f WHERE f.student_id=s.id)
    ), company_names AS (
        SELECT min(company) AS label FROM (SELECT company FROM drives UNION ALL SELECT company FROM offers) c
        GROUP BY lower(company)
    ), branch_names AS (
        SELECT min(branch) AS label FROM directory GROUP BY lower(branch)
    )
    SELECT jsonb_build_object(
        'checked_at',checked,
        'year',p_year,'branch',p_branch,'company',p_company,
        'years',coalesce((SELECT jsonb_agg(DISTINCT year ORDER BY year DESC) FROM directory WHERE year IS NOT NULL),'[]'::jsonb),
        'unassigned',(SELECT count(*) FROM directory WHERE year IS NULL),
        'branches',coalesce((SELECT jsonb_agg(label ORDER BY label) FROM branch_names),'[]'::jsonb),
        'companies',coalesce((SELECT jsonb_agg(label ORDER BY label) FROM company_names),'[]'::jsonb),
        'student_count',(SELECT count(*) FROM participants),
        'offer_count',(SELECT count(*) FROM scoped),
        'students',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.branch,p.usn,p.name) FROM participants p),'[]'::jsonb),
        'offers',coalesce((SELECT jsonb_agg(jsonb_build_object(
            'usn',s.usn,'name',s.name,'branch',s.branch,'year',s.year,'company',o.company,
            'title',o.title,'ctc',o.ctc,'outcome',o.outcome,'issued_at',o.issued_at
        ) ORDER BY o.issued_at DESC,s.usn,o.company) FROM scoped o JOIN cohort s ON s.id=o.student_id),'[]'::jsonb)
    ) INTO report;
    RETURN report;
END;
$$;
CREATE FUNCTION public.tpo_placement_report(p_year integer,p_branch text,p_company text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.tpo_placement_report(p_year,p_branch,p_company); $$;
REVOKE ALL ON FUNCTION public.tpo_placement_report(integer,text,text),recruvia_private.tpo_placement_report(integer,text,text),
    public.set_graduation_year(jsonb,integer),recruvia_private.set_graduation_year(jsonb,integer)
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.tpo_placement_report(integer,text,text),recruvia_private.tpo_placement_report(integer,text,text),
    public.set_graduation_year(jsonb,integer),recruvia_private.set_graduation_year(jsonb,integer)
    TO authenticated;
NOTIFY pgrst,'reload schema';
