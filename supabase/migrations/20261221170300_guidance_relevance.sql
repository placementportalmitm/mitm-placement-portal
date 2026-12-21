-- Calibrated on sample campus scenarios and out-of-domain queries.
-- Only semantic matches at or above 0.63 cosine similarity enter the fusion.
CREATE OR REPLACE FUNCTION recruvia_private.search_guidance(p_query text, p_embedding extensions.vector, p_track text)
RETURNS TABLE (id text,topic text,example text,fts_rank bigint,semantic_rank bigint,score double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
    words tsquery;
BEGIN
    IF NOT EXISTS(SELECT FROM public.users u WHERE u.id=auth.uid() AND u.is_active AND u.role IN ('student','hr')) THEN
        RAISE insufficient_privilege;
    END IF;
    IF p_track IS NULL OR p_track NOT IN ('technical','hr') OR p_query IS NULL OR length(p_query)>1200
        OR (p_embedding IS NOT NULL AND (extensions.vector_dims(p_embedding)<>768 OR extensions.vector_norm(p_embedding)=0))
    THEN RAISE invalid_parameter_value; END IF;
    SELECT string_agg(quote_literal(w),' | ')::tsquery INTO words
        FROM unnest(tsvector_to_array(recruvia_private.guidance_terms(p_query))) AS x(w)
        WHERE length(w)>1 AND w NOT IN ('engin','job','skill','role','junior','work','develop','experi','requir');
    RETURN QUERY
    WITH lexical AS (
        SELECT e.id, row_number() OVER (ORDER BY ts_rank(e.terms,words) DESC,e.id) AS r
        FROM recruvia_private.guidance_examples e
        WHERE e.track=p_track AND e.terms @@ words ORDER BY r LIMIT 6
    ), distances AS (
        SELECT e.id, e.embedding OPERATOR(extensions.<=>) p_embedding AS dist
        FROM recruvia_private.guidance_examples e
        WHERE e.track=p_track AND p_embedding IS NOT NULL AND e.embedding IS NOT NULL
    ), semantic AS (
        SELECT d.id, row_number() OVER (ORDER BY d.dist,d.id) AS r
        FROM distances d WHERE d.dist<=0.37 ORDER BY r LIMIT 6
    )
    SELECT e.id,e.topic,e.example,l.r,s.r,
        coalesce(1.0::float8/(60+l.r),0) + coalesce(1.0::float8/(60+s.r),0) AS fused
    FROM lexical l FULL JOIN semantic s ON s.id=l.id
    JOIN recruvia_private.guidance_examples e ON e.id=coalesce(l.id,s.id)
    ORDER BY fused DESC,e.id LIMIT 3;
END;
$$;
