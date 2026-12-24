-- One explicitly shared, revision-pinned snapshot per application. Unshared previews stay in memory.
CREATE TABLE recruvia_private.application_projects (
    application_id uuid PRIMARY KEY REFERENCES public.applications(id) ON DELETE CASCADE,
    recipient uuid NOT NULL REFERENCES public.recruiters(id) ON DELETE CASCADE,
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    shared_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    payload text NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 16000),
    signature text NOT NULL CHECK (signature ~ '^[a-f0-9]{64}$')
);
ALTER TABLE recruvia_private.application_projects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.application_projects FROM PUBLIC, anon, authenticated, service_role;

-- Consent to one recruiter does not transfer to the next. Remove on cancellation too.
CREATE FUNCTION recruvia_private.clear_drive_projects()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    DELETE FROM recruvia_private.application_projects p
    USING public.applications a WHERE a.job_id=OLD.id AND a.id=p.application_id;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION recruvia_private.clear_drive_projects() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER clear_drive_projects AFTER UPDATE OF recruiter_id, cancelled_at ON public.jobs
FOR EACH ROW WHEN (OLD.recruiter_id IS DISTINCT FROM NEW.recruiter_id
    OR (OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL))
EXECUTE FUNCTION recruvia_private.clear_drive_projects();

-- The Next.js handler additionally authenticates the exact payload against the student ID.
-- Never display client-supplied JSON from this RPC without verifying the signature.
CREATE FUNCTION recruvia_private.application_project(
    p_application uuid, p_action text, p_expected uuid, p_recipient uuid, p_payload text, p_signature text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := auth.uid();
    student uuid;
    drive uuid;
    assigned uuid;
    active_drive boolean;
    company text;
    owner_access boolean;
    approved boolean;
    snapshot recruvia_private.application_projects%ROWTYPE;
BEGIN
    IF actor IS NULL OR p_action IS NULL OR p_action NOT IN ('read','share','remove') THEN
        RAISE insufficient_privilege;
    END IF;
    SELECT a.student_id,a.job_id INTO student,drive FROM public.applications a WHERE a.id=p_application;
    IF NOT FOUND OR NOT EXISTS(SELECT FROM public.users WHERE id=student AND role='student' AND is_active)
    THEN RAISE insufficient_privilege; END IF;
    owner_access := actor = student;
    IF NOT owner_access AND (p_action <> 'read' OR NOT recruvia_private.approved_drive_owner(drive))
    THEN RAISE insufficient_privilege; END IF;

    IF p_action <> 'read' THEN
        -- Serialize replacements and wait for any concurrent drive reassignment.
        PERFORM 1 FROM public.jobs WHERE id=drive FOR SHARE;
        PERFORM 1 FROM public.applications WHERE id=p_application AND student_id=student AND job_id=drive FOR UPDATE;
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    END IF;

    SELECT j.recruiter_id,j.cancelled_at IS NULL,r.company_name,
        coalesce(r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND u.role='hr' AND u.is_active,false)
    INTO assigned,active_drive,company,approved
    FROM public.jobs j LEFT JOIN public.recruiters r ON r.id=j.recruiter_id
    LEFT JOIN public.users u ON u.id=r.id WHERE j.id=drive;
    IF NOT FOUND OR (NOT owner_access AND (NOT active_drive OR NOT approved OR actor IS DISTINCT FROM assigned))
    THEN RAISE insufficient_privilege; END IF;

    SELECT * INTO snapshot FROM recruvia_private.application_projects
    WHERE application_id=p_application AND (owner_access OR recipient=actor);
    IF p_action <> 'read' AND snapshot.version IS DISTINCT FROM p_expected THEN
        RAISE EXCEPTION USING ERRCODE='PGR01', MESSAGE='Project version changed';
    END IF;
    IF p_action='remove' THEN
        IF snapshot.version IS NULL THEN RAISE insufficient_privilege; END IF;
        DELETE FROM recruvia_private.application_projects WHERE application_id=p_application;
        snapshot := NULL;
    ELSIF p_action='share' THEN
        IF NOT active_drive OR NOT approved OR p_recipient IS DISTINCT FROM assigned THEN
            RAISE EXCEPTION USING ERRCODE='PGR01', MESSAGE='Recruiter changed';
        END IF;
        IF p_payload IS NULL OR octet_length(p_payload) NOT BETWEEN 1 AND 16000 OR
           p_signature IS NULL OR p_signature !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value; END IF;
        INSERT INTO recruvia_private.application_projects(application_id,recipient,payload,signature)
        VALUES(p_application,assigned,p_payload,p_signature)
        ON CONFLICT(application_id) DO UPDATE SET recipient=excluded.recipient, version=excluded.version,
            payload=excluded.payload, signature=excluded.signature, shared_at=excluded.shared_at
        RETURNING * INTO snapshot;
    END IF;
    RETURN jsonb_build_object('owner',student,'recipient',CASE WHEN active_drive AND approved THEN assigned END,
        'company',company,'version',snapshot.version,'shared_at',snapshot.shared_at,
        'payload',snapshot.payload,'signature',snapshot.signature);
END $$;

CREATE FUNCTION public.application_project(
    p_application uuid, p_action text, p_expected uuid DEFAULT NULL, p_recipient uuid DEFAULT NULL,
    p_payload text DEFAULT NULL, p_signature text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT recruvia_private.application_project($1,$2,$3,$4,$5,$6); $$;
REVOKE ALL ON FUNCTION public.application_project(uuid,text,uuid,uuid,text,text),
    recruvia_private.application_project(uuid,text,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.application_project(uuid,text,uuid,uuid,text,text),
    recruvia_private.application_project(uuid,text,uuid,uuid,text,text) TO authenticated;
