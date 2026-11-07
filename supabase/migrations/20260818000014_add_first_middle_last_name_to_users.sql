-- ==============================================================================
-- PARA: Mobile-Based Tricycle Booking System for Makilala, North Cotabato
-- Migration 14: Add First Name, Middle Name, and Last Name to Users Table
-- ==============================================================================

-- 1. Add discrete name columns to public.users
alter table public.users
  add column if not exists first_name varchar(50),
  add column if not exists middle_name varchar(50),
  add column if not exists last_name varchar(50);

-- 2. Trigger function to keep full `name` synchronized with discrete name parts
create or replace function public.sync_user_name_fields()
returns trigger as $$
begin
  -- If first_name or last_name is provided, compute full name
  if new.first_name is not null or new.last_name is not null then
    new.name := trim(concat_ws(' ',
      nullif(trim(new.first_name), ''),
      nullif(trim(new.middle_name), ''),
      nullif(trim(new.last_name), '')
    ));
    -- Fallback if resulting name is empty
    if new.name = '' or new.name is null then
      new.name := coalesce(old.name, split_part(new.email, '@', 1));
    end if;
  -- Else if name is provided but first_name is null (e.g. legacy write), extract first and last name
  elsif (new.first_name is null or trim(new.first_name) = '') and new.name is not null and trim(new.name) <> '' then
    if position(' ' in trim(new.name)) > 0 then
      new.first_name := split_part(trim(new.name), ' ', 1);
      new.last_name := trim(substring(trim(new.name) from length(new.first_name) + 2));
    else
      new.first_name := trim(new.name);
      new.last_name := '';
    end if;
  end if;

  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_sync_user_name_fields on public.users;
create trigger trg_sync_user_name_fields
  before insert or update of first_name, middle_name, last_name, name on public.users
  for each row execute function public.sync_user_name_fields();

-- 3. Backfill existing records in public.users where first_name is null
update public.users
set
  first_name = case
    when position(' ' in trim(name)) > 0 then split_part(trim(name), ' ', 1)
    else trim(name)
  end,
  last_name = case
    when position(' ' in trim(name)) > 0 then trim(substring(trim(name) from length(split_part(trim(name), ' ', 1)) + 2))
    else ''
  end
where first_name is null and name is not null and trim(name) <> '';

-- 4. Update handle_new_auth_user() to support discrete name metadata
create or replace function public.handle_new_auth_user()
returns trigger as $$
declare
  v_role text;
  v_first_name text;
  v_middle_name text;
  v_last_name text;
  v_name text;
  v_phone text;
begin
  v_role := case
    when new.raw_user_meta_data->>'role' in ('passenger', 'driver')
      then new.raw_user_meta_data->>'role'
    else 'passenger'
  end;

  v_first_name := nullif(trim(new.raw_user_meta_data->>'first_name'), '');
  v_middle_name := nullif(trim(new.raw_user_meta_data->>'middle_name'), '');
  v_last_name := nullif(trim(new.raw_user_meta_data->>'last_name'), '');

  if v_first_name is not null or v_last_name is not null then
    v_name := trim(concat_ws(' ', v_first_name, v_middle_name, v_last_name));
  else
    v_name := coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1));
  end if;

  v_phone := new.raw_user_meta_data->>'phone';

  insert into public.users (user_id, email, first_name, middle_name, last_name, name, phone, role, status)
  values (new.id, new.email, v_first_name, v_middle_name, v_last_name, v_name, v_phone, v_role, 'active')
  on conflict (user_id) do update
  set
    -- never downgrade an administrator promoted by another admin
    role = case
      when public.users.role = 'admin' then 'admin'
      else excluded.role
    end,
    first_name = coalesce(excluded.first_name, public.users.first_name),
    middle_name = coalesce(excluded.middle_name, public.users.middle_name),
    last_name = coalesce(excluded.last_name, public.users.last_name),
    name = coalesce(excluded.name, public.users.name),
    phone = coalesce(excluded.phone, public.users.phone),
    updated_at = now();

  return new;
end;
$$ language plpgsql security definer;

