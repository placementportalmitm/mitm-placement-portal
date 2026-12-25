-- Support actions never modify eligibility, placement decisions, profile data or private practice.
CREATE TABLE recruvia_private.support_requests (
    student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    skill text NOT NULL CHECK (length(skill) BETWEEN 1 AND 100),
    requested_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE recruvia_private.support_cases (
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    signal text NOT NULL,
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    state text NOT NULL CHECK (state IN ('contacted','resolved','open','dismissed')),
    due date,
    scheduled boolean NOT NULL DEFAULT false,
    reminded_at timestamptz,
    actor uuid REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(student_id,signal),
    CHECK (NOT scheduled OR (due IS NOT NULL AND reminded_at IS NULL AND state IN ('open','contacted')))
);
CREATE INDEX support_actor_idx ON recruvia_private.support_cases(actor);
CREATE INDEX support_schedule_idx ON recruvia_private.support_cases(due) WHERE scheduled;
CREATE TABLE recruvia_private.support_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id uuid NOT NULL,
    signal text NOT NULL,
    action text NOT NULL,
    actor uuid REFERENCES public.users(id) ON DELETE SET NULL,
    due date,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY(student_id,signal) REFERENCES recruvia_private.support_cases(student_id,signal) ON DELETE CASCADE
);
CREATE INDEX support_history_idx ON recruvia_private.support_events(student_id,signal,id DESC);
CREATE INDEX support_event_actor_idx ON recruvia_private.support_events(actor);
ALTER TABLE recruvia_private.support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.support_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.support_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.support_requests,recruvia_private.support_cases,recruvia_private.support_events
    FROM PUBLIC,anon,authenticated,service_role;

-- A support message belongs to the student inbox and uses the existing private push queue.
ALTER TABLE public.student_notifications
    DROP CONSTRAINT student_notifications_kind_check,
    DROP CONSTRAINT placement_notice_shape,
    ADD CONSTRAINT student_notifications_kind_check CHECK (kind IN
        ('drive','deadline','shortlist','interview','offer','stage','drive_update','placement','announcement','support')),
    ADD CONSTRAINT placement_notice_shape CHECK (
        (kind='placement' AND job_id IS NULL AND event_kind IS NOT NULL AND event_kind IN ('suspended','restored','expired')
            AND placement_reason IS NOT NULL AND length(placement_reason) BETWEEN 1 AND 500)
        OR (kind<>'placement' AND (job_id IS NULL)=(kind IN ('announcement','support')) AND placement_reason IS NULL AND placement_until IS NULL)),
    ADD CONSTRAINT support_notice_shape CHECK (kind<>'support' OR (drive_summary IS NOT NULL AND event_kind IS NOT NULL));

-- Calculate current reasons from authoritative data. No stored list of students deemed at risk.
CREATE FUNCTION recruvia_private.support_snapshot(p_only uuid)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH people AS MATERIALIZED (
    SELECT s AS person, s.id, s.full_name, s.usn, s.graduation_year,
        public.academic_review_branch(s.branch,s.department) AS branch,
        s.academic_verified_at IS NOT NULL AS verified, s.is_placed,
        recruvia_private.profile_gaps_for_notifications(s.id) AS gaps,
        (SELECT count(*) FROM public.applications a WHERE a.student_id=s.id) AS applications
    FROM public.students s JOIN public.users u ON u.id=s.id AND u.role='student' AND u.is_active
    WHERE p_only IS NULL OR s.id=p_only
), drives AS MATERIALIZED (
    SELECT j AS drive, j.id, j.title, j.deadline, r.company_name
    FROM public.jobs j JOIN public.recruiters r ON r.id=j.recruiter_id
    JOIN public.users u ON u.id=r.id
    WHERE j.is_active AND j.cancelled_at IS NULL AND j.deadline>statement_timestamp()
      AND r.is_verified_by_tpo AND r.approval_reviewed_at IS NOT NULL AND u.role='hr' AND u.is_active
), qualified AS MATERIALIZED (
    SELECT s.id AS student_id,d.id,d.title,d.company_name,d.deadline, a.id IS NOT NULL AS applied
    FROM people s CROSS JOIN drives d LEFT JOIN public.applications a ON a.student_id=s.id AND a.job_id=d.id
    WHERE s.verified AND NOT s.is_placed AND cardinality(s.gaps)=0
      AND cardinality(recruvia_private.drive_rejection_reasons(s.person,true,d.drive,statement_timestamp()))=0
), reasons AS (
    SELECT id,'profile:'||md5(gaps::text) AS signal,'profile' AS kind,
        'Complete your profile and check these items. '||array_to_string(gaps,', ') AS message,
        NULL::uuid AS job_id,NULL::timestamptz AS ends_at
    FROM people WHERE cardinality(gaps)>0 AND NOT is_placed
    UNION ALL
    SELECT id,'verification','verification','Your academic records are awaiting placement office review. Check your profile for corrections.',
        NULL,NULL FROM people WHERE NOT verified AND cardinality(gaps)=0 AND NOT is_placed
    UNION ALL
    SELECT q.student_id,'drive:'||q.id,'drive',
        'You meet the requirements for '||q.company_name||' · '||q.title||'. Review the drive and apply if interested.',
        q.id,q.deadline FROM qualified q WHERE NOT q.applied
    UNION ALL
    SELECT r.student_id,'skill:'||r.id,'skill',
        'You requested help with '||r.skill||'. Open Skill Gap Analysis for study materials and revision practice, or contact the placement office.',
        NULL,NULL FROM recruvia_private.support_requests r JOIN people p ON r.student_id=p.id
), signals AS (
    SELECT x.*,c.state,c.version,c.due,c.scheduled,c.reminded_at,c.updated_at
    FROM reasons x LEFT JOIN recruvia_private.support_cases c ON (c.student_id,c.signal)=(x.id,x.signal)
)
SELECT jsonb_build_object('id',s.id,'name',s.full_name,'usn',s.usn,'branch',s.branch,
    'batch',s.graduation_year,'applications',s.applications,'placed',s.is_placed,'verified',s.verified,
    'complete',cardinality(s.gaps)=0,'eligible',coalesce(q.eligible,0),'participating',coalesce(q.applied,0),
    'signals',coalesce(x.signals,'[]'::jsonb))
