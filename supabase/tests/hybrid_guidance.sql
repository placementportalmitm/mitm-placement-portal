-- Staging only. Exercise the real corpus with synthetic users, then roll back.
BEGIN;
DO $setup$
DECLARE
    actor uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('request.jwt.claim.sub',actor::text,true);
    INSERT INTO auth.users(id,email,raw_user_meta_data)
        VALUES(actor,actor::text||'@example.invalid','{"role":"student"}');
    ASSERT (SELECT count(embedding)=26 FROM recruvia_private.guidance_examples);
    ASSERT NOT has_function_privilege('anon','public.search_guidance(text,extensions.vector,text)','execute');
    ASSERT NOT has_table_privilege('authenticated','recruvia_private.guidance_examples','select,insert,update,delete');
    PERFORM set_config('qa.vector',(SELECT embedding::text FROM recruvia_private.guidance_examples WHERE id='frontend'),true);
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
    embedding extensions.vector:=current_setting('qa.vector')::extensions.vector;
    hit record;
BEGIN
    SELECT * INTO STRICT hit FROM public.search_guidance('React TypeScript',embedding,'technical') LIMIT 1;
    ASSERT hit.id='frontend' AND hit.fts_rank=1 AND hit.semantic_rank=1 AND abs(hit.score-2.0/61)<0.0000001;
    SELECT * INTO STRICT hit FROM public.search_guidance('zzunknown',embedding,'technical') LIMIT 1;
    ASSERT hit.id='frontend' AND hit.fts_rank IS NULL AND abs(hit.score-1.0/61)<0.0000001;
    SELECT * INTO STRICT hit FROM public.search_guidance('C++ Arduino robotics',NULL,'technical') LIMIT 1;
    ASSERT hit.id='robotics' AND hit.semantic_rank IS NULL AND hit.fts_rank=1;
    ASSERT NOT EXISTS(SELECT FROM public.search_guidance('zzunknown',NULL,'technical'));
    ASSERT NOT EXISTS(SELECT FROM public.search_guidance('C++ React',embedding,'hr') WHERE id IN ('frontend','robotics'));
    ASSERT EXISTS(SELECT FROM public.search_guidance('teamwork motivation',NULL,'hr') WHERE id='team');
    FOR hit IN SELECT * FROM public.search_guidance('Python SQL JavaScript analysis',embedding,'technical') LOOP
        ASSERT abs(hit.score-(coalesce(1.0/(60+hit.fts_rank),0)+coalesce(1.0/(60+hit.semantic_rank),0)))<0.0000001;
    END LOOP;
    BEGIN
        PERFORM public.search_guidance('React','[1,0]','technical');
        ASSERT false,'Invalid dimensions';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.search_guidance('React',NULL,'unscoped');
        ASSERT false,'Invalid track';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
    BEGIN
        PERFORM public.search_guidance('React',NULL,'technical');
        ASSERT false,'Missing profile';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$test$;
ROLLBACK;
