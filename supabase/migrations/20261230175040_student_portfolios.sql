-- A private, student-edited portfolio. Sharing is opt-in for each application.
-- Existing résumés, scoring evidence and documents use their own permissions.
create table recruvia_private.portfolios (
    student_id uuid primary key references public.students(id) on delete cascade,
    revision integer not null default 1,
    draft jsonb not null,
    showcase jsonb not null
);
create table recruvia_private.portfolio_shares (
    application_id uuid primary key references public.applications(id) on delete cascade,
    student_id uuid not null references recruvia_private.portfolios(student_id) on delete cascade,
    recipient uuid not null references public.recruiters(id) on delete cascade,
    company text not null,
    approved_at timestamptz not null
);
create index portfolio_shares_owner on recruvia_private.portfolio_shares(student_id);
create index portfolio_shares_recipient on recruvia_private.portfolio_shares(recipient);
alter table recruvia_private.portfolios enable row level security;
alter table recruvia_private.portfolio_shares enable row level security;
revoke all on recruvia_private.portfolios, recruvia_private.portfolio_shares from public, anon, authenticated, service_role;

-- This internal view is only read by the checked functions below. Check ownership,
-- approval and application status on every request, including after reassignment.
create view recruvia_private.portfolio_access with (security_invoker = true) as
select a.id as application, a.student_id, j.id as drive, j.title, r.id as recipient,
       r.company_name as company, r.approval_reviewed_at as approved_at,
       s.application_id is not null as shared
from public.applications a
join public.jobs j on j.id=a.job_id and j.cancelled_at is null
join public.recruiters r on r.id=j.recruiter_id and r.is_verified_by_tpo and r.approval_reviewed_at is not null
join public.users hr on hr.id=r.id and hr.is_active and hr.role='hr'
join public.users u on u.id=a.student_id and u.is_active and u.role='student'
left join recruvia_private.portfolio_shares s on s.application_id=a.id and s.student_id=a.student_id
    and s.recipient=r.id and s.company=r.company_name and s.approved_at=r.approval_reviewed_at
where a.status in ('applied','shortlisted','interviewing','aptitude_cleared','technical_cleared','hr_cleared','offered','accepted');
revoke all on recruvia_private.portfolio_access from public, anon, authenticated, service_role;

