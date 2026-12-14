CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Keep device capability URLs and worker credentials outside the Data API.
CREATE TABLE recruvia_private.push_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    project_ref text NOT NULL CHECK (project_ref ~ '^[a-z]{20}$'),
    public_key text,
    secret_id uuid,
    ticket uuid,
    issued_at timestamptz
);
CREATE TABLE recruvia_private.push_devices (
    endpoint text PRIMARY KEY,
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    pending uuid,
    next_attempt timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX device_owner ON recruvia_private.push_devices(student_id);
ALTER TABLE recruvia_private.push_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.push_config, recruvia_private.push_devices FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.manage_device(p_endpoint text,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    who uuid := auth.uid();
    pub text;
BEGIN
    IF NOT EXISTS (SELECT FROM public.users WHERE id=who AND is_active AND role='student') THEN
        RAISE insufficient_privilege;
    END IF;
    SELECT public_key INTO pub FROM recruvia_private.push_config;
    IF p_enabled THEN
        IF pub IS NULL OR p_endpoint IS NULL OR length(p_endpoint)>1800 OR p_endpoint !~
            '^https://(fcm\.googleapis\.com/(fcm/send|wp)/|updates\.push\.services\.mozilla\.com/wpush/v[12]/|web\.push\.apple\.com/|[a-z0-9-]+\.notify\.windows\.com/)[-A-Za-z0-9_.~%:/=?&+]{16,}$'
            THEN RAISE EXCEPTION 'Unsupported push endpoint'; END IF;
        IF (SELECT count(*) FROM recruvia_private.push_devices WHERE student_id=who AND endpoint<>p_endpoint)>=8
            THEN RAISE EXCEPTION 'Device limit reached'; END IF;
        INSERT INTO recruvia_private.push_devices(endpoint,student_id) VALUES(p_endpoint,who)
        ON CONFLICT(endpoint) DO UPDATE SET student_id=who,pending=NULL,attempts=0
            WHERE push_devices.student_id<>who;
    ELSIF p_enabled IS FALSE THEN
        DELETE FROM recruvia_private.push_devices WHERE endpoint=p_endpoint AND student_id=who;
    END IF;
    RETURN jsonb_build_object('publicKey',pub,'enabled',EXISTS(
        SELECT FROM recruvia_private.push_devices WHERE endpoint=p_endpoint AND student_id=who
    ));
END;
$$;
CREATE FUNCTION public.student_alert_device(p_endpoint text DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT recruvia_private.manage_device(p_endpoint,p_enabled); $$;
REVOKE ALL ON FUNCTION public.student_alert_device(text,boolean),recruvia_private.manage_device(text,boolean)
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_alert_device(text,boolean),recruvia_private.manage_device(text,boolean) TO authenticated;

-- One outstanding wake-up per device. The durable inbox holds every update.
CREATE FUNCTION recruvia_private.queue_browser_alert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    UPDATE recruvia_private.push_devices SET pending=gen_random_uuid(),next_attempt=now(),attempts=0
    WHERE student_id=NEW.student_id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER queue_browser_alert AFTER INSERT ON public.student_notifications
FOR EACH ROW EXECUTE FUNCTION recruvia_private.queue_browser_alert();

-- The SQL scheduler calls only this project's worker. A single-use ticket expires
-- after two minutes. The private signing key never leaves Vault for the browser.
CREATE FUNCTION recruvia_private.dispatch_browser_alerts()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    cfg recruvia_private.push_config%ROWTYPE;
BEGIN
    SELECT * INTO cfg FROM recruvia_private.push_config FOR UPDATE;
    IF NOT FOUND OR (cfg.ticket IS NOT NULL AND cfg.issued_at > now()-interval '2 minutes') THEN RETURN; END IF;
    IF cfg.public_key IS NOT NULL AND NOT EXISTS (
        SELECT FROM recruvia_private.push_devices WHERE pending IS NOT NULL AND next_attempt<=now() AND attempts<6
    ) THEN RETURN; END IF;
    UPDATE recruvia_private.push_config SET ticket=gen_random_uuid(),issued_at=now() RETURNING * INTO cfg;
    PERFORM net.http_post(
        url:='https://'||cfg.project_ref||'.supabase.co/functions/v1/student-alerts',
        headers:=jsonb_build_object('Content-Type','application/json','x-dispatch-ticket',cfg.ticket),
        body:=jsonb_build_object('initialize',cfg.public_key IS NULL), timeout_milliseconds:=25000);
END;
$$;

CREATE FUNCTION public.claim_student_alerts(p_ticket uuid,p_public text,p_private text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
    cfg recruvia_private.push_config%ROWTYPE;
    batch jsonb;
BEGIN
    UPDATE recruvia_private.push_config SET ticket=NULL
    WHERE ticket=p_ticket AND issued_at>now()-interval '2 minutes' RETURNING * INTO cfg;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    IF cfg.public_key IS NULL THEN
        IF p_public IS NULL OR p_private IS NULL THEN RAISE EXCEPTION 'Missing signing key'; END IF;
        UPDATE recruvia_private.push_config SET public_key=p_public,
            secret_id=vault.create_secret(p_private,'recruvia_student_push_jwk') WHERE singleton RETURNING * INTO cfg;
    END IF;
    UPDATE recruvia_private.push_devices d SET pending=NULL
        WHERE d.pending IS NOT NULL AND (NOT EXISTS (SELECT FROM public.users u WHERE u.id=d.student_id
            AND u.is_active AND u.role='student') OR NOT EXISTS (SELECT FROM public.student_notifications n
            WHERE n.student_id=d.student_id AND NOT n.is_read AND (n.deadline IS NULL OR n.deadline>now())));
    WITH due AS (
        SELECT endpoint FROM recruvia_private.push_devices
        WHERE pending IS NOT NULL AND next_attempt<=now() AND attempts<6 ORDER BY next_attempt
        LIMIT 40 FOR UPDATE SKIP LOCKED
    ), leased AS (
        UPDATE recruvia_private.push_devices d SET attempts=attempts+1,
            next_attempt=now()+make_interval(mins=>1 << d.attempts)
        FROM due WHERE d.endpoint=due.endpoint RETURNING d.endpoint,d.pending
    ) SELECT coalesce(jsonb_agg(leased),'[]') INTO batch FROM leased;
    RETURN jsonb_build_object('devices',batch,'publicKey',cfg.public_key,
        'privateKey',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id=cfg.secret_id));
END;
$$;
CREATE FUNCTION public.finish_student_alerts(p_sent uuid[],p_gone uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
    DELETE FROM recruvia_private.push_devices WHERE pending=ANY(p_gone);
    UPDATE recruvia_private.push_devices SET pending=NULL WHERE pending=ANY(p_sent);
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.queue_browser_alert(),recruvia_private.dispatch_browser_alerts(),
    public.claim_student_alerts(uuid,text,text),public.finish_student_alerts(uuid[],uuid[])
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_student_alerts(uuid,text,text),public.finish_student_alerts(uuid[],uuid[]) TO service_role;

-- After deploying student-alerts, configure once per environment as postgres:
-- INSERT INTO recruvia_private.push_config(project_ref) VALUES ('<this project ref>');
-- SELECT recruvia_private.dispatch_browser_alerts();
SELECT cron.schedule('recruvia-browser-alerts','* * * * *','SELECT recruvia_private.dispatch_browser_alerts()');
NOTIFY pgrst, 'reload schema';
