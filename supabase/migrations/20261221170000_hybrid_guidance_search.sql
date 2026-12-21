-- This corpus contains only hand-written teaching examples. Do not index student or HR records here.
CREATE FUNCTION recruvia_private.guidance_terms(input text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path='' AS $$
    SELECT to_tsvector('english'::regconfig,
        replace(replace(replace(lower(input),'c++','cplusplus'),'c#','csharp'),'.net','dotnet'));
$$;
REVOKE ALL ON FUNCTION recruvia_private.guidance_terms(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE recruvia_private.guidance_examples (
    id text PRIMARY KEY,
    track text NOT NULL CHECK (track IN ('technical','hr')),
    topic text NOT NULL,
    keywords text NOT NULL,
    example text NOT NULL,
    terms tsvector GENERATED ALWAYS AS (
        setweight(recruvia_private.guidance_terms(topic || ' ' || keywords),'A') ||
        setweight(recruvia_private.guidance_terms(example),'B')
    ) STORED,
    embedding extensions.vector(768)
);
ALTER TABLE recruvia_private.guidance_examples ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruvia_private.guidance_examples FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX guidance_terms_idx ON recruvia_private.guidance_examples USING gin(terms);

INSERT INTO recruvia_private.guidance_examples(id,track,topic,keywords,example) VALUES
('frontend','technical','Frontend development','React React.js Angular JavaScript TypeScript HTML CSS UI web building apps','A search screen receives responses out of order. Compare cancellation and stale result checks, then test keyboard access, loading and empty states.'),
('backend','technical','Backend engineering','Node.js Java Spring Python Django REST API backend services','An order endpoint receives a retry after a timeout. Trace validation, an idempotency key and transaction boundaries. Test repeated requests against the stored order count.'),
('database','technical','Relational databases','SQL PostgreSQL MySQL queries database indexes transactions','Joining invoices to multiple payments inflates totals. Establish the grain, aggregate before joining and compare the query plan before and after indexing.'),
('analytics','technical','Data analysis and reporting','Data analyst Excel SQL Python pandas Power BI Tableau dashboard','A dashboard reports a different monthly total from a spreadsheet. Reconcile duplicate rows, filters and date boundaries. Explain the verified trend and one caveat.'),
('ml','technical','Machine learning','AI and automation machine learning Python scikit-learn classification regression','A classifier misses rare cases despite high accuracy. Establish a baseline, avoid data leakage and compare precision and recall on held-out examples.'),
('search','technical','Information retrieval','AI natural language processing NLP Gemini embeddings semantic search retrieval RAG','A search assistant misses exact product codes and paraphrases. Compare keyword and embedding retrieval on a small labelled query set, check top results and abstain when evidence is weak.'),
('pipeline','technical','Data engineering','ETL pipelines Spark Python SQL data warehouse cloud','A nightly data load fails halfway through. Define incremental checkpoints, deduplicate records and validate a rerun against expected counts.'),
('mobile','technical','Mobile development','Building apps Android Kotlin Flutter iOS Swift React Native mobile','A user edits an item while offline. Design a local queue and a conflict rule, then test reconnection, duplicate events and clear sync status.'),
('cloud','technical','Cloud infrastructure','Cloud systems AWS Azure Linux Docker Kubernetes DevOps CI CD deployment','A release increases latency. Compare service metrics with the prior version, choose a rollback signal and verify recovery with a repeatable smoke test.'),
('quality','technical','Quality assurance','QA testing automation Selenium Playwright software testing','An inconsistent checkout failure appears on slow connections. Isolate test data, replace timing assumptions with observable conditions and document reproducible steps.'),
('security','technical','Defensive application security','Cybersecurity network security access control authentication permissions audit','A dashboard contains records for several teams. Specify who may read each record, enforce access on the server and test the permission matrix using fictional accounts.'),
('design','technical','Product design','Design and UX UI Figma user research accessibility','Students abandon a long form. Prototype a shorter flow, observe where volunteers hesitate and compare completion rates with keyboard navigation.'),
('product','technical','Business analysis','Business and strategy product operations analyst research requirements','Two departments define an active customer differently. Clarify the decision to support, draft acceptance criteria and reconcile examples with both groups.'),
('embedded','technical','Embedded systems','Electronics embedded firmware C C++ Arduino microcontrollers sensors IoT','A sensor reports noisy readings. Compare sampling intervals and a moving average on recorded signals, then measure the delay and memory cost.'),
('robotics','technical','Robotics and control','Robotics ROS C++ Arduino MATLAB control systems automation','A simulated line-following robot overshoots on turns. Log sensor and control values, adjust one parameter at a time and compare tracking error.'),
('mechanical','technical','Mechanical design','Manufacturing CAD SolidWorks AutoCAD mechanical prototyping','Two parts fit in the model but interfere during assembly. Review tolerances and clearances in CAD, revise a drawing and document the design trade-off.'),
('production','technical','Industrial engineering','Manufacturing production quality lean process operations','A simulated assembly line develops a bottleneck. Map cycle times, compare two layouts and measure throughput alongside defect rate.'),
('civil','technical','Civil engineering','Sustainable infrastructure civil construction AutoCAD surveying planning','A sample project exceeds its material budget. Trace quantities from drawings to the estimate and compare two material options on cost and waste.'),
('electrical','technical','Electrical engineering','Electronics electrical circuits power energy MATLAB simulation','A simulated load profile shows unexpected peak demand. Check units, compare operating schedules and explain the effect on daily energy consumption.'),
('education','technical','Technical education','Teaching and mentoring training documentation communication','Learners can copy a demo but struggle with a new example. Plan a short explanation, a guided exercise and an independent check for understanding.'),
('software','technical','Software engineering','Software developer programming Java Python C# .NET C++ algorithms data structures','A service needs fast duplicate detection. Compare sorting with a hash set on representative inputs, explain time and memory costs and test boundary cases.'),
('team','hr','Collaboration','teamwork team communication review project feedback','A project partner disagrees with a proposed solution. Explore how each concern is heard, the decision is made and the outcome is explained.'),
('delivery','hr','Managing deadlines','deadline delivery operations priorities support teamwork','Two tasks are due at once and a dependency is late. Explore prioritisation, early communication, ownership and the resulting trade-off.'),
('motivation','hr','Learning a new role','motivation learning career role training adaptation','A first assignment involves an unfamiliar tool. Connect motivation for the work to a practical learning plan, a request for help and evidence of progress.'),
('communication','hr','Communicating results','client reporting presentation analyst design communication business','A stakeholder questions a result. Explore how to explain assumptions in plain language, listen to objections and agree on a follow-up check.'),
('accountability','hr','Taking responsibility','mistake quality engineering testing feedback accountability','A teammate spots a mistake shortly before handover. Explore how to disclose the issue, correct the work and prevent a repeat without blaming others.');

-- Exact cosine search is inexpensive at this size. Build independent top-six lists
-- before joining. A missing rank contributes zero, ties resolve by stable example ID.
CREATE FUNCTION recruvia_private.search_guidance(p_query text, p_embedding extensions.vector, p_track text)
RETURNS TABLE (id text,topic text,example text,fts_rank bigint,semantic_rank bigint,score double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
    words tsquery;
BEGIN
    IF NOT EXISTS(SELECT FROM public.users u WHERE u.id=auth.uid() AND u.is_active AND u.role IN ('student','hr')) THEN
        RAISE insufficient_privilege;
    END IF;
    IF p_track IS NULL OR p_track NOT IN ('technical','hr') OR p_query IS NULL OR length(p_query)>1200
        OR (p_embedding IS NOT NULL AND (extensions.vector_dims(p_embedding)<>768 OR extensions.vector_norm(p_embedding)=0))
    THEN RAISE invalid_parameter_value; END IF;
    SELECT string_agg(quote_literal(w),' | ')::tsquery INTO words
        FROM unnest(tsvector_to_array(recruvia_private.guidance_terms(p_query))) AS x(w)
        WHERE length(w)>1 AND w NOT IN ('engin','job','skill','role','junior','work','develop','experi','requir');
    RETURN QUERY
    WITH lexical AS (
        SELECT e.id, row_number() OVER (ORDER BY ts_rank(e.terms,words) DESC,e.id) AS r
        FROM recruvia_private.guidance_examples e
        WHERE e.track=p_track AND e.terms @@ words ORDER BY r LIMIT 6
    ), distances AS (
        SELECT e.id, e.embedding OPERATOR(extensions.<=>) p_embedding AS dist
        FROM recruvia_private.guidance_examples e
        WHERE e.track=p_track AND p_embedding IS NOT NULL AND e.embedding IS NOT NULL
    ), semantic AS (
        SELECT d.id, row_number() OVER (ORDER BY d.dist,d.id) AS r
        FROM distances d WHERE d.dist<=0.45 ORDER BY r LIMIT 6
    )
    SELECT e.id,e.topic,e.example,l.r,s.r,
        coalesce(1.0::float8/(60+l.r),0) + coalesce(1.0::float8/(60+s.r),0) AS fused
    FROM lexical l FULL JOIN semantic s ON s.id=l.id
    JOIN recruvia_private.guidance_examples e ON e.id=coalesce(l.id,s.id)
    ORDER BY fused DESC,e.id LIMIT 3;
END;
$$;

CREATE FUNCTION public.search_guidance(p_query text, p_embedding extensions.vector, p_track text)
RETURNS TABLE (id text,topic text,example text,fts_rank bigint,semantic_rank bigint,score double precision)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
    SELECT * FROM recruvia_private.search_guidance(p_query,p_embedding,p_track);
$$;
REVOKE ALL ON FUNCTION public.search_guidance(text,extensions.vector,text),
    recruvia_private.search_guidance(text,extensions.vector,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.search_guidance(text,extensions.vector,text),
    recruvia_private.search_guidance(text,extensions.vector,text) TO authenticated;
NOTIFY pgrst,'reload schema';
