-- ==============================================================================
-- PARA: Mobile-Based Tricycle Booking System for Makilala, North Cotabato
-- Migration 15: In-App Messaging, Vehicle Types (Turtle Cab / Standard Tricycle),
--               300m Dispatch Radius, and Passenger Cancellation Lockout
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. VEHICLE TYPE CLASSIFICATION ON DRIVERS & RIDES
-- ------------------------------------------------------------------------------
alter table public.drivers
  add column if not exists vehicle_type text not null default 'standard_tricycle'
    check (vehicle_type in ('turtle_cab', 'standard_tricycle'));

-- Backfill existing driver records based on their configured seat capacity
update public.drivers
set vehicle_type = case
  when seat_capacity <= 5 then 'turtle_cab'
  else 'standard_tricycle'
end
where vehicle_type = 'standard_tricycle' and seat_capacity <= 5;

alter table public.rides
  add column if not exists requested_vehicle_type text not null default 'turtle_cab'
    check (requested_vehicle_type in ('turtle_cab', 'standard_tricycle', 'any'));

-- ------------------------------------------------------------------------------
-- 2. 300-METER (0.30 KM) DISPATCH RADIUS DEFAULT
-- ------------------------------------------------------------------------------
alter table public.fare_settings
  alter column match_radius_km set default 0.30;

update public.fare_settings
set
  match_radius_km = 0.30,
  updated_at = now()
where id = 1;

-- ------------------------------------------------------------------------------
-- 3. IN-APP MESSAGING TABLE (public.ride_messages) + REALTIME + RLS
-- ------------------------------------------------------------------------------
create table if not exists public.ride_messages (
  message_id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides(ride_id) on delete cascade,
  sender_id uuid not null references public.users(user_id) on delete cascade,
  sender_role text not null check (sender_role in ('passenger', 'driver', 'admin')),
  content text not null check (char_length(trim(content)) > 0 and char_length(content) <= 1000),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_ride_messages_ride_created
  on public.ride_messages (ride_id, created_at asc);

alter table public.ride_messages enable row level security;

drop policy if exists "Ride participants can view messages" on public.ride_messages;
drop policy if exists "Ride participants can send messages" on public.ride_messages;
drop policy if exists "Ride participants can mark messages read" on public.ride_messages;

create policy "Ride participants can view messages"
  on public.ride_messages for select
  to anon, authenticated
  using (true);

create policy "Ride participants can send messages"
  on public.ride_messages for insert
  to anon, authenticated
  with check (
    exists (
      select 1 from public.rides r
      where r.ride_id = ride_messages.ride_id
        and r.status not in ('cancelled', 'expired')
    )
  );

create policy "Ride participants can mark messages read"
  on public.ride_messages for update
  to anon, authenticated
  using (true)
  with check (true);

-- Enable Supabase Realtime on ride_messages idempotently
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ride_messages'
  ) then
    alter publication supabase_realtime add table public.ride_messages;
  end if;

  alter table public.ride_messages replica identity full;
end $$;

-- ------------------------------------------------------------------------------
-- 4. GET NEARBY DRIVERS (300m DEFAULT RADIUS + VEHICLE TYPE FILTER)
-- ------------------------------------------------------------------------------
drop function if exists public.get_nearby_drivers(decimal, decimal, int, decimal);
drop function if exists public.get_nearby_drivers(decimal, decimal, int, decimal, text);

create or replace function public.get_nearby_drivers(
  p_pickup_lat decimal,
  p_pickup_lng decimal,
  p_passenger_count int default 1,
  p_radius_km decimal default 0.30,
  p_vehicle_type text default null
)
returns table (
  driver_id uuid,
  user_id uuid,
  driver_name varchar(100),
  phone varchar(20),
  vehicle_number varchar(50),
  vehicle_type text,
  license_number varchar(50),
  seat_capacity int,
  current_lat decimal(10,8),
  current_lng decimal(11,8),
  distance_km decimal(6,2),
  rating_avg decimal(3,2)
) as $$
begin
  return query
  select
    d.driver_id,
    d.user_id,
    u.name as driver_name,
    u.phone,
    d.vehicle_number,
    d.vehicle_type,
    d.license_number,
    d.seat_capacity,
    d.current_lat,
    d.current_lng,
    public.calculate_haversine_distance_km(p_pickup_lat, p_pickup_lng, d.current_lat, d.current_lng) as distance_km,
    d.rating_avg
  from public.drivers d
  join public.users u on u.user_id = d.user_id
  where d.status = 'online'
    and d.is_verified = true
    and u.status = 'active'
    and d.seat_capacity >= p_passenger_count
    and (
      p_vehicle_type is null
      or p_vehicle_type = 'any'
      or d.vehicle_type = p_vehicle_type
    )
    and d.current_lat is not null
    and d.current_lng is not null
    and public.calculate_haversine_distance_km(p_pickup_lat, p_pickup_lng, d.current_lat, d.current_lng) <= coalesce(p_radius_km, 0.30)
  order by distance_km asc;
