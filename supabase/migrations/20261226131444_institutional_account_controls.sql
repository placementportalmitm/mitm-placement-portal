-- Fail on inconsistent legacy data. Reconciliation is deliberately separate.
-- Generated role keys keep role changes and profile creation consistent even
-- when the two writes race. Keep the existing relationship names and cascade.
ALTER TABLE public.users ADD CONSTRAINT users_id_role_key UNIQUE (id,role);
ALTER TABLE public.students
    ADD COLUMN profile_role public.user_role GENERATED ALWAYS AS ('student'::public.user_role) STORED,
    DROP CONSTRAINT students_id_fkey;
ALTER TABLE public.students ADD CONSTRAINT students_id_fkey
    FOREIGN KEY (id,profile_role) REFERENCES public.users(id,role) ON DELETE CASCADE;
ALTER TABLE public.recruiters
    ADD COLUMN profile_role public.user_role GENERATED ALWAYS AS ('hr'::public.user_role) STORED,
    DROP CONSTRAINT recruiters_id_fkey;
ALTER TABLE public.recruiters ADD CONSTRAINT recruiters_id_fkey
    FOREIGN KEY (id,profile_role) REFERENCES public.users(id,role) ON DELETE CASCADE;

ALTER POLICY "Users can view their own role" ON public.users TO authenticated
    USING (id = (SELECT auth.uid()));

-- Deactivated students cannot delete even previously unlinked uploads.
ALTER POLICY "Remove own unused PDFs" ON storage.objects TO authenticated
    USING (bucket_id='student-documents' AND owner_id=(SELECT auth.uid()::text)
        AND (SELECT EXISTS (SELECT FROM public.users WHERE id=(SELECT auth.uid()) AND is_active AND role='student'))
        AND recruvia_private.unlinked_student_document(name));
ALTER POLICY "Find own unused PDFs for cleanup" ON storage.objects TO authenticated
    USING (bucket_id='student-documents' AND owner_id=(SELECT auth.uid()::text)
        AND (SELECT EXISTS (SELECT FROM public.users WHERE id=(SELECT auth.uid()) AND is_active AND role='student'))
        AND storage.allow_any_operation(ARRAY['object.delete','object.delete_many'])
        AND recruvia_private.unlinked_student_document(name));

-- An append-only record of decisions. Keep IDs independent of login deletion.
CREATE TABLE recruvia_private.account_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject uuid NOT NULL,
    actor uuid NOT NULL,
    enabled boolean NOT NULL,
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 400),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (actor<>subject)
);
CREATE INDEX account_events_subject_idx ON recruvia_private.account_events(subject,id DESC);
ALTER TABLE recruvia_private.account_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.account_events FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.tpo_accounts(p_search text,p_filter text,p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 100000 OR p_search IS NULL OR length(p_search)>120
        OR p_filter IS NULL OR p_filter NOT IN ('all','student','hr','tpo','inactive','review')
        THEN RAISE invalid_parameter_value; END IF;

    WITH directory AS (
        SELECT u.id,u.email,u.role::text AS role,u.is_active AS active,
            coalesce(s.full_name,r.full_name) AS name,s.usn,r.company_name AS company,
            a.email_confirmed_at IS NOT NULL AS confirmed,
            a.deleted_at IS NOT NULL OR coalesce(a.banned_until>now(),false) AS restricted,
            lower(a.email) IS DISTINCT FROM lower(u.email) AS mismatch,
            CASE u.role WHEN 'tpo' THEN u.tpo_approved_at IS NOT NULL
                WHEN 'hr' THEN coalesce(r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL,false)
                ELSE s.academic_verified_at IS NOT NULL END AS approved,
            CASE u.role WHEN 'tpo' THEN true WHEN 'hr' THEN r.id IS NOT NULL ELSE s.id IS NOT NULL END AS profile
        FROM public.users u JOIN auth.users a ON a.id=u.id
        LEFT JOIN public.students s ON s.id=u.id LEFT JOIN public.recruiters r ON r.id=u.id
    ), directory_flags AS (
        SELECT *, (mismatch OR restricted OR NOT confirmed OR NOT profile OR (role='tpo' AND NOT approved)) AS review
        FROM directory
    ), matches AS (
        SELECT * FROM directory_flags WHERE
            (p_filter IN ('all',role) OR (p_filter='inactive' AND NOT active) OR (p_filter='review' AND review))
            AND strpos(lower(concat_ws(' ',email,name,usn,company)),lower(btrim(p_search)))>0
    ), page AS (
        SELECT * FROM matches ORDER BY email,id LIMIT 20 OFFSET p_page*20
    )
    SELECT jsonb_build_object(
        'count',(SELECT count(*) FROM matches),
        'total',(SELECT count(*) FROM directory_flags),
        'inactive',(SELECT count(*) FROM directory_flags WHERE NOT active),
        'review',(SELECT count(*) FROM directory_flags WHERE review),
        'unlinked',(SELECT count(*) FROM auth.users a WHERE NOT EXISTS (SELECT FROM public.users u WHERE u.id=a.id)),
        'rulebook',(SELECT max(version) FROM recruvia_private.placement_rulebooks),
        'rows',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('version',coalesce(last_event.id,0),
            'restorable',last_event.enabled IS FALSE) ORDER BY p.email,p.id)
            FROM page p LEFT JOIN LATERAL (
                SELECT id,enabled FROM recruvia_private.account_events e WHERE e.subject=p.id ORDER BY e.id DESC LIMIT 1
            ) last_event ON true),'[]')
    ) INTO result;
    RETURN result;
