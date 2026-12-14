-- Keep the exact checklist and its version with the application. Rows submitted
-- before this migration have no recorded consent and must remain distinguishable.
ALTER TABLE public.applications
    ADD COLUMN rules_version integer,
    ADD COLUMN accepted_rules text[],
    ADD COLUMN rules_accepted_at timestamptz,
    ADD CONSTRAINT complete_rules_receipt CHECK (
        (rules_version IS NULL AND accepted_rules IS NULL AND rules_accepted_at IS NULL)
        OR (rules_version IS NOT NULL AND rules_version > 0 AND
            accepted_rules IS NOT NULL AND cardinality(accepted_rules) > 0 AND
            rules_accepted_at IS NOT NULL AND isfinite(rules_accepted_at))
    );

-- Publish changes by replacing this function and incrementing the version.
-- Both the dialog and the insert trigger read this same list.
CREATE FUNCTION public.current_placement_rules()
RETURNS TABLE (version integer, rules text[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT 1, ARRAY[
        'I have reviewed the job description and eligibility requirements for this drive.',
        'I will follow the dress code and other instructions announced for this drive.',
        'I will report on time at the assigned venue or meeting link for each round.',
        'I will attend scheduled rounds and inform the placement office if I cannot attend.',
        'My academic details are accurate. I will provide the documents requested for this drive.',
        'I understand that an offer pauses new applications. Declining it releases the hold. Accepting it ends all further applications, including higher tiers.'
    ]::text[];
$$;
REVOKE ALL ON FUNCTION public.current_placement_rules() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_placement_rules() TO authenticated;

CREATE FUNCTION recruvia_private.require_placement_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    published record;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF (NEW.student_id, NEW.job_id, NEW.rules_version, NEW.accepted_rules, NEW.rules_accepted_at)
            IS DISTINCT FROM (OLD.student_id, OLD.job_id, OLD.rules_version, OLD.accepted_rules, OLD.rules_accepted_at) THEN
            RAISE EXCEPTION USING ERRCODE='PRA03', MESSAGE='An application and its rules receipt cannot be reassigned or changed.';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.student_id IS DISTINCT FROM auth.uid() OR auth.uid() IS NULL THEN
        RAISE insufficient_privilege;
    END IF;
    SELECT * INTO STRICT published FROM public.current_placement_rules();
    IF NEW.rules_version IS NULL OR NEW.accepted_rules IS NULL OR cardinality(NEW.accepted_rules)=0 THEN
        RAISE EXCEPTION USING ERRCODE='PRA01', MESSAGE='Accept all placement rules before applying.';
    END IF;
    IF NEW.rules_version IS DISTINCT FROM published.version OR NEW.accepted_rules IS DISTINCT FROM published.rules THEN
        RAISE EXCEPTION USING ERRCODE='PRA02', MESSAGE='Review and accept the complete current placement rules.';
    END IF;
    -- Clients have no timestamp grant. Even a privileged insert cannot backdate it.
    NEW.rules_accepted_at := statement_timestamp();
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION recruvia_private.require_placement_rules() FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT (rules_version, accepted_rules) ON public.applications TO authenticated;
CREATE TRIGGER require_placement_rules
BEFORE INSERT OR UPDATE OF student_id, job_id, rules_version, accepted_rules, rules_accepted_at
ON public.applications FOR EACH ROW EXECUTE FUNCTION recruvia_private.require_placement_rules();
NOTIFY pgrst, 'reload schema';
