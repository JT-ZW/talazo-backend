begin;
alter table public.talazo_accounts
 add column gender text check(gender in ('male','female')),
 add column date_of_birth date check(date_of_birth between date '0001-01-01' and (now() at time zone 'Africa/Harare')::date),
 add column reported_sqm bigint check(reported_sqm between 1 and 100000000000);

create or replace function public.talazo_register_farmer(p_id uuid,p_user uuid,p_payload jsonb) returns void language plpgsql security definer set search_path='' as $$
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
 insert into public.talazo_accounts(user_id,email,name,status,approved_by,phone,community,plan,gender,date_of_birth,reported_sqm)
 values(p_user,p_payload->>'email',p_payload->>'name','active',auth.uid(),p_payload->>'phone',p_payload->>'community',p_payload->>'plan',nullif(p_payload->>'gender',''),nullif(p_payload->>'dateOfBirth','')::date,(p_payload->>'reportedSqm')::bigint)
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

create function public.talazo_farmer_demographics(p_user uuid,p_gender text,p_birth date,p_reported_sqm bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not talazo_private.admin() then raise exception 'Administrator required'; end if;
 update public.talazo_accounts set gender=p_gender,date_of_birth=p_birth,reported_sqm=p_reported_sqm
 where user_id=p_user and not exists(select 1 from public.platform_admins where user_id=p_user);
 if not found then raise exception 'Farmer account not found'; end if;
 insert into public.talazo_events(actor,action,resource) values(auth.uid(),'farmer_demographics_updated',p_user::text);
end $$;
revoke all on function public.talazo_farmer_demographics(uuid,text,date,bigint) from public,anon;
grant execute on function public.talazo_farmer_demographics(uuid,text,date,bigint) to authenticated;
commit;
