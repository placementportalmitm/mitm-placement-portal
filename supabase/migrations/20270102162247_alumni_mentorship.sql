-- Alumni is an opt-in, reviewed profile on an existing student record.
-- Student registration, staff roles and placement eligibility stay unchanged.
create table recruvia_private.mentors (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null unique references public.students(id) on delete cascade,
    company text not null, position text not null, bio text not null,
    available boolean not null default false,
    state text not null default 'pending' check (state in ('pending','approved','returned','withdrawn')),
    note text, revision int not null default 1, changed timestamptz not null default now()
);
create table recruvia_private.alumni_stories (
    id uuid primary key default gen_random_uuid(),
    mentor uuid not null references recruvia_private.mentors on delete cascade,
    company text not null, position text not null, interview_year int not null,
    rounds text not null, advice text not null,
    state text not null default 'pending' check (state in ('pending','approved','returned','withdrawn')),
    note text, revision int not null default 1, changed timestamptz not null default now()
);
create index alumni_stories_by_mentor on recruvia_private.alumni_stories(mentor);
create table recruvia_private.mentor_threads (
    id uuid primary key default gen_random_uuid(),
    mentor uuid not null references recruvia_private.mentors on delete cascade,
    requester uuid not null references public.students(id) on delete cascade,
    topic text not null, question text not null,
    state text not null default 'pending' check (state in ('pending','accepted','declined','cancelled','closed')),
    messages jsonb not null default '[]',
    revision int not null default 1, changed timestamptz not null default now()
);
create unique index one_active_mentor_request on recruvia_private.mentor_threads(mentor,requester)
    where state in ('pending','accepted');
create index mentor_threads_owner on recruvia_private.mentor_threads(mentor,changed desc);
create index mentor_threads_student on recruvia_private.mentor_threads(requester,changed desc);
create table recruvia_private.alumni_reviews (
    id bigint generated always as identity primary key, actor uuid not null,
    subject uuid not null, kind text not null, revision int not null, decision text not null,
    note text, reviewed_at timestamptz not null default now()
);
alter table recruvia_private.mentors enable row level security;
alter table recruvia_private.alumni_stories enable row level security;
alter table recruvia_private.mentor_threads enable row level security;
alter table recruvia_private.alumni_reviews enable row level security;
revoke all on recruvia_private.mentors,recruvia_private.alumni_stories,
    recruvia_private.mentor_threads,recruvia_private.alumni_reviews from public,anon,authenticated,service_role;

-- Do not carry a verification badge onto a different name, USN, programme or batch.
create function recruvia_private.invalidate_mentor() returns trigger
language plpgsql security definer set search_path='' as $$
declare mid uuid;
begin
    update recruvia_private.mentors set state='returned', available=false,
        note='Your college record changed. Submit again for verification.', revision=revision+1, changed=now()
    where owner_id=new.id and state in ('pending','approved') returning id into mid;
    update recruvia_private.mentor_threads set state='closed', revision=revision+1, changed=now()
        where mentor=mid and state in ('pending','accepted');
    return new;
end $$;
revoke all on function recruvia_private.invalidate_mentor() from public,anon,authenticated,service_role;
create trigger alumni_identity_changed after update on public.students for each row
when ((old.full_name,old.usn,old.department,old.branch,old.graduation_year) is distinct from
      (new.full_name,new.usn,new.department,new.branch,new.graduation_year))
execute function recruvia_private.invalidate_mentor();

create function recruvia_private.alumni_text(doc jsonb, field text, minimum int, maximum int) returns text
language plpgsql immutable set search_path='' as $$
declare val text := regexp_replace(doc->>field,'^[[:space:]]+|[[:space:]]+$','','g');
begin
    if jsonb_typeof(doc->field) is distinct from 'string' or length(val) not between minimum and maximum
        or val ~* '(@|https?://|www\.|[0-9]([ .()-]*[0-9]){9})' then
        raise exception 'Invalid field or contact details' using errcode='22023';
    end if;
    return val;
