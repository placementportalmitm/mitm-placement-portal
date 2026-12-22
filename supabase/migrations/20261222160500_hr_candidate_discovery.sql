-- Search only the same skill labels that an approved recruiter can see in Applicants.
-- A separate normalizer keeps the guidance catalog and its existing index unchanged.
CREATE FUNCTION recruvia_private.candidate_terms(input text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path='' AS $$
    WITH normalized AS (
        SELECT regexp_replace(
            replace(replace(replace(lower(input),'c++','cplusplus'),'c#','csharp'),'.net','dotnet'),
            '\m(react|next|node)\.?js\M','\1','g') AS v
    ), tokens AS (
        SELECT CASE word
            WHEN 'js' THEN 'javascript' WHEN 'ts' THEN 'typescript'
            WHEN 'postgres' THEN 'postgresql' WHEN 'tailwindcss' THEN 'tailwind'
            WHEN 'apis' THEN 'api' ELSE word END AS term
        FROM normalized, regexp_split_to_table(v,'[^[:alnum:]_]+') w(word)
        WHERE word NOT IN ('','find','show','looking','people','student','students','candidate','candidates',
            'applicant','applicants','skill','skills','experience','experienced','using','knowledge','strong')
    )
    SELECT to_tsvector('english'::regconfig,coalesce(string_agg(term,' ' ORDER BY term),''))
    FROM tokens;
$$;
REVOKE ALL ON FUNCTION recruvia_private.candidate_terms(text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.candidate_terms(text) TO authenticated;

-- Read-only. Both arms rank this drive before fusion. No cross-drive top-k or profile data in results.
CREATE FUNCTION public.discover_applicants(p_job uuid,p_query text,p_embedding extensions.vector DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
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

    WITH pool AS MATERIALIZED (
        SELECT a.id, s.extracted_skills_text AS skills,
            recruvia_private.candidate_terms(s.extracted_skills_text) AS terms,
            CASE WHEN s.skills_embedding IS NOT NULL AND extensions.vector_norm(s.skills_embedding)>0
                 THEN true ELSE false END AS indexed,
            CASE WHEN p_embedding IS NOT NULL THEN
                s.skills_embedding OPERATOR(extensions.<=>) p_embedding END AS distance
        FROM public.applications a JOIN public.students s ON s.id=a.student_id
        WHERE a.job_id=p_job AND nullif(btrim(s.extracted_skills_text),'') IS NOT NULL
    ), lexical AS (
        SELECT id,rank() OVER (ORDER BY ts_rank(terms,words) DESC) AS pos,
            ARRAY(SELECT DISTINCT btrim(label) FROM regexp_split_to_table(skills,'[,;|[:cntrl:]]+') t(label)
                WHERE recruvia_private.candidate_terms(label) @@ words ORDER BY 1 LIMIT 8) AS evidence
        FROM pool WHERE terms @@ words
    ), semantic AS (
        SELECT id,rank() OVER (ORDER BY distance) AS pos FROM pool
        WHERE indexed AND distance <= 0.38
    ), fused AS (
        SELECT coalesce(l.id,s.id) AS id, l.pos AS fts_rank, s.pos AS semantic_rank,
            coalesce(l.evidence,'{}'::text[]) AS evidence,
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
REVOKE ALL ON FUNCTION public.discover_applicants(uuid,text,extensions.vector) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.discover_applicants(uuid,text,extensions.vector) TO authenticated;
NOTIFY pgrst,'reload schema';
