-- ==============================================================================
-- PARA: Mobile-Based Tricycle Booking System for Makilala, North Cotabato
-- Migration 13: Fix Ride Lifecycle, Cancellation & Driver Availability State
-- ==============================================================================

-- 1. ATOMIC RIDE CANCELLATION WITH DRIVER AVAILABILITY RESET
create or replace function public.cancel_ride_atomic(
  p_ride_id uuid,
  p_reason text,
  p_cancelled_by text
)
returns jsonb as $$
declare
  v_ride public.rides%rowtype;
begin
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

  -- Update ride record to cancelled
  update public.rides
  set
    status = 'cancelled',
    cancel_reason = p_reason,
    cancelled_by = p_cancelled_by
  where ride_id = p_ride_id;

  -- If a driver was assigned, atomically restore their availability to 'online'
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

-- 2. ENHANCED ATOMIC RIDE ACCEPTANCE (SELF-HEALS ORPHANED DRIVER 'ON_TRIP' STATUS)
create or replace function public.accept_ride_atomic(
  p_ride_id uuid,
  p_driver_id uuid
)
returns jsonb as $$
declare
  v_ride public.rides%rowtype;
  v_driver public.drivers%rowtype;
  v_existing_active_count int;
begin
  -- Lock and fetch driver
  select * into v_driver from public.drivers where driver_id = p_driver_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Driver not found');
  end if;

  -- Self-healing check: if driver status is 'on_trip', check whether they actually have an active ride
  if v_driver.status = 'on_trip' then
    select count(*) into v_existing_active_count
    from public.rides
    where driver_id = p_driver_id
      and status in ('accepted', 'en_route_to_pickup', 'in_progress');

    if v_existing_active_count > 0 then
      return jsonb_build_object('success', false, 'error', 'Driver is already on an active trip');
    else
      -- Orphaned status detected (e.g. from previously aborted session), auto-heal to online
      update public.drivers
      set status = 'online', updated_at = now()
      where driver_id = p_driver_id;
    end if;
  end if;

  -- Lock and fetch ride with exclusive lock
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

  if v_driver.seat_capacity is not null and v_ride.passenger_count is not null and v_driver.seat_capacity < v_ride.passenger_count then
    return jsonb_build_object(
      'success', false,
      'error', 'Passenger count exceeds driver vehicle capacity'
    );
  end if;

  -- Update ride to accepted & link driver
  update public.rides
  set
    driver_id = p_driver_id,
    status = 'accepted',
    accepted_at = now()
  where ride_id = p_ride_id;

  -- Update driver status to on_trip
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

-- 3. PERMISSIONS GRANT FOR APPLICATION ROLES
grant execute on function public.cancel_ride_atomic(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.accept_ride_atomic(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.complete_ride_and_payment(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.calculate_fare_estimate(decimal, decimal, decimal, decimal, int) to anon, authenticated, service_role;
grant execute on function public.submit_ride_rating(uuid, int, text) to anon, authenticated, service_role;