FROM people s LEFT JOIN (
    SELECT student_id,count(*) eligible,count(*) FILTER (WHERE applied) applied FROM qualified GROUP BY student_id
) q ON q.student_id=s.id LEFT JOIN (
    SELECT id,jsonb_agg(jsonb_build_object('key',signal,'kind',kind,'message',message,'job',job_id,'deadline',ends_at,
        'state',coalesce(state,'open'),'version',version,'due',due,'scheduled',coalesce(scheduled,false),
        'reminded',reminded_at,'updated',updated_at) ORDER BY ends_at NULLS FIRST,signal) AS signals
    FROM signals GROUP BY id
) x ON x.id=s.id ORDER BY s.full_name,s.id;
$$;
REVOKE ALL ON FUNCTION recruvia_private.support_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.support_action(
    p_student uuid,p_key text,p_version uuid,p_action text,p_due date,p_actor uuid
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
    target jsonb;
    previous recruvia_private.support_cases%ROWTYPE;
    new_state text;
    today date:=(statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::date;
    send_now boolean:=p_action IN ('send','automatic');
BEGIN
    IF p_student IS NULL OR p_key IS NULL OR p_action IS NULL OR p_action NOT IN
       ('contact','resolve','reopen','schedule','send','automatic','dismiss','cancel') THEN RAISE invalid_parameter_value; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_student::text,510));
    SELECT * INTO previous FROM recruvia_private.support_cases WHERE student_id=p_student AND signal=p_key FOR UPDATE;
    IF previous.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Refresh this case' USING ERRCODE='PT409'; END IF;
    SELECT item INTO target FROM recruvia_private.support_snapshot(p_student) report,
        LATERAL jsonb_array_elements(report->'signals') item WHERE item->>'key'=p_key;
    IF target IS NULL AND p_action<>'cancel' THEN RAISE EXCEPTION 'Reason cleared' USING ERRCODE='PT409'; END IF;
    IF p_action='dismiss' AND target->>'kind' IS DISTINCT FROM 'drive' THEN RAISE insufficient_privilege; END IF;
    IF p_action='cancel' AND NOT coalesce(previous.scheduled,false) THEN RAISE invalid_parameter_value; END IF;
    IF previous.state='dismissed' OR ((previous.state IS NOT DISTINCT FROM 'resolved') <> (p_action='reopen') AND p_action<>'dismiss')
        THEN RAISE EXCEPTION 'Case closed or changed' USING ERRCODE='PT409'; END IF;
    IF (send_now OR p_action='schedule') AND previous.reminded_at IS NOT NULL THEN
        RAISE EXCEPTION 'Already sent' USING ERRCODE='PT409';
    END IF;
    IF (p_due IS NOT NULL AND (p_action NOT IN ('contact','schedule') OR p_due<today OR p_due>today+90)) OR
        (p_action='schedule' AND (p_due IS NULL OR p_due<=today OR
          (p_due+time '09:00') AT TIME ZONE 'Asia/Kolkata'>=(target->>'deadline')::timestamptz))
        THEN RAISE invalid_parameter_value; END IF;
    new_state:=CASE WHEN p_action='dismiss' THEN 'dismissed' WHEN p_action='resolve' THEN 'resolved'
        WHEN p_action='reopen' THEN 'open' WHEN p_action IN ('schedule','cancel') THEN coalesce(previous.state,'open')
        ELSE 'contacted' END;
    INSERT INTO recruvia_private.support_cases(student_id,signal,state,due,scheduled,reminded_at,actor)
    VALUES (p_student,p_key,new_state,p_due,p_action='schedule',
        CASE WHEN send_now THEN clock_timestamp() ELSE previous.reminded_at END,p_actor)
    ON CONFLICT(student_id,signal) DO UPDATE SET state=excluded.state,version=excluded.version,due=excluded.due,
        scheduled=excluded.scheduled,reminded_at=excluded.reminded_at,actor=excluded.actor,updated_at=clock_timestamp();
    IF send_now THEN
        INSERT INTO public.student_notifications(student_id,kind,event_kind,drive_summary)
        VALUES(p_student,'support',target->>'kind',target->>'message');
    END IF;
    INSERT INTO recruvia_private.support_events(student_id,signal,action,actor,due)
        VALUES(p_student,p_key,p_action,p_actor,p_due);
