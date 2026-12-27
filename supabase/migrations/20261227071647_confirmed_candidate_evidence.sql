-- A student can share selected, self-reported evidence with one recruiter for one application.
-- No backfill, PDF text dump, review feedback or private project evaluations.
CREATE TABLE recruvia_private.application_evidence (
    application_id uuid PRIMARY KEY REFERENCES public.applications(id) ON DELETE CASCADE,
    recipient uuid NOT NULL REFERENCES public.recruiters(id) ON DELETE CASCADE,
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    confirmed_at timestamptz NOT NULL DEFAULT now(),
    resume_labels text[] NOT NULL,
    project_labels text[] NOT NULL,
    embedding extensions.vector(3072),
    CHECK (cardinality(resume_labels)+cardinality(project_labels) BETWEEN 1 AND 8)
);
CREATE INDEX application_evidence_recipient_idx ON recruvia_private.application_evidence(recipient);
ALTER TABLE recruvia_private.application_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.application_evidence FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION recruvia_private.clear_application_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    IF TG_TABLE_NAME='jobs' THEN
        DELETE FROM recruvia_private.application_evidence e USING public.applications a
        WHERE a.id=e.application_id AND a.job_id=OLD.id;
    ELSIF TG_TABLE_NAME='students' THEN
        DELETE FROM recruvia_private.application_evidence e USING public.applications a
        WHERE a.id=e.application_id AND a.student_id=OLD.id AND cardinality(e.resume_labels)>0;
    ELSIF TG_TABLE_NAME='recruiters' THEN
        DELETE FROM recruvia_private.application_evidence WHERE recipient=OLD.id;
    ELSIF TG_TABLE_NAME='student_professional_profiles' THEN
        IF TG_OP='UPDATE' AND OLD.projects IS NOT DISTINCT FROM NEW.projects THEN RETURN NULL; END IF;
        DELETE FROM recruvia_private.application_evidence e USING public.applications a
        WHERE a.id=e.application_id AND a.student_id=OLD.student_id AND cardinality(e.project_labels)>0;
    ELSIF TG_TABLE_NAME='applications' THEN
        DELETE FROM recruvia_private.application_evidence WHERE application_id=OLD.id;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.clear_application_evidence() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER clear_drive_shares AFTER UPDATE ON public.jobs FOR EACH ROW
    WHEN (OLD.recruiter_id IS DISTINCT FROM NEW.recruiter_id OR OLD.cancelled_at IS DISTINCT FROM NEW.cancelled_at)
    EXECUTE FUNCTION recruvia_private.clear_application_evidence();
CREATE TRIGGER clear_resume_shares AFTER UPDATE ON public.students FOR EACH ROW
    WHEN (OLD.resume_url IS DISTINCT FROM NEW.resume_url) EXECUTE FUNCTION recruvia_private.clear_application_evidence();
CREATE TRIGGER clear_project_shares AFTER UPDATE OR DELETE ON public.student_professional_profiles
    FOR EACH ROW EXECUTE FUNCTION recruvia_private.clear_application_evidence();
CREATE TRIGGER clear_recipient_shares AFTER UPDATE ON public.recruiters FOR EACH ROW
    WHEN (NEW.is_verified_by_tpo IS NOT TRUE OR NEW.approval_reviewed_at IS NULL OR OLD.company_name IS DISTINCT FROM NEW.company_name)
    EXECUTE FUNCTION recruvia_private.clear_application_evidence();
CREATE TRIGGER clear_application_shares AFTER UPDATE ON public.applications FOR EACH ROW
    WHEN (OLD.job_id IS DISTINCT FROM NEW.job_id OR OLD.student_id IS DISTINCT FROM NEW.student_id)
    EXECUTE FUNCTION recruvia_private.clear_application_evidence();

CREATE FUNCTION recruvia_private.application_sharing(
    p_application uuid, p_action text, p_version uuid, p_recipient uuid, p_company text, p_path text,
    p_resume text[], p_projects text[], p_confirm boolean, p_embedding extensions.vector)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    owner_id uuid := auth.uid();
    recipient_id uuid;
    company text;
    allowed boolean;
    path text;
    projects text[];
    evidence recruvia_private.application_evidence%ROWTYPE;