end $$;
revoke all on function recruvia_private.alumni_text(jsonb,text,int,int) from public,anon,authenticated,service_role;

-- Only these explicit projections leave the private schema. Never include auth IDs,
-- contact details, private threads or moderation feedback in directory results.
create function recruvia_private.alumni_home() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
    uid uuid := auth.uid();
    staff boolean := public.is_approved_tpo();
    student public.students%rowtype;
    result jsonb;
begin
    if uid is null or not coalesce(staff,false) then
        select s.* into student from public.students s join public.users u on u.id=s.id
          where s.id=uid and u.role='student' and u.is_active;
        if not found then raise insufficient_privilege; end if;
    end if;
    with people as (
        select m.*, s.full_name, s.usn, s.graduation_year,
            coalesce(nullif(s.department::text,''),s.branch::text) as programme
        from recruvia_private.mentors m join public.students s on s.id=m.owner_id
        join public.users u on u.id=m.owner_id and u.role='student' and u.is_active
        where staff or m.owner_id=uid or m.state='approved'
    )
    select jsonb_build_object(
        'staff', staff, 'batch',student.graduation_year,
        'currentYear',extract(year from now() at time zone 'Asia/Kolkata')::int,
        'mentors',coalesce((select jsonb_agg(jsonb_build_object(
            'id',p.id,'mine',p.owner_id=uid,'name',p.full_name,'programme',p.programme,'batch',p.graduation_year,
            'company',p.company,'position',p.position,'bio',p.bio,'available',p.available,
            'state',p.state,'revision',p.revision,'changed',p.changed,
            'usn',case when staff then p.usn end,'note',case when staff or p.owner_id=uid then p.note end
        ) order by p.changed desc) from people p),'[]'),
        'stories',coalesce((select jsonb_agg(jsonb_build_object(
            'id',e.id,'mentor',e.mentor,'company',e.company,'position',e.position,'year',e.interview_year,
            'rounds',e.rounds,'advice',e.advice,'state',e.state,'revision',e.revision,'changed',e.changed,
            'note',case when staff or p.owner_id=uid then e.note end
        ) order by e.changed desc) from recruvia_private.alumni_stories e join people p on p.id=e.mentor
        where staff or p.owner_id=uid or (p.state='approved' and e.state='approved')),'[]'),
        'requests',coalesce((select jsonb_agg(jsonb_build_object(
            'id',t.id,'incoming',p.owner_id=uid,'mentor',p.id,'name',case when t.requester=uid then p.full_name else s.full_name end,
            'topic',t.topic,'question',t.question,'state',t.state,'messages',t.messages,
            'revision',t.revision,'changed',t.changed
        ) order by t.changed desc) from recruvia_private.mentor_threads t join people p on p.id=t.mentor
        join public.students s on s.id=t.requester join public.users u on u.id=s.id and u.is_active and u.role='student'
        where not staff and p.state='approved' and uid in (t.requester,p.owner_id)),'[]')
    ) into result;
    return result;
end $$;