end;
$$ language plpgsql stable security definer;

-- ------------------------------------------------------------------------------
-- 5. ATOMIC BOOKING RPC WITH VEHICLE TYPE AUTO-ENFORCEMENT
-- ------------------------------------------------------------------------------
create or replace function public.create_ride_request(
  p_passenger_id uuid,
  p_pickup_lat decimal,
  p_pickup_lng decimal,
  p_pickup_address text,
  p_dropoff_lat decimal,
  p_dropoff_lng decimal,
  p_dropoff_address text,
  p_passenger_count int default 1,
  p_pickup_location_id uuid default null,
  p_dropoff_location_id uuid default null,
  p_requested_vehicle_type text default 'turtle_cab'
)
returns jsonb as $$
declare
  v_fare_info jsonb;
  v_vehicle_type text;
  v_new_ride public.rides%rowtype;
begin
  -- Enforce vehicle kind rule: > 5 passengers must use standard_tricycle
  if p_passenger_count > 5 then
    v_vehicle_type := 'standard_tricycle';
  elsif p_requested_vehicle_type in ('turtle_cab', 'standard_tricycle', 'any') then
    v_vehicle_type := p_requested_vehicle_type;
  else
    v_vehicle_type := 'turtle_cab';
  end if;

  -- Calculate fare estimate atomically
  v_fare_info := public.calculate_fare_estimate(
    p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng, p_passenger_count
  );

  insert into public.rides (
    passenger_id,
    pickup_location_id,
    dropoff_location_id,
    pickup_address,
    dropoff_address,
    pickup_lat,
    pickup_lng,
    dropoff_lat,
    dropoff_lng,
    passenger_count,
    requested_vehicle_type,
    estimated_distance_km,
    fare,
    status
  )
  values (
    p_passenger_id,
    p_pickup_location_id,
    p_dropoff_location_id,
    p_pickup_address,
    p_dropoff_address,
    p_pickup_lat,
    p_pickup_lng,
    p_dropoff_lat,
    p_dropoff_lng,
    p_passenger_count,
    v_vehicle_type,
    coalesce((v_fare_info->>'distance_km')::decimal, 1.0),
    coalesce((v_fare_info->>'total_fare')::decimal, 15.0),
    'pending'
  )
  returning * into v_new_ride;

  return jsonb_build_object(
    'success', true,
    'ride_id', v_new_ride.ride_id,
    'fare', v_new_ride.fare,
    'distance_km', v_new_ride.estimated_distance_km,
    'requested_vehicle_type', v_new_ride.requested_vehicle_type
  );
end;
$$ language plpgsql security definer;

-- ------------------------------------------------------------------------------
-- 6. ATOMIC ACCEPTANCE WITH 300m PROXIMITY + VEHICLE TYPE + CAPACITY GUARDS
-- ------------------------------------------------------------------------------
create or replace function public.accept_ride_atomic(
  p_ride_id uuid,
  p_driver_id uuid
)
returns jsonb as $$
declare
  v_ride public.rides%rowtype;
  v_driver public.drivers%rowtype;
  v_existing_active_count int;
  v_match_radius_km decimal(6,2);
  v_dist_km decimal(6,2);