BEGIN
    IF p_action IS NULL OR p_action NOT IN ('read','save','remove') THEN RAISE invalid_parameter_value; END IF;
    SELECT r.id, r.company_name, s.resume_url,
           j.cancelled_at IS NULL AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND h.role='hr' AND h.is_active
    INTO recipient_id, company, path, allowed
    FROM public.applications a JOIN public.students s ON s.id=a.student_id
        JOIN public.users u ON u.id=s.id JOIN public.jobs j ON j.id=a.job_id
        JOIN public.recruiters r ON r.id=j.recruiter_id JOIN public.users h ON h.id=r.id
    WHERE a.id=p_application AND s.id=owner_id AND u.is_active AND u.role='student'
    FOR UPDATE OF a FOR SHARE OF s,j,r,u,h;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;

    PERFORM 1 FROM public.student_professional_profiles WHERE student_id=owner_id FOR SHARE;
    SELECT ARRAY(
        SELECT DISTINCT left(regexp_replace(concat_ws(' — ',nullif(btrim(item->>'title'),''),
            nullif(btrim(item->>'description'),'')),'[[:space:]]+',' ','g'),160)
        FROM public.student_professional_profiles p, jsonb_array_elements(p.projects) item
        WHERE p.student_id=owner_id AND nullif(btrim(item->>'title'),'') IS NOT NULL ORDER BY 1
    ) INTO projects;
    SELECT * INTO evidence FROM recruvia_private.application_evidence WHERE application_id=p_application;
    IF p_action<>'read' AND evidence.version IS DISTINCT FROM p_version THEN
        RAISE EXCEPTION 'Sharing changed. Reopen to review.' USING ERRCODE='40001';
    END IF;
    IF p_action='remove' THEN
        DELETE FROM recruvia_private.application_evidence WHERE application_id=p_application;
        evidence := NULL;
    ELSIF p_action='save' THEN
        IF allowed IS NOT TRUE OR p_confirm IS NOT TRUE OR p_recipient IS DISTINCT FROM recipient_id
            OR p_company IS DISTINCT FROM company THEN RAISE insufficient_privilege; END IF;
        IF p_resume IS NULL OR p_projects IS NULL OR cardinality(p_resume)+cardinality(p_projects) NOT BETWEEN 1 AND 8
           OR coalesce(array_ndims(p_resume),1)<>1 OR coalesce(array_ndims(p_projects),1)<>1
           OR NOT (p_projects <@ projects)
           OR (cardinality(p_resume)>0 AND (path IS NULL OR path NOT LIKE owner_id::text||'/resume/%' OR path IS DISTINCT FROM p_path))
           OR (p_embedding IS NOT NULL AND (extensions.vector_dims(p_embedding)<>3072 OR extensions.vector_norm(p_embedding)=0))
           OR EXISTS (SELECT FROM unnest(p_resume||p_projects) label
               WHERE label IS NULL OR length(label) NOT BETWEEN 1 AND 160 OR btrim(label)='' OR label !~ '[[:alnum:]]'
                  OR label ~* '(@|https?:|www\.|[[:cntrl:]]|\m\d[a-z]{2}\d{2}[a-z]{2}\d{3}\M|(\d[ ().+-]*){7})')
           OR cardinality(p_resume)+cardinality(p_projects)<>(SELECT count(DISTINCT lower(btrim(x))) FROM unnest(p_resume||p_projects) x)
        THEN RAISE invalid_parameter_value; END IF;
        INSERT INTO recruvia_private.application_evidence(application_id,recipient,resume_labels,project_labels,embedding)
        VALUES(p_application,recipient_id,p_resume,p_projects,p_embedding)
        ON CONFLICT (application_id) DO UPDATE SET version=gen_random_uuid(),confirmed_at=now(),recipient=excluded.recipient,
            resume_labels=excluded.resume_labels,project_labels=excluded.project_labels,embedding=excluded.embedding
        RETURNING * INTO evidence;
    END IF;
    RETURN jsonb_build_object('company',company,'recipient',recipient_id,'allowed',allowed,'path',path,'projects',projects,
        'version',evidence.version,'confirmedAt',evidence.confirmed_at,'indexed',evidence.embedding IS NOT NULL,
        'selectedResume',coalesce(evidence.resume_labels,'{}'::text[]),'selectedProjects',coalesce(evidence.project_labels,'{}'::text[]));
