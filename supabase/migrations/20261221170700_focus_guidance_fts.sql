-- Rank literal matches on the topic and skill vocabulary. Incidental words
-- in a scenario (for example "turns" in the robotics task) should not
-- retrieve that scenario for a sales analyst. The vector still covers all text.
ALTER TABLE recruvia_private.guidance_examples ALTER COLUMN terms SET EXPRESSION AS (
    setweight(recruvia_private.guidance_terms(topic),'A') ||
    setweight(recruvia_private.guidance_terms(keywords),'B')
);
ANALYZE recruvia_private.guidance_examples;
