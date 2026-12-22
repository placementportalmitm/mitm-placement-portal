-- Preserve the published version and every existing application receipt.
CREATE TABLE recruvia_private.placement_rulebooks (
    version integer PRIMARY KEY,
    rules text[] NOT NULL,
    published_at timestamptz,
    published_by uuid
);
ALTER TABLE recruvia_private.placement_rulebooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.placement_rulebooks FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO recruvia_private.placement_rulebooks(version,rules)
    SELECT version,rules FROM public.current_placement_rules();
ALTER TABLE recruvia_private.placement_rule_index ALTER COLUMN embedding DROP NOT NULL;

CREATE FUNCTION recruvia_private.current_rulebook()
RETURNS TABLE(version integer,rules text[]) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
    SELECT b.version,b.rules FROM recruvia_private.placement_rulebooks b ORDER BY b.version DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION recruvia_private.current_rulebook() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION recruvia_private.current_rulebook() TO authenticated;
CREATE OR REPLACE FUNCTION public.current_placement_rules()
RETURNS TABLE(version integer,rules text[]) LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
    SELECT * FROM recruvia_private.current_rulebook();
$$;

CREATE FUNCTION recruvia_private.tpo_rulebook(p_action text,p_version integer,p_rules text[],p_vectors jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    latest record;
    selected record;
    new_version integer;
    source text;
    vector_value extensions.vector(768);
    i integer;
BEGIN
    IF NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    IF p_action IS NULL OR p_action NOT IN ('read','publish','index') THEN RAISE invalid_parameter_value; END IF;
    IF p_action<>'read' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('recruvia.placement_rulebooks',57));
    END IF;
    SELECT * INTO STRICT latest FROM recruvia_private.current_rulebook();
    new_version:=latest.version;
    IF p_action<>'read' THEN
        IF p_version IS DISTINCT FROM latest.version THEN
            RAISE EXCEPTION 'Newer rules have been published' USING ERRCODE='PT409';
        END IF;
        IF array_ndims(p_rules) IS DISTINCT FROM 1 OR array_lower(p_rules,1)<>1
            OR cardinality(p_rules) NOT BETWEEN 1 AND 30
            OR EXISTS(SELECT FROM unnest(p_rules) r(t) WHERE t IS NULL OR length(t) NOT BETWEEN 1 AND 500
                OR t !~ '[^[:space:]]' OR t<>btrim(t))
            OR cardinality(p_rules)<>(SELECT count(DISTINCT lower(regexp_replace(t,'[[:space:]]+',' ','g'))) FROM unnest(p_rules) r(t))
            OR (p_vectors IS NOT NULL AND (jsonb_typeof(p_vectors)<>'array' OR jsonb_array_length(p_vectors)<>cardinality(p_rules)))
        THEN RAISE invalid_parameter_value; END IF;
        IF p_action='publish' THEN
            IF latest.rules=p_rules THEN RAISE invalid_parameter_value; END IF;
            new_version:=latest.version+1;
            INSERT INTO recruvia_private.placement_rulebooks(version,rules,published_at,published_by)
                VALUES(new_version,p_rules,clock_timestamp(),auth.uid());
        ELSIF latest.rules IS DISTINCT FROM p_rules OR p_vectors IS NULL THEN
            RAISE invalid_parameter_value;
        END IF;

        FOR i IN 1..cardinality(p_rules) LOOP
            source:=p_rules[i];
            -- Reuse a previous vector or explanation only for identical wording.
            SELECT * INTO selected FROM recruvia_private.placement_rule_index
                WHERE rule=source ORDER BY (embedding IS NOT NULL) DESC,version DESC LIMIT 1;
            vector_value:=selected.embedding;
            IF vector_value IS NULL AND p_vectors IS NOT NULL THEN
                IF jsonb_typeof(p_vectors->(i-1)) IS DISTINCT FROM 'array'
                    OR jsonb_array_length(p_vectors->(i-1))<>768 THEN RAISE invalid_parameter_value; END IF;
                vector_value:=(p_vectors->>(i-1))::extensions.vector(768);
                IF extensions.vector_norm(vector_value)=0 THEN RAISE invalid_parameter_value; END IF;
            END IF;
            INSERT INTO recruvia_private.placement_rule_index AS idx
                (version,position,rule,title,keywords,explanation,embedding)
            VALUES(new_version,i,source,coalesce(selected.title,'Placement rule'),coalesce(selected.keywords,''),
                coalesce(selected.explanation,source),vector_value)
            ON CONFLICT(version,position) DO UPDATE SET embedding=excluded.embedding
                WHERE idx.rule=excluded.rule AND idx.embedding IS NULL;
        END LOOP;
    END IF;
    RETURN (SELECT jsonb_build_object('version',b.version,'rules',b.rules,
        'publishedAt',b.published_at,
        'indexed',(SELECT count(*) FROM recruvia_private.placement_rule_index i WHERE i.version=b.version AND i.embedding IS NOT NULL),
        'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',v.version,'rules',v.rules,
            'publishedAt',v.published_at) ORDER BY v.version DESC),'[]')
            FROM (SELECT * FROM recruvia_private.placement_rulebooks WHERE version<b.version ORDER BY version DESC LIMIT 10) v))
        FROM recruvia_private.placement_rulebooks b WHERE b.version=new_version);
END;
$$;
CREATE FUNCTION public.tpo_rulebook(p_action text DEFAULT 'read',p_version integer DEFAULT NULL,
    p_rules text[] DEFAULT NULL,p_vectors jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.tpo_rulebook(p_action,p_version,p_rules,p_vectors);
$$;
REVOKE ALL ON FUNCTION public.tpo_rulebook(text,integer,text[],jsonb),
    recruvia_private.tpo_rulebook(text,integer,text[],jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.tpo_rulebook(text,integer,text[],jsonb),
    recruvia_private.tpo_rulebook(text,integer,text[],jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
