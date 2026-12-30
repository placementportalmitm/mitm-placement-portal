-- Shared Gemini admission control. Only active leases hold opaque request digests.
-- A completed attempt still counts against both rolling limits. No prompt or response storage.
CREATE TABLE recruvia_private.ai_admissions (
    actor uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    attempt uuid NOT NULL,
    fingerprint text,
    started timestamptz NOT NULL,
    PRIMARY KEY (actor,attempt)
);
CREATE INDEX ai_admissions_recent ON recruvia_private.ai_admissions(actor,started);
CREATE INDEX ai_admissions_cleanup ON recruvia_private.ai_admissions(started);
ALTER TABLE recruvia_private.ai_admissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.ai_admissions FROM PUBLIC,anon,authenticated,service_role;

-- 0 admitted, -1 identical operation in progress, positive seconds until the next slot.
CREATE FUNCTION recruvia_private.ai_admission(p_attempt uuid,p_fingerprint text,p_finish boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    who uuid:=auth.uid();
    ts timestamptz;
    first_minute timestamptz;
    first_day timestamptz;
    minute_count int;
    day_count int;
    pending int;
    duplicate boolean;
BEGIN
    IF who IS NULL OR NOT EXISTS (SELECT FROM public.users WHERE id=who AND is_active)
        THEN RAISE insufficient_privilege; END IF;
    IF p_attempt IS NULL OR p_finish IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$'
        THEN RAISE invalid_parameter_value; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(who::text,646));
    IF p_finish THEN
        UPDATE recruvia_private.ai_admissions SET fingerprint=NULL
        WHERE actor=who AND attempt=p_attempt AND fingerprint=p_fingerprint;
        RETURN 0;
    END IF;
    ts:=clock_timestamp();
    SELECT count(*),min(started),
        count(*) FILTER (WHERE started>ts-interval '1 minute'),
        min(started) FILTER (WHERE started>ts-interval '1 minute'),
        count(*) FILTER (WHERE fingerprint IS NOT NULL AND started>ts-interval '1 minute'),
        bool_or(fingerprint=p_fingerprint AND started>ts-interval '1 minute')
    INTO day_count,first_day,minute_count,first_minute,pending,duplicate
    FROM recruvia_private.ai_admissions WHERE actor=who AND started>ts-interval '24 hours';
    IF duplicate THEN RETURN -1; END IF;
    IF day_count>=120 THEN RETURN greatest(1,ceil(extract(epoch FROM first_day+interval '24 hours'-ts))::int); END IF;
    IF minute_count>=12 THEN RETURN greatest(1,ceil(extract(epoch FROM first_minute+interval '1 minute'-ts))::int); END IF;
    IF pending>=4 THEN RETURN 3; END IF;
    INSERT INTO recruvia_private.ai_admissions VALUES(who,p_attempt,p_fingerprint,ts);
    -- Bounded, indexed cleanup avoids depending on a scheduled job.
    DELETE FROM recruvia_private.ai_admissions a WHERE a.ctid IN (
        SELECT b.ctid FROM recruvia_private.ai_admissions b WHERE b.started<=ts-interval '24 hours'
        ORDER BY b.started LIMIT 64 FOR UPDATE SKIP LOCKED
    );
    RETURN 0;
END;
$$;
CREATE FUNCTION public.ai_admission(p_attempt uuid,p_fingerprint text,p_finish boolean DEFAULT false)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.ai_admission(p_attempt,p_fingerprint,p_finish);
$$;
REVOKE ALL ON FUNCTION public.ai_admission(uuid,text,boolean),recruvia_private.ai_admission(uuid,text,boolean)
    FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.ai_admission(uuid,text,boolean),recruvia_private.ai_admission(uuid,text,boolean)
    TO authenticated;
NOTIFY pgrst,'reload schema';
