-- Only the role-checked RPCs may read or update these records.
-- Keep client access blocked even if a permissive policy is added later.
create policy block_direct_portfolios on recruvia_private.portfolios
    as restrictive for all to anon, authenticated using (false) with check (false);
create policy block_direct_shares on recruvia_private.portfolio_shares
    as restrictive for all to anon, authenticated using (false) with check (false);