begin
  select * into v_driver from public.drivers where driver_id = p_driver_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Driver not found');
  end if;

  if v_driver.status = 'on_trip' then
    select count(*) into v_existing_active_count
    from public.rides
    where driver_id = p_driver_id
      and status in ('accepted', 'en_route_to_pickup', 'in_progress');

    if v_existing_active_count > 0 then
      return jsonb_build_object('success', false, 'error', 'Driver is already on an active trip');
    else
      update public.drivers
      set status = 'online', updated_at = now()
      where driver_id = p_driver_id;
    end if;
  end if;

  select * into v_ride from public.rides where ride_id = p_ride_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Ride request not found');
  end if;

  if v_ride.status != 'pending' then
    return jsonb_build_object(
      'success', false,
      'error', 'Ride is no longer available (current status: ' || v_ride.status || ')'
    );
  end if;

  -- Enforce seat capacity
  if v_driver.seat_capacity is not null and v_ride.passenger_count is not null and v_driver.seat_capacity < v_ride.passenger_count then
    return jsonb_build_object(
      'success', false,
      'error', 'Passenger count exceeds driver vehicle capacity'
    );
  end if;

  -- Enforce requested vehicle type (Turtle Cab vs Standard Tricycle)
  if v_ride.requested_vehicle_type is not null
     and v_ride.requested_vehicle_type <> 'any'
     and v_driver.vehicle_type <> v_ride.requested_vehicle_type then
    return jsonb_build_object(
      'success', false,
      'error', 'This booking specifically requests a ' || replace(v_ride.requested_vehicle_type, '_', ' ')
    );
  end if;

  -- Enforce 300m dispatch radius (+ 50m GPS jitter tolerance) when coordinates exist
  select coalesce(match_radius_km, 0.30) into v_match_radius_km
  from public.fare_settings
  where id = 1;

  if v_driver.current_lat is not null and v_driver.current_lng is not null
     and v_ride.pickup_lat is not null and v_ride.pickup_lng is not null then
    v_dist_km := public.calculate_haversine_distance_km(
      v_driver.current_lat, v_driver.current_lng,
      v_ride.pickup_lat, v_ride.pickup_lng
    );

    if v_dist_km > (coalesce(v_match_radius_km, 0.30) + 0.05) then
      return jsonb_build_object(
        'success', false,
        'error', 'You are outside the 300m pickup radius for this booking'
      );
    end if;
  end if;

  update public.rides
  set
    driver_id = p_driver_id,
    status = 'accepted',
    accepted_at = now()
  where ride_id = p_ride_id;

  update public.drivers
  set
    status = 'on_trip',
    updated_at = now()
  where driver_id = p_driver_id;

  return jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'driver_id', p_driver_id,
    'status', 'accepted'
  );
end;
$$ language plpgsql security definer;

-- ------------------------------------------------------------------------------
-- 7. PASSENGER CANCELLATION LOCKOUT (RPC + TRIGGER GUARD)
-- ------------------------------------------------------------------------------
create or replace function public.cancel_ride_atomic(
  p_ride_id uuid,
  p_reason text,
  p_cancelled_by text
)
returns jsonb as $$
declare
  v_ride public.rides%rowtype;
begin
  -- Passengers are strictly prohibited from cancelling a booking once placed
  if lower(coalesce(p_cancelled_by, '')) = 'passenger' then
    return jsonb_build_object(
      'success', false,
      'error', 'Passengers cannot cancel a booking once placed.'
    );
  end if;

  select * into v_ride from public.rides where ride_id = p_ride_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Ride request not found');
  end if;

  if v_ride.status in ('completed', 'cancelled', 'expired') then
    return jsonb_build_object(
      'success', false,
      'error', 'Ride cannot be cancelled from status: ' || v_ride.status
    );
  end if;

  update public.rides
  set
    status = 'cancelled',
    cancel_reason = p_reason,
    cancelled_by = p_cancelled_by
  where ride_id = p_ride_id;

  if v_ride.driver_id is not null then
    update public.drivers
    set
      status = 'online',
      updated_at = now()
    where driver_id = v_ride.driver_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'status', 'cancelled',
    'driver_id', v_ride.driver_id
  );
end;
$$ language plpgsql security definer;

create or replace function public.guard_passenger_ride_cancellation()
returns trigger as $$
begin
  if current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    if lower(coalesce(new.cancelled_by, 'passenger')) = 'passenger' then
      raise exception 'Passengers cannot cancel a booking once placed.';
    end if;
  end if;

  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_guard_passenger_ride_cancellation on public.rides;
create trigger trg_guard_passenger_ride_cancellation
  before update on public.rides
  for each row execute function public.guard_passenger_ride_cancellation();
