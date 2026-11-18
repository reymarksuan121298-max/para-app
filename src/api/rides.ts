import { supabase } from './supabaseClient';
import { FareEstimateResult, Ride, RideStatus, VehicleType } from '../types';

export interface CreateRideParams {
  passenger_id: string;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string;
  dropoff_lat: number;
  dropoff_lng: number;
  dropoff_address: string;
  passenger_count: number;
  requested_vehicle_type?: VehicleType;
  pickup_location_id?: string;
  dropoff_location_id?: string;
}

export async function requestRide(params: CreateRideParams): Promise<Ride> {
  // 1. Calculate fare
  const { data: fareData, error: fareError } = await supabase.rpc('calculate_fare_estimate', {
    p_pickup_lat: params.pickup_lat,
    p_pickup_lng: params.pickup_lng,
    p_dropoff_lat: params.dropoff_lat,
    p_dropoff_lng: params.dropoff_lng,
    p_passenger_count: params.passenger_count,
  });

  if (fareError) throw fareError;

  const isUUID = (str?: string) =>
    str ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str) : false;

  // 2. Ensure valid database location records exist for pickup and dropoff
  let pickupLocId = isUUID(params.pickup_location_id) ? params.pickup_location_id : null;
  if (!pickupLocId) {
    try {
      const { data: pLoc } = await supabase
        .from('locations')
        .insert({
          latitude: params.pickup_lat,
          longitude: params.pickup_lng,
          address: params.pickup_address,
        })
        .select('location_id')
        .maybeSingle();
      if (pLoc) pickupLocId = pLoc.location_id;
    } catch {}
  }

  // If location insert was restricted or unavailable, fetch existing default location
  if (!pickupLocId) {
    const { data: fallbackLoc } = await supabase
      .from('locations')
      .select('location_id')
      .limit(1)
      .maybeSingle();
    if (fallbackLoc) pickupLocId = fallbackLoc.location_id;
  }

  let dropoffLocId = isUUID(params.dropoff_location_id) ? params.dropoff_location_id : null;
  if (!dropoffLocId) {
    try {
      const { data: dLoc } = await supabase
        .from('locations')
        .insert({
          latitude: params.dropoff_lat,
          longitude: params.dropoff_lng,
          address: params.dropoff_address,
        })
        .select('location_id')
        .maybeSingle();
      if (dLoc) dropoffLocId = dLoc.location_id;
    } catch {}
  }

  if (!dropoffLocId) {
    dropoffLocId = pickupLocId;
  }

  const effectiveVehicleType: VehicleType =
    params.passenger_count > 5
      ? 'standard_tricycle'
      : params.requested_vehicle_type || 'turtle_cab';

  // 3. Try creating ride request via atomic RPC function
  try {
    const { data: rpcResult, error: rpcError } = await supabase.rpc('create_ride_request', {
      p_passenger_id: params.passenger_id,
      p_pickup_lat: params.pickup_lat,
      p_pickup_lng: params.pickup_lng,
      p_pickup_address: params.pickup_address,
      p_dropoff_lat: params.dropoff_lat,
      p_dropoff_lng: params.dropoff_lng,
      p_dropoff_address: params.dropoff_address,
      p_passenger_count: params.passenger_count,
      p_pickup_location_id: pickupLocId,
      p_dropoff_location_id: dropoffLocId,
      p_requested_vehicle_type: effectiveVehicleType,
    });

    if (!rpcError && rpcResult?.ride_id) {
      return await getRideDetails(rpcResult.ride_id);
    }
  } catch {}

  // 4. Fallback: Direct table insert
  const { data: ride, error: rideError } = await supabase
    .from('rides')
    .insert({
      passenger_id: params.passenger_id,
      pickup_location_id: pickupLocId,
      dropoff_location_id: dropoffLocId,
      pickup_address: params.pickup_address,
      dropoff_address: params.dropoff_address,
      pickup_lat: params.pickup_lat,
      pickup_lng: params.pickup_lng,
      dropoff_lat: params.dropoff_lat,
      dropoff_lng: params.dropoff_lng,
      passenger_count: params.passenger_count,
      requested_vehicle_type: effectiveVehicleType,
      estimated_distance_km: fareData.distance_km,
      fare: fareData.total_fare,
      status: 'pending',
    })
    .select(
      `
      *,
      passenger:passengers(*, user:users(*)),
      driver:drivers(*, user:users(*))
    `
    )
    .single();

  if (rideError) throw rideError;
  return ride as Ride;
}

