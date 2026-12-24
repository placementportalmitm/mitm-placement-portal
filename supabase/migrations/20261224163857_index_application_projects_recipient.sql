-- Support the recruiter foreign key when an account is removed.
CREATE INDEX application_projects_recipient_idx
    ON recruvia_private.application_projects (recipient);
