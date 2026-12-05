ALTER TABLE public.students
    ALTER COLUMN cgpa TYPE numeric(4,2);

ALTER TABLE public.jobs
    ALTER COLUMN min_cgpa TYPE numeric(4,2),
    ADD CONSTRAINT jobs_min_cgpa_check CHECK (min_cgpa BETWEEN 0 AND 10),
    ADD CONSTRAINT jobs_max_backlogs_allowed_check CHECK (max_backlogs_allowed >= 0);