export async function getRideDetails(rideId: string): Promise<Ride> {
  const { data, error } = await supabase
    .from('rides')
    .select(
      `
      *,
      passenger:passengers(*, user:users(*)),
      driver:drivers(*, user:users(*))
    `
    )
    .eq('ride_id', rideId)
    .single();

  if (error) throw error;
  return data as Ride;
}

export async function acceptRide(rideId: string, driverId: string) {
  try {
    const { data, error } = await supabase.rpc('accept_ride_atomic', {
      p_ride_id: rideId,
      p_driver_id: driverId,
    });

    if (!error) {
      if (data && !data.success) {
        throw new Error(data.error || 'Failed to accept ride');
      }
      return data;
    }
  } catch (err: any) {
    if (err?.message && !err.message.includes('function') && !err.message.includes('RPC')) {
      throw err;
    }
  }

  // Resilient direct fallback: assign driver and mark accepted
  const { data: rideData, error: rideError } = await supabase
    .from('rides')
    .update({
      driver_id: driverId,
      status: 'accepted',
      accepted_at: new Date().toISOString(),
    })
    .eq('ride_id', rideId)
    .eq('status', 'pending')
    .select()
    .single();

  if (rideError) throw new Error(rideError.message || 'Ride is no longer available');

  // Mark driver as on_trip
  try {
    await supabase
      .from('drivers')
      .update({
        status: 'on_trip',
        updated_at: new Date().toISOString(),
      })
      .eq('driver_id', driverId);
  } catch {}

  return { success: true, ride_id: rideId, driver_id: driverId, status: 'accepted' };
}

