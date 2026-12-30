-- Student-only daily study settings and task completions. Quiz grades stay in the quiz journal.
CREATE TABLE recruvia_private.preparation_settings (
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    minutes int NOT NULL CHECK (minutes IN (30,60,90)),
    deadline date,
    focus text,
    PRIMARY KEY(student_id,job_id)
);
CREATE TABLE recruvia_private.preparation_activity (
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    day date NOT NULL,
    skill text NOT NULL,
    learned boolean NOT NULL DEFAULT false,
    exercised boolean NOT NULL DEFAULT false,
    PRIMARY KEY(student_id,job_id,day,skill)
);
CREATE INDEX preparation_settings_job ON recruvia_private.preparation_settings(job_id);
CREATE INDEX preparation_activity_job ON recruvia_private.preparation_activity(job_id);
ALTER TABLE recruvia_private.preparation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruvia_private.preparation_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.preparation_settings,recruvia_private.preparation_activity FROM PUBLIC,anon,authenticated,service_role;

-- Keep operators such as + and # meaningful while normalising formatting differences.
CREATE FUNCTION recruvia_private.practice_stem(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
    SELECT btrim(regexp_replace(lower(value),'[[:space:]?!.,:;"()]+',' ','g'))
$$;
REVOKE ALL ON FUNCTION recruvia_private.practice_stem(text) FROM PUBLIC,anon,authenticated,service_role;

-- A missed topic stays in the queue until a later quiz demonstrates it correctly.
CREATE FUNCTION recruvia_private.revision_topics(p_job uuid,p_skill text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
    WITH recent AS (
        SELECT DISTINCT ON (lower(btrim(q->>'topic'))) q, graded_at,
            (q->>'correct')::int=answers[n::int] AS solved
        FROM recruvia_private.skill_quizzes s
        CROSS JOIN LATERAL jsonb_array_elements(s.questions) WITH ORDINALITY AS items(q,n)
        WHERE s.student_id=auth.uid() AND s.job_id=p_job AND s.skill=p_skill AND s.graded_at IS NOT NULL
        ORDER BY lower(btrim(q->>'topic')),graded_at DESC,solved,n
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('topic',q->>'topic','exercise',q->>'revision')
        ORDER BY graded_at,q->>'topic'),'[]'::jsonb)
    FROM (SELECT q,graded_at FROM recent WHERE NOT solved ORDER BY graded_at,q->>'topic' LIMIT 5) AS unresolved
$$;
REVOKE ALL ON FUNCTION recruvia_private.revision_topics(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.student_preparation(p_job uuid,p_revision text,p_action text,p_day date,
    p_skill text,p_done boolean,p_minutes int,p_deadline date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    who uuid:=auth.uid();
    today date:=(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date;
    context jsonb;
    prefs jsonb;
    activities jsonb;
    practice jsonb;
    interviews jsonb;
    interview_day date;
BEGIN
    IF who IS NULL THEN RAISE insufficient_privilege; END IF;
    context:=recruvia_private.student_skill_plan(p_job,'read',NULL,NULL,NULL,NULL,NULL);
    IF (context->>'revision') IS DISTINCT FROM p_revision OR
        (p_action IS DISTINCT FROM 'read' AND p_day IS DISTINCT FROM today)
    THEN RAISE EXCEPTION 'Reopen preparation' USING ERRCODE='PT409'; END IF;
    IF p_skill IS NOT NULL AND (length(p_skill) NOT BETWEEN 1 AND 100 OR NOT EXISTS (
        SELECT FROM jsonb_array_elements_text(context->'required') r(s),
        LATERAL regexp_split_to_table(s,'[,;|[:cntrl:]]+') t(v) WHERE btrim(v)=p_skill
    )) THEN RAISE invalid_parameter_value; END IF;
    IF p_action='settings' THEN
        IF p_minutes IS NULL OR p_minutes NOT IN (30,60,90) OR p_deadline<today OR p_deadline>today+365
        THEN RAISE invalid_parameter_value; END IF;
        INSERT INTO recruvia_private.preparation_settings VALUES(who,p_job,p_minutes,p_deadline,p_skill)
        ON CONFLICT(student_id,job_id) DO UPDATE SET minutes=p_minutes,deadline=p_deadline,focus=p_skill;
    ELSIF p_action IN ('learn','exercise') THEN
        IF p_done IS NULL OR p_skill IS NULL THEN RAISE invalid_parameter_value; END IF;
        INSERT INTO recruvia_private.preparation_activity AS a VALUES(who,p_job,today,p_skill,
            p_action='learn' AND p_done,p_action='exercise' AND p_done)
        ON CONFLICT(student_id,job_id,day,skill) DO UPDATE SET
            learned=CASE WHEN p_action='learn' THEN p_done ELSE a.learned END,
            exercised=CASE WHEN p_action='exercise' THEN p_done ELSE a.exercised END;
    ELSIF p_action IS DISTINCT FROM 'read' THEN RAISE invalid_parameter_value; END IF;

    SELECT jsonb_build_object('minutes',minutes,'deadline',deadline,'focus',focus) INTO prefs
    FROM recruvia_private.preparation_settings WHERE student_id=who AND job_id=p_job;
    SELECT jsonb_agg(jsonb_build_object('day',day,'skill',skill,'learned',learned,'exercised',exercised)
        ORDER BY day DESC,skill) INTO activities FROM recruvia_private.preparation_activity
    WHERE student_id=who AND job_id=p_job AND day>today-28 AND (learned OR exercised);

    -- Keep the last grade on each study day. Several quizzes on one day cannot prove later recall.
    WITH daily AS (
        SELECT DISTINCT ON (skill,(graded_at AT TIME ZONE 'Asia/Kolkata')::date)
            skill,score,(graded_at AT TIME ZONE 'Asia/Kolkata')::date AS day
        FROM recruvia_private.skill_quizzes WHERE student_id=who AND job_id=p_job AND graded_at IS NOT NULL
        ORDER BY skill,(graded_at AT TIME ZONE 'Asia/Kolkata')::date DESC,graded_at DESC
    ), ranked AS (
        SELECT *,row_number() OVER(PARTITION BY skill ORDER BY day DESC) AS pos FROM daily
    ), history AS (
        SELECT skill,jsonb_agg(jsonb_build_object('day',day,'score',score) ORDER BY day DESC) AS scores
        FROM ranked WHERE pos<=28 GROUP BY skill
    ), active AS (
        SELECT skill FROM recruvia_private.skill_quizzes WHERE student_id=who AND job_id=p_job AND graded_at IS NULL AND revision=p_revision
    )
    SELECT jsonb_agg(jsonb_build_object('skill',coalesce(h.skill,a.skill),'active',a.skill IS NOT NULL,
        'scores',coalesce(h.scores,'[]'::jsonb),'topics',recruvia_private.revision_topics(p_job,coalesce(h.skill,a.skill))))
    INTO practice FROM history h FULL JOIN active a USING(skill);

    SELECT (interview_at AT TIME ZONE 'Asia/Kolkata')::date INTO interview_day FROM public.applications
    WHERE job_id=p_job AND student_id=who AND status='interviewing' AND interview_at>now();
    -- No question, answer, feedback text, or identifiers are needed for interview coaching.
    WITH rounds AS (
        SELECT m.track,m.reviews,m.completed_at,row_number() OVER(PARTITION BY m.track ORDER BY m.completed_at DESC) n
        FROM recruvia_private.mock_interviews m JOIN public.applications a ON a.id=m.application_id
        WHERE a.job_id=p_job AND a.student_id=who AND m.reviews->0 ? 'coach'
    )
    SELECT jsonb_agg(jsonb_build_object('track',track,'skill',r#>>'{coach,skill}',
        'marks',coalesce(r#>'{retry,coach,marks}',r#>'{coach,marks}'),
        'day',(completed_at AT TIME ZONE 'Asia/Kolkata')::date) ORDER BY completed_at DESC)
    INTO interviews FROM rounds CROSS JOIN LATERAL jsonb_array_elements(reviews) t(r) WHERE n<=3;

    RETURN jsonb_build_object('today',today,'settings',prefs,'interview',interview_day,
        'activity',coalesce(activities,'[]'),'practice',coalesce(practice,'[]'),'signals',coalesce(interviews,'[]'));
END;
$$;
CREATE FUNCTION public.student_preparation(p_job uuid,p_revision text,p_action text DEFAULT 'read',p_day date DEFAULT NULL,
    p_skill text DEFAULT NULL,p_done boolean DEFAULT NULL,p_minutes int DEFAULT NULL,p_deadline date DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.student_preparation(p_job,p_revision,p_action,p_day,p_skill,p_done,p_minutes,p_deadline);
$$;
REVOKE ALL ON FUNCTION public.student_preparation(uuid,text,text,date,text,boolean,int,date),
    recruvia_private.student_preparation(uuid,text,text,date,text,boolean,int,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.student_preparation(uuid,text,text,date,text,boolean,int,date),
    recruvia_private.student_preparation(uuid,text,text,date,text,boolean,int,date) TO authenticated;

CREATE OR REPLACE FUNCTION recruvia_private.skill_assessment(p_job uuid,p_skill text,p_revision text,p_action text,
    p_attempt uuid,p_questions jsonb,p_answers integer[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
    who uuid:=auth.uid();
    target text:=recruvia_private.quiz_skill(p_skill);
    context jsonb;
    current_quiz recruvia_private.skill_quizzes%ROWTYPE;
    previous recruvia_private.skill_quizzes%ROWTYPE;
    item jsonb;
    result jsonb;
    history jsonb;
    next_level text;
    total integer;
    points integer;
    selected jsonb;
BEGIN
    IF who IS NULL OR p_skill IS NULL OR length(p_skill)>100 OR target='' OR p_action IS NULL
        OR p_action NOT IN ('read','create','submit') THEN RAISE invalid_parameter_value; END IF;
    IF p_action<>'read' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(who::text||p_job::text||target,55));
    END IF;
    context:=recruvia_private.student_skill_plan(p_job,'read',NULL,NULL,NULL,NULL,NULL);
    IF (context->>'revision') IS DISTINCT FROM p_revision THEN
        RAISE EXCEPTION 'Reload the drive' USING ERRCODE='PT409';
    END IF;
    IF NOT EXISTS(SELECT FROM jsonb_array_elements_text(context->'required') r(s),
        LATERAL regexp_split_to_table(s,'[,;|[:cntrl:]]+') t(v) WHERE btrim(v)=p_skill)
    THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO current_quiz FROM recruvia_private.skill_quizzes
    WHERE student_id=who AND job_id=p_job AND skill=target AND graded_at IS NULL AND revision=p_revision;
    IF p_action='submit' THEN
        IF current_quiz.id IS NULL OR current_quiz.id IS DISTINCT FROM p_attempt THEN
            RAISE EXCEPTION 'Quiz already graded or changed' USING ERRCODE='PT409';
        END IF;
        IF array_ndims(p_answers) IS DISTINCT FROM 1 OR array_lower(p_answers,1)<>1 OR cardinality(p_answers)<>5
            OR EXISTS(SELECT FROM unnest(p_answers) t(v) WHERE v IS NULL OR v NOT BETWEEN 0 AND 3)
        THEN RAISE invalid_parameter_value; END IF;
        SELECT count(*)::int*20 INTO points FROM jsonb_array_elements(current_quiz.questions)
            WITH ORDINALITY t(q,n) WHERE (q->>'correct')::int=p_answers[n::int];
        UPDATE recruvia_private.skill_quizzes SET answers=p_answers,score=points,graded_at=clock_timestamp()
        WHERE id=current_quiz.id;
        current_quiz:=NULL;
    END IF;

    SELECT * INTO previous FROM recruvia_private.skill_quizzes
        WHERE student_id=who AND job_id=p_job AND skill=target AND graded_at IS NOT NULL
        ORDER BY graded_at DESC LIMIT 1;
    SELECT coalesce(jsonb_agg(jsonb_build_object('at',graded_at,'score',score,'level',level)
        ORDER BY graded_at DESC),'[]') INTO history
    FROM (SELECT graded_at,score,level FROM recruvia_private.skill_quizzes WHERE student_id=who
        AND job_id=p_job AND skill=target AND graded_at IS NOT NULL ORDER BY graded_at DESC LIMIT 10) recent;
    SELECT count(*) INTO total FROM recruvia_private.skill_quizzes
        WHERE student_id=who AND job_id=p_job AND skill=target AND graded_at IS NOT NULL;
    next_level:=CASE WHEN previous.score>=80 AND (history->1->>'score')::int>=80 THEN 'Challenge'
        WHEN previous.score>=60 THEN 'Applied' ELSE 'Foundation' END;

    IF p_action='create' THEN
        IF current_quiz.id IS NOT NULL OR previous.id IS DISTINCT FROM p_attempt THEN
            RAISE EXCEPTION 'Practice changed' USING ERRCODE='PT409';
        END IF;
        -- A listed skill may still need revision. Keep the published skill and profile checks.
        IF btrim(context->>'listed')='' THEN RAISE invalid_parameter_value; END IF;
        IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array' OR octet_length(p_questions::text)>30000
            OR jsonb_array_length(p_questions)<>5 OR (SELECT count(DISTINCT recruvia_private.practice_stem(v->>'question'))
            FROM jsonb_array_elements(p_questions) q(v))<>5 THEN RAISE invalid_parameter_value; END IF;
        FOR item IN SELECT value FROM jsonb_array_elements(p_questions) LOOP
            IF jsonb_typeof(item) IS DISTINCT FROM 'object'
                OR (item-ARRAY['topic','question','choices','correct','explanation','revision'])<>'{}'
                OR EXISTS(SELECT FROM unnest(ARRAY['topic','question','explanation','revision']) f(k)
                    WHERE jsonb_typeof(item->k) IS DISTINCT FROM 'string' OR length(btrim(item->>k)) NOT BETWEEN 1 AND 700)
                OR jsonb_typeof(item->'choices') IS DISTINCT FROM 'array'
                OR coalesce(item->'correct','null') NOT IN ('0','1','2','3')
            THEN RAISE invalid_parameter_value; END IF;
            IF jsonb_array_length(item->'choices')<>4 OR EXISTS(SELECT FROM jsonb_array_elements(item->'choices') t(c)
                WHERE jsonb_typeof(c)<>'string' OR length(btrim(c#>>'{}')) NOT BETWEEN 1 AND 280)
                OR (SELECT count(DISTINCT lower(btrim(v))) FROM jsonb_array_elements_text(item->'choices') t(v))<>4
            THEN RAISE invalid_parameter_value; END IF;
        END LOOP;
        -- Never save an already issued prompt, including older rounds and stale in-progress sets.
        IF EXISTS (
            SELECT FROM recruvia_private.skill_quizzes s
            CROSS JOIN LATERAL jsonb_array_elements(s.questions) old(q)
            JOIN jsonb_array_elements(p_questions) fresh(q) ON
                recruvia_private.practice_stem(old.q->>'question')=recruvia_private.practice_stem(fresh.q->>'question')
            WHERE s.student_id=who AND s.job_id=p_job AND s.skill=target
        ) THEN RAISE EXCEPTION 'Repeated practice question' USING ERRCODE='PT422'; END IF;
        IF EXISTS (
            SELECT FROM jsonb_array_elements(recruvia_private.revision_topics(p_job,target)) WITH ORDINALITY t(gap,n)
            WHERE n<=2 AND NOT EXISTS(SELECT FROM jsonb_array_elements(p_questions) fresh(q)
                WHERE lower(btrim(q->>'topic'))=lower(btrim(gap->>'topic')))
        ) THEN RAISE EXCEPTION 'Revisit missed topics' USING ERRCODE='PT422'; END IF;
        DELETE FROM recruvia_private.skill_quizzes WHERE student_id=who AND job_id=p_job AND skill=target
            AND graded_at IS NULL AND revision<>p_revision;
        INSERT INTO recruvia_private.skill_quizzes(student_id,job_id,skill,revision,level,questions)
        VALUES(who,p_job,target,p_revision,next_level,p_questions) RETURNING * INTO current_quiz;
    END IF;

    -- No keys, hints or explanations leave the database before grading.
    IF current_quiz.id IS NOT NULL THEN
        SELECT jsonb_agg(jsonb_build_object('question',q->'question','choices',q->'choices') ORDER BY n)
        INTO selected FROM jsonb_array_elements(current_quiz.questions) WITH ORDINALITY t(q,n);
    END IF;
    result:=jsonb_build_object('level',next_level,'total',total,'history',history,
        'active',CASE WHEN current_quiz.id IS NOT NULL THEN jsonb_build_object('id',current_quiz.id,
            'level',current_quiz.level,'questions',selected) END,
        'last',CASE WHEN previous.id IS NOT NULL THEN jsonb_build_object('id',previous.id,'level',previous.level,
            'questions',previous.questions,'answers',previous.answers,'score',previous.score) END);
    IF current_quiz.id IS NULL THEN
        result:=result || jsonb_build_object('topics',recruvia_private.revision_topics(p_job,target),
            'recentPrompts',coalesce((SELECT jsonb_agg(q->>'question' ORDER BY graded_at DESC,n)
                FROM (SELECT questions,graded_at FROM recruvia_private.skill_quizzes
                    WHERE student_id=who AND job_id=p_job AND skill=target AND graded_at IS NOT NULL
                    ORDER BY graded_at DESC LIMIT 4) s
                CROSS JOIN LATERAL jsonb_array_elements(s.questions) WITH ORDINALITY t(q,n)),'[]'::jsonb));
    END IF;
    RETURN result;
END;
$$;

NOTIFY pgrst,'reload schema';
