-- Aggregate Gemini use by IST day. The server-only reporting token is provisioned separately.
CREATE FUNCTION recruvia_private.ai_feature(f text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
    SELECT coalesce(f=ANY(ARRAY['policy','interview_start','interview_review','interview_retry','plan','notes','quiz','ats','career','project','matching','discovery','draft','rulebook']),false);
$$;

CREATE TABLE recruvia_private.ai_ops_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    revision int NOT NULL DEFAULT 1,
    minute_limit int NOT NULL DEFAULT 12 CHECK(minute_limit BETWEEN 1 AND 120),
    day_limit int NOT NULL DEFAULT 120 CHECK(day_limit BETWEEN minute_limit AND 5000),
    parallel_limit int NOT NULL DEFAULT 4 CHECK(parallel_limit BETWEEN 1 AND least(minute_limit,12)),
    day_usd numeric(10,4) NOT NULL DEFAULT 1 CHECK(day_usd BETWEEN 0.0001 AND 100000),
    month_usd numeric(10,4) NOT NULL DEFAULT 25 CHECK(month_usd BETWEEN day_usd AND 100000),
    inr_rate numeric(8,3) NOT NULL DEFAULT 90 CHECK(inr_rate BETWEEN 1 AND 1000),
    paused text[] NOT NULL DEFAULT '{}',
    since date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
    changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO recruvia_private.ai_ops_config DEFAULT VALUES;
CREATE TABLE recruvia_private.ai_writer (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    token_hash bytea NOT NULL CHECK(octet_length(token_hash)=32)
);
CREATE TABLE recruvia_private.ai_receipts (
    id uuid PRIMARY KEY, received timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_receipts_received ON recruvia_private.ai_receipts(received);

CREATE TABLE recruvia_private.ai_daily (
    day date NOT NULL, feature text NOT NULL CHECK(recruvia_private.ai_feature(feature)),
    attempts bigint NOT NULL DEFAULT 0, successes bigint NOT NULL DEFAULT 0,
    hits bigint NOT NULL DEFAULT 0, shared bigint NOT NULL DEFAULT 0,
    limited bigint NOT NULL DEFAULT 0, pauses bigint NOT NULL DEFAULT 0,
    quota bigint NOT NULL DEFAULT 0, cooldown bigint NOT NULL DEFAULT 0,
    timeouts bigint NOT NULL DEFAULT 0, unavailable bigint NOT NULL DEFAULT 0,
    elapsed_ms bigint NOT NULL DEFAULT 0, input_tokens bigint NOT NULL DEFAULT 0,
    output_tokens bigint NOT NULL DEFAULT 0, approx_tokens bigint NOT NULL DEFAULT 0,
    usd numeric(20,9) NOT NULL DEFAULT 0, saved numeric(20,9) NOT NULL DEFAULT 0,
    unpriced bigint NOT NULL DEFAULT 0, helpful bigint NOT NULL DEFAULT 0,
    unhelpful bigint NOT NULL DEFAULT 0, last_quota timestamptz, last_event timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(day,feature)
);
-- One editable usefulness vote per student, feature and IST day. Only totals survive cleanup.
CREATE TABLE recruvia_private.ai_votes (
    day date NOT NULL, student uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    feature text NOT NULL CHECK(recruvia_private.ai_feature(feature)),
    helpful boolean, PRIMARY KEY(day,student,feature)
);
ALTER TABLE recruvia_private.ai_ops_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.ai_writer ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.ai_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.ai_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.ai_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.ai_ops_config,recruvia_private.ai_writer,recruvia_private.ai_daily,
    recruvia_private.ai_votes,recruvia_private.ai_receipts FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION recruvia_private.ai_feature(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION recruvia_private.ai_admission(p_attempt uuid,p_fingerprint text,p_finish boolean)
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
    config recruvia_private.ai_ops_config;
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
    SELECT * INTO STRICT config FROM recruvia_private.ai_ops_config;
    ts:=clock_timestamp();
    SELECT count(*),min(started),
        count(*) FILTER (WHERE started>ts-interval '1 minute'),
        min(started) FILTER (WHERE started>ts-interval '1 minute'),
        count(*) FILTER (WHERE fingerprint IS NOT NULL AND started>ts-interval '1 minute'),
        bool_or(fingerprint=p_fingerprint AND started>ts-interval '1 minute')
    INTO day_count,first_day,minute_count,first_minute,pending,duplicate
    FROM recruvia_private.ai_admissions WHERE actor=who AND started>ts-interval '24 hours';
    IF duplicate THEN RETURN -1; END IF;
    IF day_count>=config.day_limit THEN RETURN greatest(1,ceil(extract(epoch FROM first_day+interval '24 hours'-ts))::int); END IF;
    IF minute_count>=config.minute_limit THEN RETURN greatest(1,ceil(extract(epoch FROM first_minute+interval '1 minute'-ts))::int); END IF;
    IF pending>=config.parallel_limit THEN RETURN 3; END IF;
    INSERT INTO recruvia_private.ai_admissions VALUES(who,p_attempt,p_fingerprint,ts);
    -- Bounded, indexed cleanup avoids depending on a scheduled job.
    DELETE FROM recruvia_private.ai_admissions a WHERE a.ctid IN (
        SELECT b.ctid FROM recruvia_private.ai_admissions b WHERE b.started<=ts-interval '24 hours'
        ORDER BY b.started LIMIT 64 FOR UPDATE SKIP LOCKED
    );
    RETURN 0;
END;
$$;
-- All routes check the switch even before returning a warm cache entry.
CREATE FUNCTION recruvia_private.ai_request(p_feature text,p_attempt uuid,p_fingerprint text,p_reuse boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    IF NOT recruvia_private.ai_feature(p_feature) OR p_reuse IS NULL
        OR NOT EXISTS(SELECT FROM public.users WHERE id=auth.uid() AND is_active)
        THEN RAISE insufficient_privilege; END IF;
    IF EXISTS(SELECT FROM recruvia_private.ai_ops_config WHERE p_feature=ANY(paused)) THEN RETURN -2; END IF;
    IF p_reuse THEN RETURN 0; END IF;
    RETURN recruvia_private.ai_admission(p_attempt,p_fingerprint,false);
END;
$$;

CREATE FUNCTION recruvia_private.ai_meter(p_key text,p_event jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    who uuid:=auth.uid();
    is_student boolean;
    d date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
    f text:=p_event->>'feature';
    o text:=p_event->>'outcome';
    sent boolean:=p_event->>'attempt' IN ('1','2');
    measured boolean:=coalesce(p_event->>'tokenSource'='provider',false);
    reuse boolean:=o='cache_hit' OR (o='coalesced' AND p_event->>'status'='200');
BEGIN
    IF who IS NULL OR p_key IS NULL OR length(p_key)<>64 OR NOT EXISTS (
        SELECT FROM recruvia_private.ai_writer WHERE token_hash=extensions.digest(p_key,'sha256'))
        THEN RAISE insufficient_privilege; END IF;
    SELECT role='student' INTO is_student FROM public.users WHERE id=who AND is_active;
    IF NOT FOUND OR NOT recruvia_private.ai_feature(f) OR o IS NULL THEN RAISE insufficient_privilege; END IF;
    sent:=coalesce(sent,false);
    reuse:=coalesce(reuse,false);
    INSERT INTO recruvia_private.ai_receipts(id) VALUES((p_event->>'id')::uuid) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN; END IF;
    IF is_student AND (o='success' OR reuse) AND p_event->>'method'='generateContent' THEN
        INSERT INTO recruvia_private.ai_votes(day,student,feature) VALUES(d,who,f) ON CONFLICT DO NOTHING;
    END IF;
    INSERT INTO recruvia_private.ai_daily AS a(day,feature,attempts,successes,hits,shared,limited,pauses,
        quota,cooldown,timeouts,unavailable,elapsed_ms,input_tokens,output_tokens,approx_tokens,usd,saved,unpriced,last_quota)
    VALUES(d,f,sent::int,(o='success')::int,(o='cache_hit')::int,(o='coalesced' AND reuse)::int,
        (o='user_limit')::int,(o='paused')::int,(o='quota')::int,(o='cooldown')::int,(o='timeout')::int,
        (o='admission_unavailable')::int,
        CASE WHEN sent THEN (p_event->>'durationMs')::int ELSE 0 END,
        CASE WHEN sent AND measured THEN coalesce((p_event->>'inputTokens')::int,0) ELSE 0 END,
        CASE WHEN sent AND measured THEN coalesce((p_event->>'outputTokens')::int,0) ELSE 0 END,
        CASE WHEN sent AND NOT measured THEN coalesce((p_event->>'inputTokens')::int,0) ELSE 0 END,
        CASE WHEN sent THEN coalesce((p_event->>'estimatedUsd')::numeric,0) ELSE 0 END,
        CASE WHEN reuse THEN coalesce((p_event->>'savedUsd')::numeric,0) ELSE 0 END,
        (sent AND p_event->>'estimatedUsd' IS NULL)::int,CASE WHEN o='quota' THEN now() END)
    ON CONFLICT(day,feature) DO UPDATE SET
        attempts=a.attempts+excluded.attempts,successes=a.successes+excluded.successes,
        hits=a.hits+excluded.hits,shared=a.shared+excluded.shared,
        limited=a.limited+excluded.limited,pauses=a.pauses+excluded.pauses,
        quota=a.quota+excluded.quota,cooldown=a.cooldown+excluded.cooldown,
        timeouts=a.timeouts+excluded.timeouts,unavailable=a.unavailable+excluded.unavailable,
        elapsed_ms=a.elapsed_ms+excluded.elapsed_ms,input_tokens=a.input_tokens+excluded.input_tokens,
        output_tokens=a.output_tokens+excluded.output_tokens,approx_tokens=a.approx_tokens+excluded.approx_tokens,
        usd=a.usd+excluded.usd,saved=a.saved+excluded.saved,unpriced=a.unpriced+excluded.unpriced,
        last_quota=greatest(a.last_quota,excluded.last_quota),last_event=greatest(a.last_event,now());
    DELETE FROM recruvia_private.ai_receipts WHERE id IN (
        SELECT id FROM recruvia_private.ai_receipts WHERE received<now()-interval '24 hours'
        ORDER BY received LIMIT 64 FOR UPDATE SKIP LOCKED);
    DELETE FROM recruvia_private.ai_votes WHERE ctid IN (
        SELECT ctid FROM recruvia_private.ai_votes WHERE day<d LIMIT 32 FOR UPDATE SKIP LOCKED);
END;
$$;

CREATE FUNCTION recruvia_private.ai_usefulness(p_feature text,p_helpful boolean,p_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    d date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
    who uuid:=auth.uid();
    previous boolean;
BEGIN
    IF NOT EXISTS(SELECT FROM public.users WHERE id=who AND role='student' AND is_active)
        THEN RAISE insufficient_privilege; END IF;
    IF p_feature IS NOT NULL THEN
        IF p_day IS DISTINCT FROM d THEN RAISE SQLSTATE 'PT409'; END IF;
        SELECT helpful INTO previous FROM recruvia_private.ai_votes
            WHERE day=d AND student=who AND feature=p_feature FOR UPDATE;
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
        UPDATE recruvia_private.ai_votes SET helpful=p_helpful WHERE day=d AND student=who AND feature=p_feature;
        UPDATE recruvia_private.ai_daily SET
            helpful=helpful+(p_helpful IS TRUE)::int-(previous IS TRUE)::int,
            unhelpful=unhelpful+(p_helpful IS FALSE)::int-(previous IS FALSE)::int
        WHERE day=d AND feature=p_feature;
    END IF;
    RETURN jsonb_build_object('day',d,'choices',coalesce((SELECT jsonb_object_agg(feature,helpful)
        FROM recruvia_private.ai_votes WHERE day=d AND student=who),'{}'::jsonb));
END;
$$;

CREATE FUNCTION recruvia_private.ai_operations(p_month date,p_revision integer,p_change jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    d date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
    first_day date:=date_trunc('month',d)::date;
    m date:=coalesce(p_month,first_day);
    conf recruvia_private.ai_ops_config;
    f text:=p_change->>'feature';
BEGIN
    IF auth.uid() IS NULL OR public.is_approved_tpo() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
    IF m>first_day OR m<>date_trunc('month',m)::date OR m<date '2020-01-01' THEN
        RAISE invalid_parameter_value;
    END IF;
    IF p_change IS NOT NULL THEN
        SELECT * INTO STRICT conf FROM recruvia_private.ai_ops_config FOR UPDATE;
        IF conf.revision IS DISTINCT FROM p_revision THEN RAISE SQLSTATE 'PT409'; END IF;
        IF f IS NOT NULL THEN
            IF NOT recruvia_private.ai_feature(f) OR jsonb_typeof(p_change->'paused') IS DISTINCT FROM 'boolean'
                THEN RAISE invalid_parameter_value; END IF;
            UPDATE recruvia_private.ai_ops_config SET
                paused=array_remove(paused,f) || CASE WHEN (p_change->>'paused')::boolean THEN ARRAY[f] ELSE '{}'::text[] END,
                revision=revision+1,changed_at=now();
        ELSE
            IF NOT (p_change ?& ARRAY['minute_limit','day_limit','parallel_limit','day_usd','month_usd','inr_rate'])
                OR EXISTS(SELECT FROM jsonb_each(p_change) v WHERE jsonb_typeof(v.value)<>'number')
                THEN RAISE invalid_parameter_value; END IF;
            UPDATE recruvia_private.ai_ops_config SET
                minute_limit=(p_change->>'minute_limit')::integer, day_limit=(p_change->>'day_limit')::integer,
                parallel_limit=(p_change->>'parallel_limit')::integer, day_usd=(p_change->>'day_usd')::numeric,
                month_usd=(p_change->>'month_usd')::numeric, inr_rate=(p_change->>'inr_rate')::numeric,
                revision=revision+1,changed_at=now();
        END IF;
    END IF;
    SELECT * INTO STRICT conf FROM recruvia_private.ai_ops_config;
    RETURN jsonb_build_object('today',d,'month',m,'settings',to_jsonb(conf)-'singleton',
        'configured',EXISTS(SELECT FROM recruvia_private.ai_writer),
        'rows',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY day,feature)
            FROM recruvia_private.ai_daily a WHERE day>=m AND day<m+interval '1 month'),'[]'::jsonb),
        'current',(SELECT jsonb_build_object('day',coalesce(sum(usd) FILTER(WHERE day=d),0),
            'month',coalesce(sum(usd),0),'quota',coalesce(sum(quota) FILTER(WHERE day=d),0),
            'cooldown',coalesce(sum(cooldown) FILTER(WHERE day=d),0),'last_quota',max(last_quota),
            'unpriced',coalesce(sum(unpriced),0),'last_event',max(last_event))
            FROM recruvia_private.ai_daily WHERE day BETWEEN first_day AND d));
END;
$$;

CREATE FUNCTION public.ai_request(p_feature text,p_attempt uuid,p_fingerprint text,p_reuse boolean) RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.ai_request(p_feature,p_attempt,p_fingerprint,p_reuse);
$$;
REVOKE ALL ON FUNCTION public.ai_request(text,uuid,text,boolean),recruvia_private.ai_request(text,uuid,text,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.ai_request(text,uuid,text,boolean),recruvia_private.ai_request(text,uuid,text,boolean) TO authenticated;

CREATE FUNCTION public.ai_meter(p_key text,p_event jsonb) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.ai_meter(p_key,p_event);
$$;
REVOKE ALL ON FUNCTION public.ai_meter(text,jsonb),recruvia_private.ai_meter(text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.ai_meter(text,jsonb),recruvia_private.ai_meter(text,jsonb) TO authenticated;

CREATE FUNCTION public.ai_usefulness(p_feature text DEFAULT NULL,p_helpful boolean DEFAULT NULL,p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.ai_usefulness(p_feature,p_helpful,p_day);
$$;
REVOKE ALL ON FUNCTION public.ai_usefulness(text,boolean,date),recruvia_private.ai_usefulness(text,boolean,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.ai_usefulness(text,boolean,date),recruvia_private.ai_usefulness(text,boolean,date) TO authenticated;

CREATE FUNCTION public.ai_operations(p_month date DEFAULT NULL,p_revision integer DEFAULT NULL,p_change jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.ai_operations(p_month,p_revision,p_change);
$$;
REVOKE ALL ON FUNCTION public.ai_operations(date,integer,jsonb),recruvia_private.ai_operations(date,integer,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.ai_operations(date,integer,jsonb),recruvia_private.ai_operations(date,integer,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
