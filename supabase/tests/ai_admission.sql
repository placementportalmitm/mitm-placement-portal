-- Run in staging. Synthetic users and requests roll back.
BEGIN;
DO $setup$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('qa.a',a::text,true);
    PERFORM set_config('qa.b',b::text,true);
    INSERT INTO auth.users(id,email,raw_user_meta_data) SELECT id,id::text||'@example.invalid','{"role":"student"}'::jsonb
    FROM unnest(ARRAY[a,b]) t(id);
    ASSERT NOT has_function_privilege('anon','public.ai_admission(uuid,text,boolean)','execute');
    ASSERT NOT has_table_privilege('authenticated','recruvia_private.ai_admissions','select');
END;
$setup$;
SET LOCAL ROLE authenticated;
DO $check$
DECLARE first_id uuid:=gen_random_uuid(); next_id uuid; k text:=repeat('a',64);
BEGIN
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.a'),true);
    ASSERT public.ai_admission(first_id,k)=0;
    ASSERT public.ai_admission(gen_random_uuid(),k)=-1;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.b'),true);
    PERFORM public.ai_admission(first_id,k,true);
    ASSERT public.ai_admission(gen_random_uuid(),k)=0;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.a'),true);
    ASSERT public.ai_admission(gen_random_uuid(),k)=-1;
    FOR i IN 1..3 LOOP
        ASSERT public.ai_admission(gen_random_uuid(),repeat(i::text,64))=0;
    END LOOP;
    ASSERT public.ai_admission(gen_random_uuid(),repeat('f',64))=3;
    PERFORM public.ai_admission(first_id,k,true);
    FOR i IN 5..12 LOOP
        next_id:=gen_random_uuid();
        ASSERT public.ai_admission(next_id,k)=0;
        PERFORM public.ai_admission(next_id,k,true);
    END LOOP;
    ASSERT public.ai_admission(gen_random_uuid(),k) BETWEEN 1 AND 60;
    BEGIN
        PERFORM public.ai_admission(gen_random_uuid(),'raw text');
        ASSERT false;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END;
$check$;
RESET ROLE;
UPDATE recruvia_private.ai_admissions SET started=clock_timestamp()-interval '2 hours';
INSERT INTO recruvia_private.ai_admissions(actor,attempt,started)
SELECT current_setting('qa.a')::uuid, gen_random_uuid(),clock_timestamp()-interval '1 hour' FROM generate_series(1,108);
UPDATE public.users SET is_active=false WHERE id=current_setting('qa.b')::uuid;
SET LOCAL ROLE authenticated;
DO $verify$
BEGIN
    ASSERT public.ai_admission(gen_random_uuid(),repeat('c',64))>3600;
    PERFORM set_config('request.jwt.claim.sub',current_setting('qa.b'),true);
    BEGIN
        PERFORM public.ai_admission(gen_random_uuid(),repeat('d',64));
        ASSERT false;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$verify$;
SELECT 'Admission, isolation, active slots, rolling minute and day limits passed' AS result;
ROLLBACK;