END $$;

CREATE FUNCTION recruvia_private.tpo_account_history(p_subject uuid,p_before bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    RETURN coalesce((SELECT jsonb_agg(e ORDER BY e.id DESC) FROM (
        SELECT h.id,h.enabled,h.reason,h.recorded_at,u.email AS actor FROM recruvia_private.account_events h
        LEFT JOIN public.users u ON u.id=h.actor
        WHERE h.subject=p_subject AND (p_before IS NULL OR h.id<p_before) ORDER BY h.id DESC LIMIT 10
    ) e),'[]');
END $$;

CREATE FUNCTION recruvia_private.set_account_access(p_subject uuid,p_version bigint,p_enabled boolean,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid:=auth.uid(); target public.users; last_event recruvia_private.account_events;
BEGIN
    PERFORM FROM public.users WHERE id=who AND is_active AND role='tpo' AND tpo_approved_at IS NOT NULL FOR SHARE;
    IF NOT FOUND OR who=p_subject THEN RAISE insufficient_privilege; END IF;
    IF p_enabled IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 400 OR p_reason !~ '[^[:space:]]'
        THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO target FROM public.users WHERE id=p_subject AND role IN ('student','hr') FOR UPDATE;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    SELECT * INTO last_event FROM recruvia_private.account_events WHERE subject=p_subject ORDER BY id DESC LIMIT 1;
    IF target.is_active IS NOT DISTINCT FROM p_enabled OR p_version IS DISTINCT FROM coalesce(last_event.id,0)
        THEN RAISE EXCEPTION USING ERRCODE='PAV01',MESSAGE='Account changed. Refresh before continuing.'; END IF;
    -- Do not override administrative holds, unconfirmed addresses or Auth bans.
    IF p_enabled AND (last_event.enabled IS DISTINCT FROM false OR NOT EXISTS (
        SELECT FROM auth.users a WHERE a.id=p_subject AND a.email_confirmed_at IS NOT NULL
        AND a.deleted_at IS NULL AND lower(a.email)=lower(target.email) AND (a.banned_until IS NULL OR a.banned_until<=now())))
        THEN RAISE insufficient_privilege; END IF;
    IF NOT p_enabled AND target.role='hr' AND EXISTS (
        SELECT FROM public.recruiters WHERE id=p_subject AND is_verified_by_tpo
    ) THEN
        PERFORM recruvia_private.review_recruiter(p_subject,false);
    END IF;
    UPDATE public.users SET is_active=p_enabled WHERE id=p_subject;
    INSERT INTO recruvia_private.account_events(subject,actor,enabled,reason) VALUES(p_subject,who,p_enabled,btrim(p_reason));
END $$;

CREATE FUNCTION public.tpo_accounts(p_search text,p_filter text,p_page integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.tpo_accounts(p_search,p_filter,p_page);
$$;
CREATE FUNCTION public.tpo_account_history(p_subject uuid,p_before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.tpo_account_history(p_subject,p_before);
$$;
CREATE FUNCTION public.set_account_access(p_subject uuid,p_version bigint,p_enabled boolean,p_reason text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.set_account_access(p_subject,p_version,p_enabled,p_reason);
$$;
REVOKE ALL ON FUNCTION public.tpo_accounts(text,text,integer),public.tpo_account_history(uuid,bigint),
    public.set_account_access(uuid,bigint,boolean,text),recruvia_private.tpo_accounts(text,text,integer),
    recruvia_private.tpo_account_history(uuid,bigint),recruvia_private.set_account_access(uuid,bigint,boolean,text)
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tpo_accounts(text,text,integer),public.tpo_account_history(uuid,bigint),
    public.set_account_access(uuid,bigint,boolean,text),recruvia_private.tpo_accounts(text,text,integer),
    recruvia_private.tpo_account_history(uuid,bigint),recruvia_private.set_account_access(uuid,bigint,boolean,text)
    TO authenticated;