export async function updateRideStatus(rideId: string, status: RideStatus) {
  const updatePayload: any = { status };
  if (status === 'in_progress') {
    updatePayload.started_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('rides')
    .update(updatePayload)
    .eq('ride_id', rideId)
    .select()
    .single();

  if (error) throw error;
  return data as Ride;
}

export async function completeTrip(rideId: string, driverId: string) {
  try {
    const { data, error } = await supabase.rpc('complete_ride_and_payment', {
      p_ride_id: rideId,
      p_driver_id: driverId,
    });
    if (!error) return data;
  } catch {}

  // Direct fallback update if RPC is missing or fails
  const now = new Date().toISOString();
  const { data: rideData, error: rideError } = await supabase
    .from('rides')
    .update({
      status: 'completed',
      completed_at: now,
      payment_status: 'paid',
    })
    .eq('ride_id', rideId)
    .select()
    .single();

  if (rideError) throw rideError;

  // Insert payment record
  try {
    await supabase.from('payments').insert({
      ride_id: rideId,
      amount: rideData.fare,
      payment_method: 'cash',
      payment_status: 'completed',
      paid_at: now,
    });
  } catch {}

  // Restore driver status to online
  try {
    await supabase
      .from('drivers')
      .update({
        status: 'online',
        updated_at: now,
      })
      .eq('driver_id', driverId);
  } catch {}

  return { success: true };
}

export async function cancelRide(
  rideId: string,
  reason: string,
  cancelledBy: 'passenger' | 'driver' | 'system'
) {
  if (cancelledBy === 'passenger') {
    throw new Error('Passengers cannot cancel a booking once placed.');
  }

  // 1. Try atomic RPC function (which automatically resets driver status to online)
  try {
    const { data, error } = await supabase.rpc('cancel_ride_atomic', {
      p_ride_id: rideId,
      p_reason: reason,
      p_cancelled_by: cancelledBy,
    });
    if (!error && data?.success) {
      return await getRideDetails(rideId);
    }
    if (!error && data && data.success === false && data.error) {
      throw new Error(data.error);
    }
  } catch (rpcErr) {
    if (rpcErr instanceof Error && rpcErr.message.includes('cannot cancel')) {
      throw rpcErr;
    }
  }

  // 2. Direct fallback: identify assigned driver
  let assignedDriverId: string | null = null;
  try {
    const { data: existingRide } = await supabase
      .from('rides')
      .select('driver_id')
      .eq('ride_id', rideId)
      .maybeSingle();
    assignedDriverId = existingRide?.driver_id || null;
  } catch {}

  const { data, error } = await supabase
    .from('rides')
    .update({
      status: 'cancelled',
      cancel_reason: reason,
      cancelled_by: cancelledBy,
    })
    .eq('ride_id', rideId)
    .select()
    .single();

  if (error) throw error;

  // Restore driver to online if one was assigned
  if (assignedDriverId) {
    try {
      await supabase
        .from('drivers')
        .update({
          status: 'online',
          updated_at: new Date().toISOString(),
        })
        .eq('driver_id', assignedDriverId);
    } catch {}
  }

  return data as Ride;
}

export async function rateRide(rideId: string, rating: number, comment?: string) {
  const { data, error } = await supabase.rpc('submit_ride_rating', {
    p_ride_id: rideId,
    p_rating: rating,
    p_comment: comment || null,
  });

  if (error) throw error;
  return data;
}

export async function getPassengerRideHistory(passengerId: string): Promise<Ride[]> {
  const { data, error } = await supabase
    .from('rides')
    .select(
      `
      *,
      driver:drivers(*, user:users(*))
    `
    )
    .eq('passenger_id', passengerId)
    .order('requested_at', { ascending: false });

  if (error) throw error;
  return (data || []) as Ride[];
}

export async function getDriverTripHistory(driverId: string): Promise<Ride[]> {
  const { data, error } = await supabase
    .from('rides')
    .select(
      `
      *,
      passenger:passengers(*, user:users(*))
    `
    )
    .eq('driver_id', driverId)
    .order('requested_at', { ascending: false });

  if (error) throw error;
  return (data || []) as Ride[];
}

export function subscribeToRideChanges(rideId: string, callback: (ride: Ride) => void) {
  return supabase
    .channel(`ride_${rideId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'rides',
        filter: `ride_id=eq.${rideId}`,
      },
      async () => {
        try {
          const freshRide = await getRideDetails(rideId);
          callback(freshRide);
        } catch {
          // ignore transient fetch errors
        }
      }
    )
    .subscribe();
}

export async function getPendingRides(): Promise<Ride[]> {
  const { data, error } = await supabase
    .from('rides')
    .select(
      `
      *,
      passenger:passengers(*, user:users(*)),
      driver:drivers(*, user:users(*))
    `
    )
    .eq('status', 'pending')
    .order('requested_at', { ascending: false })
    .limit(10);

  if (error) return [];
  return (data || []) as Ride[];
}

export function subscribeToPendingRides(
  onNewPending: (ride: Ride) => void,
  onRideCancelledOrTaken?: (rideId: string, status?: string) => void
) {
  // Also perform an immediate fetch of existing pending rides
  getPendingRides().then((rides) => {
    if (rides.length > 0) {
      onNewPending(rides[0]);
    }
  }).catch(() => {});

  return supabase
    .channel('pending_rides_realtime')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'rides',
      },
      async (payload) => {
        try {
          const newRecord = payload.new as any;
          const oldRecord = payload.old as any;
          const rideId = newRecord?.ride_id || oldRecord?.ride_id;

          if (newRecord && newRecord.status === 'pending') {
            const freshRide = await getRideDetails(newRecord.ride_id);
            onNewPending(freshRide);
          } else if (newRecord && (newRecord.status === 'cancelled' || newRecord.status === 'accepted')) {
            if (onRideCancelledOrTaken && rideId) {
              onRideCancelledOrTaken(rideId, newRecord.status);
            }
          }
        } catch {
          // ignore
        }
      }
    )
    .subscribe();
}