END;
$$;
CREATE FUNCTION public.application_sharing(
    p_application uuid, p_action text DEFAULT 'read', p_version uuid DEFAULT NULL, p_recipient uuid DEFAULT NULL,
    p_company text DEFAULT NULL, p_path text DEFAULT NULL, p_resume text[] DEFAULT '{}', p_projects text[] DEFAULT '{}',
    p_confirm boolean DEFAULT false, p_embedding extensions.vector DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.application_sharing(p_application,p_action,p_version,p_recipient,p_company,p_path,
        p_resume,p_projects,p_confirm,p_embedding);
$$;
REVOKE ALL ON FUNCTION public.application_sharing, recruvia_private.application_sharing FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.application_sharing, recruvia_private.application_sharing TO authenticated;

-- The private search function enforces drive ownership before reading either source.
CREATE FUNCTION recruvia_private.discover_applicants(p_job uuid,p_query text,p_embedding extensions.vector DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
    words tsquery;
    result jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT recruvia_private.approved_drive_owner(p_job)
        OR NOT EXISTS (SELECT FROM public.jobs WHERE id=p_job AND recruiter_id=auth.uid() AND cancelled_at IS NULL)
    THEN RAISE insufficient_privilege; END IF;
    IF p_query IS NULL OR length(p_query)>300 OR p_query !~ '[[:alnum:]]'
        OR (p_embedding IS NOT NULL AND (extensions.vector_dims(p_embedding)<>3072 OR extensions.vector_norm(p_embedding)=0))
    THEN RAISE invalid_parameter_value; END IF;

    -- Form a union of safe, already-stemmed lexemes. A sentence need not match in full.
    SELECT string_agg(quote_literal(term),' | ')::tsquery INTO words
    FROM unnest(tsvector_to_array(recruvia_private.candidate_terms(p_query))) AS t(term);

    WITH sources AS MATERIALIZED (
        SELECT a.id,coalesce(s.extracted_skills_text,'') AS skills,
            coalesce(e.resume_labels,'{}'::text[]) AS resume,coalesce(e.project_labels,'{}'::text[]) AS projects,
            CASE WHEN extensions.vector_norm(s.skills_embedding)>0 THEN s.skills_embedding END AS profile_vector,
            e.embedding AS confirmed_vector
        FROM public.applications a JOIN public.students s ON s.id=a.student_id
        JOIN public.users u ON u.id=s.id AND u.is_active AND u.role='student'
        LEFT JOIN recruvia_private.application_evidence e ON e.application_id=a.id AND e.recipient=auth.uid()
        WHERE a.job_id=p_job AND (nullif(btrim(s.extracted_skills_text),'') IS NOT NULL OR e.application_id IS NOT NULL)
    ), pool AS MATERIALIZED (
        SELECT id, skills, resume, projects, profile_vector IS NOT NULL OR confirmed_vector IS NOT NULL AS indexed,
            recruvia_private.candidate_terms(concat_ws(' ', skills,array_to_string(resume||projects,' '))) AS terms,
            recruvia_private.candidate_terms(array_to_string(resume||projects,' ')) AS shared_terms,
            profile_vector OPERATOR(extensions.<=>) p_embedding AS profile_distance,
            confirmed_vector OPERATOR(extensions.<=>) p_embedding AS confirmed_distance
        FROM sources
    ), lexical AS (
        -- Count distinct query terms. Repetition cannot create extra votes.
        SELECT id,rank() OVER (ORDER BY ts_rank(strip(terms),words) DESC,
            coalesce(shared_terms @@ words,false) DESC) AS pos,
            ARRAY(SELECT DISTINCT btrim(label) FROM regexp_split_to_table(skills,'[,;|[:cntrl:]]+') t(label)
                WHERE recruvia_private.candidate_terms(label) @@ words ORDER BY 1 LIMIT 8) AS evidence,
            ARRAY(SELECT x FROM unnest(resume) x WHERE recruvia_private.candidate_terms(x) @@ words) AS resume_matches,
            ARRAY(SELECT x FROM unnest(projects) x WHERE recruvia_private.candidate_terms(x) @@ words) AS project_matches
        FROM pool WHERE terms @@ words
    ), semantic AS (
        -- One rank per applicant regardless of how many sources are indexed.
        SELECT id,rank() OVER (ORDER BY least(profile_distance,confirmed_distance)) AS pos,
            CASE WHEN profile_distance IS NULL OR confirmed_distance<profile_distance
                 THEN 'confirmed evidence' ELSE 'profile skills' END AS source
        FROM pool WHERE indexed AND least(profile_distance,confirmed_distance)<=0.38
    ), fused AS (
        SELECT coalesce(l.id,s.id) AS id, l.pos AS fts_rank, s.pos AS semantic_rank,
            coalesce(l.evidence,'{}'::text[]) AS evidence, s.source AS semantic_source,
            coalesce(l.resume_matches,'{}'::text[]) AS resume_matches,coalesce(l.project_matches,'{}'::text[]) AS project_matches,
            coalesce(1.0::float8/(60+l.pos),0) + coalesce(1.0::float8/(60+s.pos),0) AS score
        FROM lexical l FULL JOIN semantic s USING(id)
    )
    SELECT jsonb_build_object('profiles',(SELECT count(*) FROM pool),
        'indexed',(SELECT count(*) FROM pool WHERE indexed),
        'hits',coalesce(jsonb_agg(to_jsonb(f) ORDER BY score DESC,id),'[]'::jsonb))
    INTO result FROM fused f;
    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION recruvia_private.discover_applicants FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.discover_applicants TO authenticated;
CREATE OR REPLACE FUNCTION public.discover_applicants(p_job uuid,p_query text,p_embedding extensions.vector DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.discover_applicants(p_job,p_query,p_embedding);
$$;
NOTIFY pgrst,'reload schema';