-- Build the recruiter projection from an allowlist. Never send the draft to HR.
create function recruvia_private.portfolio_projection(doc jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
    k text;
    item jsonb;
    visible_items jsonb;
    result jsonb := '{}';
    repo text;
    demo text;
begin
    if doc is null or jsonb_typeof(doc)<>'object' or octet_length(doc::text)>65536
       or doc - array['projects','skills','achievements'] <> '{}'::jsonb then
        raise exception 'Invalid portfolio' using errcode='22023';
    end if;
    foreach k in array array['projects','skills','achievements'] loop
        if jsonb_typeof(doc->k) is distinct from 'array'
           or jsonb_array_length(doc->k) > (case k when 'projects' then 10 when 'skills' then 40 else 20 end) then
            raise exception 'Invalid portfolio section' using errcode='22023';
        end if;
        visible_items := '[]';
        for item in select value from jsonb_array_elements(doc->k) loop
            if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'visible') is distinct from 'boolean'
               or jsonb_typeof(item->'title') is distinct from 'string' or item->>'title' !~ '[^[:space:]]'
               or length(item->>'title') > (case k when 'skills' then 80 when 'projects' then 120 else 500 end) then
                raise exception 'Invalid portfolio item' using errcode='22023';
            end if;
            if k='projects' then
                repo := item->>'repo';
                demo := item->>'demo';
                if item - array['title','description','visible','repo','demo','showRepo','showDemo'] <> '{}'::jsonb
                    or jsonb_typeof(item->'description') is distinct from 'string' or length(item->>'description')>600
                    or jsonb_typeof(item->'showRepo') is distinct from 'boolean'
                    or jsonb_typeof(item->'showDemo') is distinct from 'boolean'
                    or jsonb_typeof(item->'repo') is distinct from 'string'
                    or jsonb_typeof(item->'demo') is distinct from 'string'
                    or (repo<>'' and (repo !~ '^https://github\.com/[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}/?$'
                        or repo ~ '/\.{1,2}/?$'))
                    or (demo<>'' and (length(demo)>512 or demo ~ '[[:space:][:cntrl:]\\]'
                        or demo !~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}([/?#].*)?$')) then
                    raise exception 'Invalid project details or link' using errcode='22023';
                end if;
                if (item->>'visible')::boolean then
                    visible_items := visible_items || jsonb_build_object('title',item->>'title','description',item->>'description',
                        'repo',case when (item->>'showRepo')::boolean then repo else '' end,
                        'demo',case when (item->>'showDemo')::boolean then demo else '' end);
                end if;
            else
                if item - array['title','visible'] <> '{}'::jsonb then
                    raise exception 'Invalid portfolio label' using errcode='22023';
                end if;
                if (item->>'visible')::boolean then
                    visible_items := visible_items || jsonb_build_array(item->>'title');
                end if;
            end if;
        end loop;
        result := result || jsonb_build_object(k,visible_items);
    end loop;
    return result;
end $$;
revoke all on function recruvia_private.portfolio_projection(jsonb) from public,anon,authenticated,service_role;

create function recruvia_private.my_portfolio(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
    if p_student is distinct from auth.uid() or not exists (
        select from public.students s join public.users u on u.id=s.id
        where s.id=p_student and u.is_active and u.role='student'
    ) then raise exception 'Student account required' using errcode='42501'; end if;
    return jsonb_build_object(
        'revision',coalesce((select revision from recruvia_private.portfolios where student_id=p_student),0),
        'draft',(select draft from recruvia_private.portfolios where student_id=p_student),
        'applications',coalesce((select jsonb_agg(jsonb_build_object('application',application,'recipient',recipient,
            'company',company,'title',title,'shared',shared) order by company,title,application)
            from recruvia_private.portfolio_access where student_id=p_student),'[]'::jsonb));
end $$;

create function recruvia_private.save_portfolio(p_student uuid,p_revision integer,p_content jsonb,p_audience jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    current_revision integer;
    display jsonb;
    saved integer;
begin
    if p_student is distinct from auth.uid() or not exists (
        select from public.users where id=p_student and is_active and role='student'
    ) then raise exception 'Student account required' using errcode='42501'; end if;
    perform 1 from public.students where id=p_student for update;
    if not found then raise exception 'Profile required' using errcode='42501'; end if;
    select revision into current_revision from recruvia_private.portfolios where student_id=p_student;
    if p_revision is distinct from coalesce(current_revision,0) then
        raise exception 'Portfolio changed. Reload it before saving.' using errcode='PVP01';
    end if;
    if jsonb_typeof(p_audience) is distinct from 'array' then
        raise exception 'Invalid recipients' using errcode='22023';
    end if;
    display := recruvia_private.portfolio_projection(p_content);
    if jsonb_array_length(p_audience)>0 and display='{"projects":[],"skills":[],"achievements":[]}'::jsonb then
        raise exception 'Select something to share' using errcode='22023';
    end if;
    insert into recruvia_private.portfolios(student_id,draft,showcase)
    values(p_student,p_content,display)
    on conflict (student_id) do update set draft=excluded.draft,showcase=excluded.showcase,
        revision=portfolios.revision+1;
    delete from recruvia_private.portfolio_shares where student_id=p_student;
    insert into recruvia_private.portfolio_shares(application_id,student_id,recipient,company,approved_at)
        select a.application,p_student,a.recipient,a.company,a.approved_at
        from recruvia_private.portfolio_access a
        where a.student_id=p_student and p_audience @> jsonb_build_array(jsonb_build_object(
            'application',a.application,'recipient',a.recipient,'company',a.company));
    get diagnostics saved=row_count;
    if saved<>jsonb_array_length(p_audience) then
        raise exception 'Recruiter access changed. Reload recipients.' using errcode='PVP02';
    end if;
    return recruvia_private.my_portfolio(p_student);
end $$;

-- Revocation also works with an invalid or unfinished local edit.
create function recruvia_private.stop_portfolio_sharing(p_student uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
    perform recruvia_private.my_portfolio(p_student);
    perform 1 from public.students where id=p_student for update;
    update recruvia_private.portfolios set revision=revision+1 where student_id=p_student;
    delete from recruvia_private.portfolio_shares where student_id=p_student;
    return recruvia_private.my_portfolio(p_student);
end $$;

create function recruvia_private.applicant_portfolio(p_application uuid) returns jsonb
language sql stable security definer set search_path='' as $$
    select p.showcase from recruvia_private.portfolio_access a
    join recruvia_private.portfolios p on p.student_id=a.student_id
    where a.application=p_application and a.recipient=auth.uid() and a.shared;
$$;
create function recruvia_private.shared_portfolio_ids(p_drive uuid) returns uuid[]
language sql stable security definer set search_path='' as $$
    select array(select a.application from recruvia_private.portfolio_access a
        where a.drive=p_drive and a.recipient=auth.uid() and a.shared);
$$;

-- End consent permanently if an application closes or the assigned recruiter changes.
create function recruvia_private.end_portfolio_share() returns trigger
language plpgsql security definer set search_path='' as $$
begin
    if tg_table_name='applications' then
        delete from recruvia_private.portfolio_shares where application_id=old.id;
    elsif tg_table_name='jobs' then
        delete from recruvia_private.portfolio_shares s using public.applications a
        where a.job_id=old.id and a.id=s.application_id;
    else
        delete from recruvia_private.portfolio_shares where recipient=old.id;
    end if;
    return null;
end $$;
revoke all on function recruvia_private.end_portfolio_share() from public,anon,authenticated,service_role;
create trigger portfolio_application_closed after update on public.applications for each row
    when (old.student_id is distinct from new.student_id or old.job_id is distinct from new.job_id
          or new.status in ('absent','rejected','declined','drive_cancelled','offer_expired'))
    execute function recruvia_private.end_portfolio_share();
create trigger portfolio_drive_changed after update on public.jobs for each row
    when (old.recruiter_id is distinct from new.recruiter_id or new.cancelled_at is not null)
    execute function recruvia_private.end_portfolio_share();
create trigger portfolio_approval_changed after update on public.recruiters for each row
    when (old.company_name is distinct from new.company_name or not new.is_verified_by_tpo
          or old.approval_reviewed_at is distinct from new.approval_reviewed_at)
    execute function recruvia_private.end_portfolio_share();

create function public.my_portfolio(p_student uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
    select recruvia_private.my_portfolio(p_student);
$$;
revoke all on function public.my_portfolio(uuid),recruvia_private.my_portfolio(uuid) from public,anon,authenticated,service_role;
grant execute on function public.my_portfolio(uuid),recruvia_private.my_portfolio(uuid) to authenticated;

create function public.save_portfolio(p_student uuid,p_revision integer,p_content jsonb,p_audience jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
    select recruvia_private.save_portfolio(p_student,p_revision,p_content,p_audience);
$$;
revoke all on function public.save_portfolio(uuid,integer,jsonb,jsonb),recruvia_private.save_portfolio(uuid,integer,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_portfolio(uuid,integer,jsonb,jsonb),recruvia_private.save_portfolio(uuid,integer,jsonb,jsonb) to authenticated;

create function public.stop_portfolio_sharing(p_student uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$
    select recruvia_private.stop_portfolio_sharing(p_student);
$$;
revoke all on function public.stop_portfolio_sharing(uuid),recruvia_private.stop_portfolio_sharing(uuid) from public,anon,authenticated,service_role;
grant execute on function public.stop_portfolio_sharing(uuid),recruvia_private.stop_portfolio_sharing(uuid) to authenticated;

create function public.applicant_portfolio(p_application uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
    select recruvia_private.applicant_portfolio(p_application);
$$;
revoke all on function public.applicant_portfolio(uuid),recruvia_private.applicant_portfolio(uuid) from public,anon,authenticated,service_role;
grant execute on function public.applicant_portfolio(uuid),recruvia_private.applicant_portfolio(uuid) to authenticated;

create function public.shared_portfolio_ids(p_drive uuid) returns uuid[]
language sql stable security invoker set search_path='' as $$
    select recruvia_private.shared_portfolio_ids(p_drive);
$$;
revoke all on function public.shared_portfolio_ids(uuid),recruvia_private.shared_portfolio_ids(uuid) from public,anon,authenticated,service_role;
grant execute on function public.shared_portfolio_ids(uuid),recruvia_private.shared_portfolio_ids(uuid) to authenticated;