END $$;
REVOKE ALL ON FUNCTION recruvia_private.support_action(uuid,text,uuid,text,date,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.tpo_support(p_action text,p_student uuid,p_key text,p_version uuid,p_due date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid:=auth.uid(); result jsonb;
BEGIN
    IF who IS NULL OR NOT public.is_approved_tpo() THEN RAISE insufficient_privilege; END IF;
    IF p_action='list' THEN
        SELECT coalesce(jsonb_agg(row_data),'[]'::jsonb) INTO result FROM recruvia_private.support_snapshot(NULL) row_data;
        RETURN jsonb_build_object('checked',statement_timestamp(),'rows',result);
    ELSIF p_action='history' THEN
        SELECT coalesce(jsonb_agg(e ORDER BY e.id DESC),'[]'::jsonb) INTO result FROM (
            SELECT h.id,h.action,h.due,h.occurred_at,CASE WHEN h.actor=h.student_id THEN 'Student'
                ELSE coalesce(u.email,'Former officer') END AS recorded_by
            FROM recruvia_private.support_events h LEFT JOIN public.users u ON u.id=h.actor
            WHERE h.student_id=p_student AND h.signal=p_key ORDER BY h.id DESC LIMIT 30
        ) e;
        RETURN result;
    ELSIF p_action IN ('contact','resolve','reopen','send','schedule','cancel') THEN
        PERFORM recruvia_private.support_action(p_student,p_key,p_version,p_action,p_due,who);
        RETURN 'true'::jsonb;
    ELSE RAISE invalid_parameter_value;
    END IF;
END $$;
CREATE FUNCTION public.tpo_support(p_action text DEFAULT 'list',p_student uuid DEFAULT NULL,
    p_key text DEFAULT NULL,p_version uuid DEFAULT NULL,p_due date DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.tpo_support($1,$2,$3,$4,$5);
$$;

-- No student ID input. The student chooses one missing required skill and may withdraw it.
CREATE FUNCTION recruvia_private.my_support(p_action text,p_job uuid,p_skill text,p_version uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    who uuid:=auth.uid();
    request recruvia_private.support_requests%ROWTYPE;
    result jsonb;
    listed text;
BEGIN
    SELECT s.extracted_skills_text INTO listed FROM public.students s JOIN public.users u ON u.id=s.id
        WHERE u.id=who AND u.role='student' AND u.is_active;
    IF NOT FOUND OR who IS NULL THEN RAISE insufficient_privilege; END IF;
    IF p_action IS NULL OR p_action NOT IN ('read','request','withdraw','dismiss') THEN RAISE invalid_parameter_value; END IF;
    IF p_action<>'read' THEN PERFORM pg_advisory_xact_lock(hashtextextended(who::text,510)); END IF;
    IF p_action='request' THEN
        IF p_skill IS NULL OR length(p_skill) NOT BETWEEN 1 AND 100 OR NOT recruvia_private.student_can_view_drive(p_job)
            OR NOT EXISTS (SELECT FROM public.jobs j, LATERAL unnest(j.required_skills) r(s),
                LATERAL regexp_split_to_table(s,'[,;|[:cntrl:]]+') t(v)
                WHERE j.id=p_job AND btrim(v)=p_skill AND j.cancelled_at IS NULL AND btrim(v)<>'')
            OR EXISTS (SELECT FROM regexp_split_to_table(coalesce(listed,''),'[,;|[:cntrl:]]+') t(v)
                WHERE recruvia_private.quiz_skill(v)=recruvia_private.quiz_skill(p_skill))
            THEN RAISE invalid_parameter_value; END IF;
        INSERT INTO recruvia_private.support_requests(student_id,skill) VALUES(who,p_skill)
            ON CONFLICT(student_id) DO NOTHING;
        IF NOT FOUND THEN RAISE EXCEPTION 'Request already exists' USING ERRCODE='PT409'; END IF;
    ELSIF p_action='withdraw' THEN
        DELETE FROM recruvia_private.support_requests WHERE student_id=who AND id=p_version;
        IF NOT FOUND THEN RAISE EXCEPTION 'Request changed' USING ERRCODE='PT409'; END IF;
        UPDATE recruvia_private.support_cases SET scheduled=false,due=NULL,state='resolved',updated_at=now(),version=gen_random_uuid()
            WHERE student_id=who AND signal='skill:'||p_version;
        IF FOUND THEN INSERT INTO recruvia_private.support_events(student_id,signal,action,actor)
            VALUES(who,'skill:'||p_version,'withdraw',who); END IF;
    ELSIF p_action='dismiss' THEN
        PERFORM recruvia_private.support_action(who,'drive:'||p_job,p_version,'dismiss',NULL,who);
    END IF;
    SELECT * INTO request FROM recruvia_private.support_requests WHERE student_id=who;
    SELECT jsonb_build_object('request',request.id,'skill',request.skill,'signals',
        coalesce((SELECT jsonb_agg(item-'scheduled'-'due'-'updated'-'reminded'-'state')
          FROM jsonb_array_elements(row_data->'signals') item
          WHERE item->>'state'<>'dismissed'),'[]'::jsonb))
        INTO result FROM recruvia_private.support_snapshot(who) row_data;
    RETURN result;
END $$;
CREATE FUNCTION public.my_support(p_action text DEFAULT 'read',p_job uuid DEFAULT NULL,p_skill text DEFAULT NULL,p_version uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.my_support($1,$2,$3,$4);
$$;

REVOKE ALL ON FUNCTION public.my_support(text,uuid,text,uuid),recruvia_private.my_support(text,uuid,text,uuid),
    public.tpo_support(text,uuid,text,uuid,date),recruvia_private.tpo_support(text,uuid,text,uuid,date)
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_support(text,uuid,text,uuid),recruvia_private.my_support(text,uuid,text,uuid),
    public.tpo_support(text,uuid,text,uuid,date),recruvia_private.tpo_support(text,uuid,text,uuid,date) TO authenticated;

-- Each scheduled reminder is a single staff decision. Recheck officer, student, deadline and case before dispatch.
CREATE FUNCTION recruvia_private.deliver_support()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c recruvia_private.support_cases%ROWTYPE; sent integer:=0;
BEGIN
    IF NOT pg_try_advisory_xact_lock(510,510) THEN RETURN 0; END IF;
    FOR c IN SELECT * FROM recruvia_private.support_cases WHERE scheduled
        AND due+time '09:00' <= (statement_timestamp() AT TIME ZONE 'Asia/Kolkata')
        ORDER BY due,student_id LIMIT 100
    LOOP
        BEGIN
            PERFORM pg_advisory_xact_lock(hashtextextended(c.student_id::text,510));
            IF NOT EXISTS(SELECT FROM public.users WHERE id=c.actor AND role='tpo' AND is_active AND tpo_approved_at IS NOT NULL)
                OR NOT EXISTS(SELECT FROM recruvia_private.support_snapshot(c.student_id) row_data,
                    LATERAL jsonb_array_elements(row_data->'signals') item WHERE item->>'key'=c.signal) THEN
                PERFORM recruvia_private.support_action(c.student_id,c.signal,c.version,'cancel',NULL,NULL);
            ELSE
                PERFORM recruvia_private.support_action(c.student_id,c.signal,c.version,'automatic',NULL,c.actor);
                sent:=sent+1;
            END IF;
        EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
        END;
    END LOOP;
    RETURN sent;
END $$;
REVOKE ALL ON FUNCTION recruvia_private.deliver_support() FROM PUBLIC,anon,authenticated,service_role;
SELECT cron.schedule('recruvia-placement-support','*/10 * * * *','SELECT recruvia_private.deliver_support()');
NOTIFY pgrst, 'reload schema';
