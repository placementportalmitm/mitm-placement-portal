-- PostgREST enforces explicit UPDATE predicates, even for a singleton.
CREATE OR REPLACE FUNCTION recruvia_private.ai_operations(p_month date,p_revision integer,p_change jsonb)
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
                revision=revision+1,changed_at=now() WHERE singleton;
        ELSE
            IF NOT (p_change ?& ARRAY['minute_limit','day_limit','parallel_limit','day_usd','month_usd','inr_rate'])
                OR EXISTS(SELECT FROM jsonb_each(p_change) v WHERE jsonb_typeof(v.value)<>'number')
                THEN RAISE invalid_parameter_value; END IF;
            UPDATE recruvia_private.ai_ops_config SET
                minute_limit=(p_change->>'minute_limit')::integer, day_limit=(p_change->>'day_limit')::integer,
                parallel_limit=(p_change->>'parallel_limit')::integer, day_usd=(p_change->>'day_usd')::numeric,
                month_usd=(p_change->>'month_usd')::numeric, inr_rate=(p_change->>'inr_rate')::numeric,
                revision=revision+1,changed_at=now() WHERE singleton;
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
