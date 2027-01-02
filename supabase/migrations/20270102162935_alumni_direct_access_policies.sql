-- Keep the role-checked RPCs as the only path, even if grants are broadened later.
create policy block_direct_mentors on recruvia_private.mentors
    as restrictive for all to anon, authenticated using (false) with check (false);
create policy block_direct_stories on recruvia_private.alumni_stories
    as restrictive for all to anon, authenticated using (false) with check (false);
create policy block_direct_threads on recruvia_private.mentor_threads
    as restrictive for all to anon, authenticated using (false) with check (false);
create policy block_direct_alumni_reviews on recruvia_private.alumni_reviews
    as restrictive for all to anon, authenticated using (false) with check (false);
