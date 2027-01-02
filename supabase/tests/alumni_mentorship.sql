-- Run only with the staging classroom cohort. No committed writes.
begin;
do $$
declare
    mentor_id uuid;
    learner uuid;
    outsider uuid;
    officer uuid;
    hr uuid;
    m uuid;
    story uuid;
    thread uuid;
    draft jsonb := '{"company":"Example Systems","position":"Analyst","bio":"I can help you prepare for your first analyst interview."}';
    case_study jsonb := '{"company":"Example Labs","position":"Developer","year":2025,"rounds":"SQL screening and a behavioural interview.","advice":"Practice explaining your query plan with sample data."}';
    ask jsonb := '{"topic":"SQL joins","question":"How do I practise explaining joins?"}';
    snapshot jsonb;
begin
    select id into strict mentor_id from auth.users where raw_app_meta_data->>'demo'='recruvia-classroom' and email='recruvia-classroom-offer@example.invalid';
    select id into strict learner from auth.users where raw_app_meta_data->>'demo'='recruvia-classroom' and email='recruvia-classroom-interview@example.invalid';
    select id into strict outsider from auth.users where raw_app_meta_data->>'demo'='recruvia-classroom' and email='recruvia-classroom-review@example.invalid';
    select u.id into strict officer from public.users u join auth.users a using(id) where u.role='tpo' and a.raw_app_meta_data->>'demo'='recruvia-classroom';
    select u.id into strict hr from public.users u join auth.users a using(id) where u.role='hr' and a.raw_app_meta_data->>'demo'='recruvia-classroom' limit 1;
    if has_function_privilege('anon','public.alumni_home()','execute')
       or has_function_privilege('anon','public.alumni_change(text,uuid,integer,jsonb)','execute')
       or has_table_privilege('authenticated','recruvia_private.mentor_threads','select') then raise exception 'unsafe grants'; end if;
    set local role authenticated;
    perform set_config('request.jwt.claim.sub',hr::text,true);
    begin perform public.alumni_home(); raise exception 'hr access'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    perform public.alumni_change('profile',null,0,draft);
    select (v->>'id')::uuid into strict m from jsonb_array_elements(public.alumni_home()->'mentors') v where (v->>'mine')::boolean;
    begin perform public.alumni_change('approve_profile',m,1,'{}'); raise exception 'self verification'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',learner::text,true);
    if public.alumni_home()::text like '%'||m::text||'%' then raise exception 'pending visible'; end if;
    begin perform public.alumni_change('request',m,1,ask); raise exception 'pending accepts requests'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',officer::text,true);
    perform public.alumni_change('approve_profile',m,1,'{}');
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    begin perform public.alumni_change('request',m,2,ask); raise exception 'self request'; exception when insufficient_privilege then null; end;
    perform public.alumni_change('story',m,2,case_study);
    select (v->>'id')::uuid into strict story from jsonb_array_elements(public.alumni_home()->'stories') v where v->>'mentor'=m::text;
    perform set_config('request.jwt.claim.sub',learner::text,true);
    if public.alumni_home()::text like '%'||story::text||'%' or public.alumni_home()->'mentors'->0->>'usn' is not null then raise exception 'private information'; end if;
    perform public.alumni_change('request',m,2,ask);
    select (v->>'id')::uuid into strict thread from jsonb_array_elements(public.alumni_home()->'requests') v
        where v->>'mentor'=m::text and v->>'state'='pending';
    begin perform public.alumni_change('request',m,2,ask); raise exception 'duplicate'; exception when unique_violation then null; end;
    begin perform public.alumni_change('accept',thread,1,'{}'); raise exception 'student accepted own request'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',officer::text,true);
    perform public.alumni_change('approve_story',story,1,'{}');
    if public.alumni_home()->'requests'<>'[]' then raise exception 'staff can read private messages'; end if;
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    perform public.alumni_change('accept',thread,1,'{}');
    perform public.alumni_change('reply',thread,2,'{"body":"Try an example with missing customer IDs."}');
    perform set_config('request.jwt.claim.sub',outsider::text,true);
    snapshot := public.alumni_home();
    if snapshot::text like '%'||thread::text||'%' or not exists
        (select 1 from jsonb_array_elements(snapshot->'stories') v where v->>'id'=story::text and v->>'company'='Example Labs')
        then raise exception 'projection'; end if;
    begin perform public.alumni_change('reply',thread,3,'{"body":"foo"}'); raise exception 'outsider reply'; exception when insufficient_privilege then null; end;
    begin perform public.alumni_change('withdraw_story',story,2,'{}'); raise exception 'outsider removal'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',learner::text,true);
    begin perform public.alumni_change('reply',thread,2,'{"body":"stale"}'); raise exception 'stale request'; exception when sqlstate 'PT409' then null; end;
    perform public.alumni_change('reply',thread,3,'{"body":"Thank you!"}');
    if not exists(select 1 from jsonb_array_elements(public.alumni_home()->'requests') v
        where v->>'id'=thread::text and jsonb_array_length(v->'messages')=2) then raise exception 'reply missing'; end if;
    perform set_config('request.jwt.claim.sub',officer::text,true);
    perform public.alumni_change('return_story',story,2,'{"note":"Remove private details."}');
    perform public.alumni_change('return_profile',m,2,'{"note":"Please confirm the employer."}');
    perform set_config('request.jwt.claim.sub',learner::text,true);
    snapshot := public.alumni_home();
    if snapshot::text like '%'||m::text||'%' then raise exception 'revocation failed'; end if;
    reset role;
    if (select state from recruvia_private.mentor_threads where id=thread) is distinct from 'closed' then raise exception 'open request'; end if;
    set local role authenticated;
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    perform public.alumni_change('profile',m,3,draft);
    perform set_config('request.jwt.claim.sub',officer::text,true);
    perform public.alumni_change('approve_profile',m,4,'{}');
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    perform public.alumni_change('availability',m,5,'{}');
    perform set_config('request.jwt.claim.sub',learner::text,true);
    begin perform public.alumni_change('request',m,6,ask); raise exception 'requests were paused'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    perform public.alumni_change('availability',m,6,'{}');
    perform set_config('request.jwt.claim.sub',learner::text,true);
    begin perform public.alumni_change('request',m,7,ask||'{"question":"Please call 1234567890 today."}'); raise exception 'contact details'; exception when invalid_parameter_value then null; end;
    perform public.alumni_change('request',m,7,ask);
    select (v->>'id')::uuid into strict thread from jsonb_array_elements(public.alumni_home()->'requests') v
        where v->>'mentor'=m::text and v->>'state'='pending';
    perform public.alumni_change('cancel',thread,1,'{}');
    perform public.alumni_change('request',m,7,ask);
    select (v->>'id')::uuid into strict thread from jsonb_array_elements(public.alumni_home()->'requests') v
        where v->>'mentor'=m::text and v->>'state'='pending';
    perform set_config('request.jwt.claim.sub',mentor_id::text,true);
    perform public.alumni_change('decline',thread,1,'{}');
    perform set_config('request.jwt.claim.sub',learner::text,true);
    begin perform public.alumni_change('request',m,7,ask); raise exception 'decline cooldown'; exception when sqlstate 'PT429' then null; end;
    reset role;
    update public.students set full_name='Classroom identity change' where id=mentor_id;
    if (select state from recruvia_private.mentors where id=m) is distinct from 'returned' then raise exception 'verification carried over'; end if;
end $$;
select 'Alumni access, moderation, company stories, messages and withdrawal passed' as result;
rollback;
