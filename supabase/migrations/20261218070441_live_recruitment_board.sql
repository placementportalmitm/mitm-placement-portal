-- One invalidation per affected drive per statement, even for bulk decisions.
-- Realtime never needs to publish applicant rows or expand student history access.
CREATE TABLE public.recruitment_board_updates (
    job_id uuid PRIMARY KEY REFERENCES public.jobs(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 1
);
ALTER TABLE public.recruitment_board_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recruitment_board_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.recruitment_board_updates TO authenticated;
CREATE POLICY "Approved recruiters watch their own drives"
    ON public.recruitment_board_updates FOR SELECT TO authenticated
    USING (recruvia_private.approved_drive_owner(job_id));

-- Issuance, expiry, student responses and bulk changes all write applications.
-- Only the trigger can publish. Its input is the transition table of a completed
-- application statement, never a caller-supplied drive or payload.
CREATE FUNCTION recruvia_private.bump_recruitment_board()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.recruitment_board_updates AS board(job_id)
        SELECT DISTINCT job_id FROM changed_applications ORDER BY job_id
    ON CONFLICT (job_id) DO UPDATE SET revision = board.revision + 1;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.bump_recruitment_board() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER recruitment_board_insert AFTER INSERT ON public.applications
    REFERENCING NEW TABLE AS changed_applications
    FOR EACH STATEMENT EXECUTE FUNCTION recruvia_private.bump_recruitment_board();
CREATE TRIGGER recruitment_board_update AFTER UPDATE ON public.applications
    REFERENCING NEW TABLE AS changed_applications
    FOR EACH STATEMENT EXECUTE FUNCTION recruvia_private.bump_recruitment_board();

ALTER PUBLICATION supabase_realtime ADD TABLE public.recruitment_board_updates;
NOTIFY pgrst, 'reload schema';
