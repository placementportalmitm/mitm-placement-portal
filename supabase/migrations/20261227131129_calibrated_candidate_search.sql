-- Normalize common professional abbreviations before stemming. Preserve C, C++ and C#.
CREATE OR REPLACE FUNCTION recruvia_private.candidate_terms(input text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path='' AS $$
    WITH phrases AS (
        SELECT regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
            lower(input), '\mpower[ -]+bi\M','powerbi','g'),
            '\mauto[ -]+cad\M','autocad','g'),
            '\mscikit[ -]+learn\M','sklearn','g'),
            '\mmachine[ -]+learning\M','ml','g'),
            '\martificial[ -]+intelligence\M','ai','g') AS raw
    ), normalized AS (
        SELECT regexp_replace(
            replace(replace(replace(raw,'c++','cplusplus'),'c#','csharp'),'.net','dotnet'),
            '\m(react|next|node|vue|express)\.?js\M','\1','g') AS v FROM phrases
    ), tokens AS (
        SELECT CASE word
            WHEN 'js' THEN 'javascript' WHEN 'ts' THEN 'typescript'
            WHEN 'postgres' THEN 'postgresql' WHEN 'tailwindcss' THEN 'tailwind'
            WHEN 'k8s' THEN 'kubernetes' WHEN 'apis' THEN 'api' ELSE word END AS term
        FROM normalized, regexp_split_to_table(v,'[^[:alnum:]_]+') w(word)
        WHERE word NOT IN ('','find','show','looking','people','student','students','candidate','candidates',
            'applicant','applicants','skill','skills','experience','experienced','using','knowledge','strong')
    )
    SELECT to_tsvector('english'::regconfig,coalesce(string_agg(term,' ' ORDER BY term),''))
    FROM tokens;
$$;

-- A single generic word in a longer request is weak evidence. For example, training
-- staff is unrelated to training a model. Preserve short searches and multi-term matches.
CREATE OR REPLACE FUNCTION recruvia_private.discover_applicants(p_job uuid,p_query text,p_embedding extensions.vector DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
    words tsquery;
    query_terms text[];
    specific tsquery;
    result jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT recruvia_private.approved_drive_owner(p_job)
        OR NOT EXISTS (SELECT FROM public.jobs WHERE id=p_job AND recruiter_id=auth.uid() AND cancelled_at IS NULL)
    THEN RAISE insufficient_privilege; END IF;
    IF p_query IS NULL OR length(p_query)>300 OR p_query !~ '[[:alnum:]]'
        OR (p_embedding IS NOT NULL AND (extensions.vector_dims(p_embedding)<>3072 OR extensions.vector_norm(p_embedding)=0))
    THEN RAISE invalid_parameter_value; END IF;

    -- Form a union of safe, already-stemmed lexemes. A sentence need not match in full.
    query_terms := tsvector_to_array(recruvia_private.candidate_terms(p_query));
    SELECT string_agg(quote_literal(term),' | ')::tsquery,
           (string_agg(quote_literal(term),' | ') FILTER (WHERE term<>ALL(
              tsvector_to_array(to_tsvector('english'::regconfig,
                'design data develop build engineering management work training development planning system analysis project services tools')))))::tsquery
    INTO words, specific FROM unnest(query_terms) AS t(term);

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
        FROM pool WHERE terms @@ words AND (
            cardinality(query_terms)<3 OR specific IS NULL OR terms @@ specific OR
            (SELECT count(*) FROM unnest(query_terms) AS q(term)
             WHERE term=ANY(tsvector_to_array(terms)))>=2
        )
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
