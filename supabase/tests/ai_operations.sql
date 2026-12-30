-- Staging only. Replaces the test writer and counts inside a rolled back transaction.
BEGIN;
DO $setup$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); officer uuid:=gen_random_uuid(); hr uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('qa.a',a::text,true);
    PERFORM set_config('qa.b',b::text,true);
    PERFORM set_config('qa.tpo',officer::text,true);
    PERFORM set_config('qa.hr',hr::text,true);
    INSERT INTO auth.users(id,email,raw_user_meta_data)
    SELECT id,id::text||'@example.invalid',jsonb_build_object('role',CASE WHEN id=hr THEN 'hr' ELSE 'student' END)
        FROM unnest(ARRAY[a,b,officer,hr]) t(id);
    UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id=officer;
    INSERT INTO recruvia_private.ai_writer(token_hash) VALUES(extensions.digest(repeat('f',64),'sha256'))
        ON CONFLICT(singleton) DO UPDATE SET token_hash=excluded.token_hash;
    DELETE FROM recruvia_private.ai_daily;
    ASSERT NOT has_function_privilege('anon','public.ai_operations(date,integer,jsonb)','execute');
    ASSERT NOT has_table_privilege('authenticated','recruvia_private.ai_writer','select');
    ASSERT NOT has_table_privilege('authenticated','recruvia_private.ai_daily','insert');
END;
$setup$;
SET LOCAL ROLE authenticated;
DO $check$
DECLARE
    k text:=repeat('f',64);
    event jsonb:=jsonb_build_object('id',gen_random_uuid(),'feature','notes','method','generateContent',
        'outcome','success','durationMs',1200,'inputTokens',91,'outputTokens',54,'tokenSource','provider','estimatedUsd',0.002,'attempt',1);
    d date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
    info jsonb;
    rev integer;
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.hr'),true);
    BEGIN PERFORM public.ai_operations(); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.a'),true);
    BEGIN PERFORM public.ai_operations(); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.ai_meter(repeat('a',64),event); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM public.ai_meter(k,event);
    PERFORM public.ai_meter(k,event);
    PERFORM public.ai_meter(k,jsonb_build_object('id',gen_random_uuid(),'feature','notes','outcome','cache_hit','savedUsd',0.002));
    PERFORM public.ai_meter(k,jsonb_build_object('id',gen_random_uuid(),'feature','notes','outcome','quota','attempt',1,'durationMs',100));
    ASSERT public.ai_usefulness('notes',false,d)#>>'{choices,notes}'='false';
    ASSERT public.ai_usefulness('notes',true,d)#>>'{choices,notes}'='true';
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.b'),true);
    BEGIN PERFORM public.ai_usefulness('notes',true,d); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    info:=public.ai_operations();
    ASSERT info#>'{rows,0}' @> '{"attempts":2,"successes":1,"hits":1,"input_tokens":91,"output_tokens":54,"elapsed_ms":1300,"usd":0.002,"saved":0.002,"helpful":1,"unhelpful":0,"unpriced":1,"quota":1}';
    ASSERT info->'current' @> '{"quota":1,"day":0.002,"month":0.002}';
    ASSERT public.ai_operations((date_trunc('month',d)-interval '1 month')::date)->'rows'='[]'::jsonb;
    rev:=(info#>>'{settings,revision}')::integer;
    PERFORM public.ai_operations(NULL,rev,'{"feature":"notes","paused":true}');
    BEGIN PERFORM public.ai_operations(NULL,rev,'{"feature":"notes","paused":false}'); ASSERT false; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    BEGIN PERFORM public.ai_operations(NULL,rev+1,'{"minute_limit":0}'); ASSERT false; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.ai_operations(NULL,rev+1,'{"minute_limit":1,"day_limit":2,"parallel_limit":1,"day_usd":0.001,"month_usd":1,"inr_rate":85}');
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.b'),true);
    ASSERT public.ai_request('notes',gen_random_uuid(),k,false)=-2;
    ASSERT public.ai_request('notes',gen_random_uuid(),k,true)=-2;
    ASSERT public.ai_request('career',gen_random_uuid(),k,false)=0;
    ASSERT public.ai_request('career',gen_random_uuid(),repeat('b',64),false)>0;
    BEGIN PERFORM public.ai_operations(NULL,rev+2,'{"feature":"notes","paused":false}'); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.tpo'),true);
    PERFORM public.ai_operations(NULL,rev+2,'{"feature":"notes","paused":false}');
    ASSERT public.ai_request('notes',gen_random_uuid(),k,true)=0;
END;
$check$;
SELECT 'Roles, idempotent metering, feedback, budget totals, versioning, limits and pauses passed' AS result;
ROLLBACK;
