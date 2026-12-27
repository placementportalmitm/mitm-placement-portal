-- Run on the isolated staging demo after its drives have been created.
BEGIN;
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM recruvia_private.push_config WHERE project_ref='anonuecqvezwckbrriap')
        THEN RAISE EXCEPTION 'Staging only'; END IF;
END $$;
do $check$
declare admin_id uuid; sid uuid; rid uuid; v bigint; response jsonb;
begin
select id into strict admin_id from auth.users where email='recruvia-classroom-officer@example.invalid' and raw_app_meta_data->>'demo'='recruvia-classroom';
select id into strict sid from auth.users where email='recruvia-classroom-ready@example.invalid' and raw_app_meta_data->>'demo'='recruvia-classroom';
select id into strict rid from auth.users where email='recruvia-classroom-south@example.invalid' and raw_app_meta_data->>'demo'='recruvia-classroom';
begin
    update public.users set role='hr' where id=sid;
    raise exception 'role change accepted';
exception when foreign_key_violation then null; end;
begin
    insert into public.recruiters(id,full_name,company_name,designation) values(sid,'Test','Test','HR');
    raise exception 'student with HR profile allowed';
exception when foreign_key_violation then null; end;
begin
    insert into public.students(id,full_name,usn,department,current_semester,cgpa) values (rid,'Test','4MH23CS088','CSE',7,8);
    raise exception 'HR with student profile allowed';
exception when foreign_key_violation then null; end;
perform set_config('request.jwt.claim.sub',admin_id::text,true);
set local role authenticated;
response:=public.tpo_accounts('','all',0);
if (response->>'total')::int<>8 then raise exception 'directory'; end if;
begin perform public.set_account_access(admin_id,0,false,'Cannot do this');raise exception 'disabled self';exception when insufficient_privilege then null;end;
begin perform public.set_account_access(sid,0,false,'   ');raise exception 'missing reason';exception when invalid_parameter_value then null;end;
perform public.set_account_access(sid,0,false,'Testing temporary offboarding');
begin perform public.set_account_access(sid,0,true,'Stale link');raise exception 'stale update';exception when sqlstate 'PAV01' then null;end;
response:=public.tpo_account_history(sid); v:=(response->0->>'id')::bigint;
if v is null then raise exception 'history';end if;
perform set_config('request.jwt.claim.sub',sid::text,true);
if exists(select from public.students) or exists(select from public.jobs) or exists(select from public.applications) then raise exception 'inactive student sees data'; end if;
begin perform public.tpo_accounts('','all',0);raise exception 'inactive directory';exception when insufficient_privilege then null;end;
perform set_config('request.jwt.claim.sub',admin_id::text,true);
perform public.set_account_access(sid,v,true,'TPO reviewed the roster');
perform public.set_account_access(rid,0,false,'Test HR departure');
perform set_config('request.jwt.claim.sub',rid::text,true);
if exists(select from public.recruiters) or exists(select from public.jobs) or exists(select from public.applications) then raise exception 'inactive HR sees data'; end if;
perform set_config('request.jwt.claim.sub',admin_id::text,true);
response:=public.tpo_account_history(rid);
perform public.set_account_access(rid,(response->0->>'id')::bigint,true,'Restore for reapproval');
if exists(select from public.recruiters where id=rid and is_verified_by_tpo) then raise exception 'restored approval'; end if;
perform set_config('request.jwt.claim.sub',rid::text,true);
begin perform public.set_account_access(sid,0,false,'Wrong role');raise exception 'HR managed accounts';exception when insufficient_privilege then null;end;
perform set_config('request.jwt.claim.sub',sid::text,true);
if not exists(select from public.students where id=sid) then raise exception 'restored student missing'; end if;
begin perform public.tpo_account_history(rid);raise exception 'student saw history';exception when insufficient_privilege then null;end;
begin perform public.tpo_accounts('','all',0);raise exception 'student saw users';exception when insufficient_privilege then null;end;
begin perform public.set_account_access(rid,0,false,'Wrong role');raise exception 'student managed accounts';exception when insufficient_privilege then null;end;
reset role;
end $check$;
SELECT true AS passed;
ROLLBACK;
