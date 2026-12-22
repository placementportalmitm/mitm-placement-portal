-- Practice is isolated from academic verification, eligibility and applicant rankings.
CREATE TABLE recruvia_private.skill_quizzes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    skill text NOT NULL,
    revision text NOT NULL,
    level text NOT NULL CHECK (level IN ('Foundation','Applied','Challenge')),
    questions jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    answers integer[],
    score integer CHECK (score BETWEEN 0 AND 100),
    graded_at timestamptz
);
ALTER TABLE recruvia_private.skill_quizzes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.skill_quizzes FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX skill_quiz_history ON recruvia_private.skill_quizzes(student_id,job_id,skill,graded_at DESC);
CREATE UNIQUE INDEX skill_quiz_active ON recruvia_private.skill_quizzes(student_id,job_id,skill) WHERE graded_at IS NULL;

-- Same aliases as skillKey in the portal. Only a missing, published requirement may start a quiz.
CREATE FUNCTION recruvia_private.quiz_skill(label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
    SELECT coalesce(('{"js":"javascript","ts":"typescript","react.js":"react","reactjs":"react","node":"node.js",
        "nodejs":"node.js","nextjs":"next.js","postgres":"postgresql","tailwind":"tailwind css","tailwindcss":"tailwind css"}'::jsonb)->>k,k)
    FROM (SELECT lower(btrim(regexp_replace(label,'[[:space:]]+',' ','g'))) AS k) x;
$$;
REVOKE ALL ON FUNCTION recruvia_private.quiz_skill(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION recruvia_private.skill_assessment(p_job uuid,p_skill text,p_revision text,p_action text,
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
        IF EXISTS(SELECT FROM regexp_split_to_table(context->>'listed','[,;|[:cntrl:]]+') t(v)
                WHERE recruvia_private.quiz_skill(v)=target)
            OR btrim(context->>'listed')='' THEN RAISE invalid_parameter_value; END IF;
        IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array' OR octet_length(p_questions::text)>30000
            OR jsonb_array_length(p_questions)<>5 OR (SELECT count(DISTINCT lower(btrim(v->>'question')))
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
    RETURN result;
END;
$$;

CREATE FUNCTION public.skill_assessment(p_job uuid,p_skill text,p_revision text,p_action text DEFAULT 'read',
    p_attempt uuid DEFAULT NULL,p_questions jsonb DEFAULT NULL,p_answers integer[] DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
    SELECT recruvia_private.skill_assessment(p_job,p_skill,p_revision,p_action,p_attempt,p_questions,p_answers);
$$;
REVOKE ALL ON FUNCTION public.skill_assessment(uuid,text,text,text,uuid,jsonb,integer[]),
    recruvia_private.skill_assessment(uuid,text,text,text,uuid,jsonb,integer[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.skill_assessment(uuid,text,text,text,uuid,jsonb,integer[]),
    recruvia_private.skill_assessment(uuid,text,text,text,uuid,jsonb,integer[]) TO authenticated;
NOTIFY pgrst,'reload schema';
