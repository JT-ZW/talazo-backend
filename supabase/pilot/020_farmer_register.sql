begin;
alter table public.talazo_accounts
 add column phone text not null default '' check(length(phone)<=60),
 add column community text not null default '' check(length(community)<=120),
 add column plan text not null default 'unassigned' check(plan in ('unassigned','free','paid'));

create table public.talazo_farmer_drafts (
 id uuid primary key,
 payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=300000),
 updated_at timestamptz not null default now(),
 registered_user uuid references public.talazo_accounts(user_id) on delete cascade
);
alter table public.talazo_farmer_drafts enable row level security;
revoke all on public.talazo_farmer_drafts from public,anon,authenticated;
grant select on public.talazo_farmer_drafts to authenticated;
create policy farmer_drafts_admin on public.talazo_farmer_drafts for select to authenticated using (public.talazo_is_admin());

create function public.talazo_farmer_admin_ids() returns setof uuid language sql stable security definer set search_path='' as $$
 select user_id from public.platform_admins where talazo_private.admin();
$$;

create function public.talazo_save_farmer_draft(p_id uuid,p_payload jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 if not talazo_private.admin() then raise exception 'Administrator required'; end if;
 insert into public.talazo_farmer_drafts(id,payload) values(p_id,p_payload)
 on conflict(id) do update set payload=excluded.payload,updated_at=now()
 where talazo_farmer_drafts.registered_user is null;
 if not found then raise exception 'This draft was already registered'; end if;
end $$;

create function public.talazo_register_farmer(p_id uuid,p_user uuid,p_payload jsonb) returns void language plpgsql security definer set search_path='' as $$
declare
 completed uuid;
 farm_id uuid;
 field jsonb;
begin
 if not talazo_private.admin() then raise exception 'Administrator required'; end if;
 insert into public.talazo_farmer_drafts(id,payload) values(p_id,p_payload) on conflict(id) do nothing;
 select registered_user into completed from public.talazo_farmer_drafts where id=p_id for update;
 if completed=p_user then return; end if;
 if completed is not null then raise exception 'This draft was already registered'; end if;
 if nullif(trim(p_payload->>'name'),'') is null or length(p_payload->>'name')>120
    or coalesce(p_payload->>'mode','') not in ('full','invite') then
  raise exception 'Enter a farmer name and registration type';
 end if;
 if p_payload->>'mode'='full' and
    (coalesce(jsonb_typeof(p_payload->'fields'),'')<>'array' or jsonb_array_length(p_payload->'fields') not between 1 and 20) then
  raise exception 'Add one to 20 fields to the farm';
 end if;
 if exists(select 1 from public.platform_admins where user_id=p_user) then raise exception 'This email belongs to an administrator'; end if;
 if not exists(select 1 from auth.users where id=p_user and lower(email)=p_payload->>'email') then raise exception 'Identity mismatch'; end if;
 insert into public.talazo_accounts(user_id,email,name,status,approved_by,phone,community,plan)
 values(p_user,p_payload->>'email',p_payload->>'name','active',auth.uid(),p_payload->>'phone',p_payload->>'community',p_payload->>'plan')
 on conflict do nothing;
 if not found then raise exception 'This farmer is already registered. Open their record to send a new link'; end if;
 if p_payload->>'mode'='full' then
  farm_id:=public.talazo_add_farm(p_user,p_payload->>'farm',p_payload->>'district');
  for field in select value from jsonb_array_elements(p_payload->'fields') loop
   perform public.talazo_add_zone(farm_id,field->>'name',field->'boundary',field->>'cropCode',field->>'crop',nullif(field->>'sowing','')::date,field->>'notes');
  end loop;
 end if;
 update public.talazo_farmer_drafts set registered_user=p_user,payload='{}',updated_at=now() where id=p_id;
 insert into public.talazo_events(actor,action,resource) values(auth.uid(),'farmer_registered',p_user::text);
end $$;

create function public.talazo_farmer_plan(p_user uuid,p_plan text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not talazo_private.admin() then raise exception 'Administrator required'; end if;
 update public.talazo_accounts set plan=p_plan where user_id=p_user
 and not exists(select 1 from public.platform_admins where user_id=p_user);
 if not found then raise exception 'Farmer account not found'; end if;
 insert into public.talazo_events(actor,action,resource) values(auth.uid(),'farmer_plan_'||p_plan,p_user::text);
end $$;

revoke all on function public.talazo_farmer_admin_ids(),public.talazo_save_farmer_draft(uuid,jsonb),public.talazo_register_farmer(uuid,uuid,jsonb),public.talazo_farmer_plan(uuid,text) from public,anon;
grant execute on function public.talazo_farmer_admin_ids(),public.talazo_save_farmer_draft(uuid,jsonb),public.talazo_register_farmer(uuid,uuid,jsonb),public.talazo_farmer_plan(uuid,text) to authenticated;
commit;