create function recruvia_private.alumni_change(p_action text, p_id uuid, p_revision int, p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
    uid uuid := auth.uid();
    staff boolean := coalesce(public.is_approved_tpo(),false);
    student public.students%rowtype;
    m recruvia_private.mentors%rowtype;
    t recruvia_private.mentor_threads%rowtype;
    story recruvia_private.alumni_stories%rowtype;
    yr int := extract(year from now() at time zone 'Asia/Kolkata')::int;
    mid uuid;
    reason text;
    verdict text;
    body text;
    pos text;
    employer text;
    season int;
    mentor_side boolean;
begin
    if uid is null or p_action is null or p_revision is null or jsonb_typeof(p_data) is distinct from 'object'
       or octet_length(p_data::text)>24000 then raise invalid_parameter_value; end if;
    if not staff then
        select s.* into student from public.students s join public.users u on u.id=s.id
        where s.id=uid and u.role='student' and u.is_active for share of s,u;
        if not found then raise insufficient_privilege; end if;
    end if;
    if staff <> (p_action in ('approve_profile','return_profile','approve_story','return_story')) then
        raise insufficient_privilege;
    end if;
    -- Every child mutation serializes on its mentor, including withdrawal and TPO review.
    if p_action in ('profile','availability','withdraw_profile','story') then
        select id into mid from recruvia_private.mentors where owner_id=uid;
    elsif p_action in ('approve_story','return_story','withdraw_story') then
        select mentor into mid from recruvia_private.alumni_stories where id=p_id;
    elsif p_action in ('accept','decline','cancel','close','reply') then
        select mentor into mid from recruvia_private.mentor_threads where id=p_id;
    else
        mid := p_id;
    end if;
    select a.* into m from recruvia_private.mentors a
      join public.users u on u.id=a.owner_id and u.is_active and u.role='student'
      where a.id=mid for update of a;
    if m.id is null and p_action<>'profile' then raise insufficient_privilege; end if;

    if p_action in ('profile','availability','withdraw_profile','story','request','approve_profile','return_profile')
       and (p_revision<>coalesce(m.revision,0) or p_id is distinct from m.id) then
        raise exception 'Refresh and retry' using errcode='PT409';
    end if;
    if p_action in ('profile','story') then
        employer := recruvia_private.alumni_text(p_data,'company',2,90);
        pos := recruvia_private.alumni_text(p_data,'position',2,90);
    end if;
    if p_action='profile' then
        if student.graduation_year is null or student.graduation_year>yr
           or nullif(trim(student.usn),'') is null or nullif(trim(student.full_name),'') is null then
            raise exception 'Confirm your graduating batch with the TPO' using errcode='PT422';
        end if;
        body := recruvia_private.alumni_text(p_data,'bio',20,500);
        if m.id is null then
            insert into recruvia_private.mentors(owner_id,company,position,bio) values(uid,employer,pos,body);
        else
            update recruvia_private.mentors set company=employer,position=pos,bio=body,
                state='pending',available=false,revision=revision+1,changed=now(),note=null where id=m.id;
        end if;
    elsif p_action='availability' then
        if m.state<>'approved' then raise insufficient_privilege; end if;
        update recruvia_private.mentors set available=not available,revision=revision+1,changed=now() where id=m.id;
    elsif p_action='withdraw_profile' then
        update recruvia_private.mentors set state='withdrawn',available=false,revision=revision+1,changed=now() where id=m.id;
    elsif p_action='story' then
        if m.state<>'approved' then raise insufficient_privilege; end if;
        if coalesce(p_data->>'year','') !~ '^[0-9]{4}$' then raise invalid_parameter_value; end if;
        season := (p_data->>'year')::int;
        if season not between 1990 and yr then raise invalid_parameter_value; end if;
        if (select count(*) from recruvia_private.alumni_stories where mentor=m.id and state='pending')>=5 then
            raise exception 'Review in progress' using errcode='PT429'; end if;
        insert into recruvia_private.alumni_stories(mentor,company,position,interview_year,rounds,advice)
        values(m.id,employer,pos,season,recruvia_private.alumni_text(p_data,'rounds',20,1800),
            recruvia_private.alumni_text(p_data,'advice',20,1200));
    elsif p_action in ('approve_profile','return_profile','approve_story','return_story','withdraw_story') then
        verdict := case when p_action like 'approve%' then 'approved'
                        when p_action='withdraw_story' then 'withdrawn' else 'returned' end;
        if verdict='returned' then reason := recruvia_private.alumni_text(p_data,'note',5,400); end if;
        if p_action in ('approve_profile','return_profile') then
            if m.state<>'pending' and not (m.state='approved' and verdict='returned') then raise insufficient_privilege; end if;
            update recruvia_private.mentors set state=verdict,available=(verdict='approved'),note=reason,
                changed=now(),revision=revision+1 where id=m.id;
        else
            select * into story from recruvia_private.alumni_stories where id=p_id and mentor=m.id for update;
            if not found or (p_action='withdraw_story' and m.owner_id<>uid)
                or (verdict='approved' and (story.state<>'pending' or m.state<>'approved'))
                or (verdict='returned' and story.state not in ('pending','approved')) then
                raise insufficient_privilege;
            end if;
            if story.revision<>p_revision then raise exception 'Refresh and retry' using errcode='PT409'; end if;
            update recruvia_private.alumni_stories set state=verdict,note=reason,changed=now(),revision=revision+1 where id=p_id;
        end if;
        if staff then
            insert into recruvia_private.alumni_reviews(actor,subject,kind,revision,decision,note)
            values(uid,p_id,split_part(p_action,'_',2),p_revision,verdict,reason);
        end if;
    elsif p_action='request' then
        if m.owner_id=uid or m.state<>'approved' or not m.available then raise insufficient_privilege; end if;
        if exists(select 1 from recruvia_private.mentor_threads where mentor=m.id and requester=uid
                  and changed>now()-interval '24 hours' and state='declined') then
            raise exception 'Recently declined' using errcode='PT429'; end if;
        insert into recruvia_private.mentor_threads(mentor,requester,topic,question)
          values(m.id,uid,recruvia_private.alumni_text(p_data,'topic',3,90),
                 recruvia_private.alumni_text(p_data,'question',15,800));
    elsif p_action in ('accept','decline','cancel','close','reply') then
        select r.* into t from recruvia_private.mentor_threads r join public.users u
          on u.id=r.requester and u.role='student' and u.is_active
          where r.id=p_id and r.mentor=m.id and uid in (m.owner_id,r.requester) for update of r;
        if not found or m.state<>'approved' then raise insufficient_privilege; end if;
        if t.revision<>p_revision then raise exception 'Refresh and retry' using errcode='PT409'; end if;
        mentor_side := uid=m.owner_id;
        if p_action='reply' and t.state='accepted' then
            if jsonb_array_length(t.messages)>=50 then raise exception 'Thread full' using errcode='PT429'; end if;
            t.messages := t.messages || jsonb_build_array(jsonb_build_object('mentor',mentor_side,'sent',now(),
                        'body',recruvia_private.alumni_text(p_data,'body',1,1000)));
        elsif p_action='close' and t.state='accepted' then t.state:='closed';
        elsif p_action='cancel' and t.state='pending' and not mentor_side then t.state:='cancelled';
        elsif p_action in ('accept','decline') and t.state='pending' and mentor_side then
            t.state:=case when p_action='accept' then 'accepted' else 'declined' end;
        else raise insufficient_privilege;
        end if;
        update recruvia_private.mentor_threads set state=t.state,messages=t.messages,revision=revision+1,changed=now() where id=t.id;
    else raise invalid_parameter_value;
    end if;
    if p_action in ('withdraw_profile','return_profile','profile') then
        update recruvia_private.mentor_threads set state='closed',changed=now(),revision=revision+1
          where mentor=m.id and state in ('pending','accepted');
    end if;
end $$;

create function public.alumni_home() returns jsonb language sql stable security invoker set search_path='' as $$
    select recruvia_private.alumni_home()
$$;
create function public.alumni_change(p_action text,p_id uuid,p_revision int,p_data jsonb)
returns void language sql volatile security invoker set search_path='' as $$
    select recruvia_private.alumni_change(p_action,p_id,p_revision,p_data)
$$;
revoke all on function public.alumni_home(),recruvia_private.alumni_home(),
    public.alumni_change(text,uuid,int,jsonb),recruvia_private.alumni_change(text,uuid,int,jsonb)
    from public,anon,authenticated,service_role;
grant execute on function public.alumni_home(),recruvia_private.alumni_home(),
    public.alumni_change(text,uuid,int,jsonb),recruvia_private.alumni_change(text,uuid,int,jsonb) to authenticated;
