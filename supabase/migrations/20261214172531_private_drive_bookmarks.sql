-- A bookmark grants no rights to a listing or application. Only active students
-- can see their own bookmarks for drives they can still access.
CREATE TABLE public.drive_bookmarks (
    student_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.students(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id, job_id)
);
CREATE INDEX drive_bookmarks_job ON public.drive_bookmarks(job_id);
ALTER TABLE public.drive_bookmarks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.drive_bookmarks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (job_id), DELETE ON public.drive_bookmarks TO authenticated;

CREATE POLICY "Students read their own visible bookmarks" ON public.drive_bookmarks
FOR SELECT TO authenticated USING (
    student_id = (SELECT auth.uid()) AND recruvia_private.student_can_view_drive(job_id)
);
CREATE POLICY "Students save visible drives for themselves" ON public.drive_bookmarks
FOR INSERT TO authenticated WITH CHECK (
    student_id = (SELECT auth.uid()) AND recruvia_private.student_can_view_drive(job_id)
);
CREATE POLICY "Students remove their own visible bookmarks" ON public.drive_bookmarks
FOR DELETE TO authenticated USING (
    student_id = (SELECT auth.uid()) AND recruvia_private.student_can_view_drive(job_id)
);
NOTIFY pgrst, 'reload schema';
