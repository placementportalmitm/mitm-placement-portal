-- Only public.current_placement_rules() can supply an answer source.
-- The index is a cache of embeddings and reviewed explanations for exact published clauses.
CREATE TABLE recruvia_private.placement_rule_index (
    version integer NOT NULL,
    position integer NOT NULL,
    rule text NOT NULL,
    title text NOT NULL,
    keywords text NOT NULL,
    explanation text NOT NULL,
    embedding extensions.vector(768) NOT NULL,
    PRIMARY KEY(version,position)
);
CREATE TABLE recruvia_private.policy_question_limits (
    student_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    started timestamptz NOT NULL,
    requests integer NOT NULL
);
ALTER TABLE recruvia_private.placement_rule_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.policy_question_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.placement_rule_index,recruvia_private.policy_question_limits
    FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.student_policy_search(p_action text,p_query text,p_embedding extensions.vector,p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    who uuid:=auth.uid();
    checked timestamptz:=clock_timestamp();
    policy record;
    revision text;
    words tsquery;
    results jsonb;
BEGIN
    IF NOT EXISTS(SELECT FROM public.users WHERE id=who AND is_active AND role='student')
    THEN RAISE insufficient_privilege; END IF;
    SELECT * INTO STRICT policy FROM public.current_placement_rules();
    revision:=md5(jsonb_build_array(policy.version,policy.rules)::text);

    IF p_action='prepare' THEN
        INSERT INTO recruvia_private.policy_question_limits AS l VALUES(who,checked,1)
        ON CONFLICT(student_id) DO UPDATE SET
            started=CASE WHEN l.started<=checked-interval '1 minute' THEN checked ELSE l.started END,
            requests=CASE WHEN l.started<=checked-interval '1 minute' THEN 1 ELSE l.requests+1 END
        WHERE l.requests<8 OR l.started<=checked-interval '1 minute';
        IF NOT FOUND THEN RAISE EXCEPTION 'Try again shortly' USING ERRCODE='PT429'; END IF;
        RETURN jsonb_build_object('revision',revision,'version',policy.version);
    END IF;
    IF p_revision IS DISTINCT FROM revision THEN
        RAISE EXCEPTION 'Placement rules changed' USING ERRCODE='PT409';
    END IF;
    IF p_action='confirm' THEN RETURN jsonb_build_object('version',policy.version); END IF;
    IF p_action IS DISTINCT FROM 'search' OR p_query IS NULL OR length(p_query)>600 OR btrim(p_query)=''
        OR (p_embedding IS NOT NULL AND (extensions.vector_dims(p_embedding)<>768 OR extensions.vector_norm(p_embedding)=0))
    THEN RAISE invalid_parameter_value; END IF;
    SELECT string_agg(quote_literal(w),' | ')::tsquery INTO words
    FROM unnest(tsvector_to_array(recruvia_private.guidance_terms(p_query))) AS x(w)
    WHERE length(w)>1 AND w NOT IN ('rule','placement','polici','student','drive','recruvia','can','get','need','know','tell');

    WITH current_rules AS MATERIALIZED (
        SELECT r.n::integer AS id,r.body AS rule,i.title,i.explanation,
            recruvia_private.guidance_terms(concat_ws(' ',r.body,i.title,i.keywords)) AS terms,
            i.embedding OPERATOR(extensions.<=>) p_embedding AS dist
        FROM unnest(policy.rules) WITH ORDINALITY AS r(body,n)
        LEFT JOIN recruvia_private.placement_rule_index i
          ON i.version=policy.version AND i.position=r.n AND i.rule=r.body
    ), lexical AS (
        SELECT id,rank() OVER (ORDER BY ts_rank(terms,words) DESC) AS pos
        FROM current_rules WHERE terms @@ words
    ), semantic AS (
        SELECT id,rank() OVER (ORDER BY dist) AS pos
        FROM current_rules WHERE dist<=0.37
    ), ranked AS (
        SELECT c.id,c.rule,c.title,c.explanation,l.pos AS fts_rank,s.pos AS semantic_rank,
            coalesce(1.0::float8/(60+l.pos),0)+coalesce(1.0::float8/(60+s.pos),0) AS score
        FROM current_rules c LEFT JOIN lexical l USING(id) LEFT JOIN semantic s USING(id)
        WHERE l.pos IS NOT NULL OR s.pos IS NOT NULL
        ORDER BY score DESC,c.id LIMIT 3
    )
    SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY score DESC,id),'[]') INTO results FROM ranked r;
    RETURN jsonb_build_object('version',policy.version,'hits',results);
END;
$$;

CREATE FUNCTION public.student_policy_search(p_action text,p_query text DEFAULT NULL,
    p_embedding extensions.vector DEFAULT NULL,p_revision text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.student_policy_search(p_action,p_query,p_embedding,p_revision);
$$;
REVOKE ALL ON FUNCTION public.student_policy_search(text,text,extensions.vector,text),
    recruvia_private.student_policy_search(text,text,extensions.vector,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.student_policy_search(text,text,extensions.vector,text),
    recruvia_private.student_policy_search(text,text,extensions.vector,text) TO authenticated;
NOTIFY pgrst,'reload schema';
