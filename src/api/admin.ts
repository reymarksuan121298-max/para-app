import { supabase } from './supabaseClient';
import { FareSettings, LocationItem, Ride, UserProfile, VehicleType } from '../types';
import { formatFullName } from '../utils/formatters';
import { DISPATCH_RADIUS_KM } from '../utils/constants';
import { resolveDriverVehicleType } from '../utils/vehicleSelection';

export interface CreateUserPayload {
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  name?: string;
  email: string;
  phone: string;
  role: 'passenger' | 'driver' | 'admin';
  password: string;
  license_number?: string;
  vehicle_number?: string;
  vehicle_type?: VehicleType;
  seat_capacity?: number;
}

export async function adminCreateUser(payload: CreateUserPayload): Promise<UserProfile> {
  const normalizedEmail = payload.email.trim().toLowerCase();
  const firstName = payload.first_name?.trim() || (payload.name ? payload.name.trim().split(' ')[0] : '');
  const middleName = payload.middle_name?.trim() || undefined;
  const lastName =
    payload.last_name?.trim() ||
    (payload.name ? payload.name.trim().substring(firstName.length).trim() : '');
  const fullName = formatFullName(firstName, middleName, lastName, payload.name?.trim() || 'User');

  // Check if email already exists
  const { data: existing } = await supabase
    .from('users')
    .select('user_id')
    .ilike('email', normalizedEmail)
    .maybeSingle();

  if (existing) {
    throw new Error('A user with this email address already exists.');
  }

  // 1. Create the Supabase Auth identity first. public.users.user_id is a
  // foreign key to auth.users(id), and password sign-in is only possible when
  // an auth account exists — creating the profile alone produces an account
  // that can never log in.
  //
  // signUp() replaces the active session with the new user, so the signed-in
  // administrator's session is captured up front and restored afterwards.
  const {
    data: { session: adminSession },
  } = await supabase.auth.getSession();

  const { data: authData, error: authError } = await supabase.auth.signUp({
    email: normalizedEmail,
    password: payload.password,
    options: {
      data: {
        first_name: firstName,
        middle_name: middleName,
        last_name: lastName,
        name: fullName,
        phone: payload.phone.trim(),
        role: payload.role,
      },
    },
  });

  // Restore the administrator session so creating an account never signs them out.
  if (adminSession) {
    await supabase.auth.setSession({
      access_token: adminSession.access_token,
      refresh_token: adminSession.refresh_token,
    });
  }

  if (authError) {
    throw new Error(authError.message || 'Failed to create login credentials for this account.');
  }

  // Supabase returns an obfuscated user (no identities) when the email is
  // already registered in auth.users.
  if (!authData?.user || (authData.user.identities && authData.user.identities.length === 0)) {
    throw new Error('A login account with this email address already exists.');
  }

  const userId = authData.user.id;

  // 2. Upsert the public profile linked to the newly created auth user. The
  // auth trigger may have already inserted a row, so this must not be an insert.
  const { data: newUser, error: userError } = await supabase
    .from('users')
    .upsert(
      {
        user_id: userId,
        first_name: firstName || null,
        middle_name: middleName || null,
        last_name: lastName || null,
        name: fullName,
        email: normalizedEmail,
        phone: payload.phone.trim(),
        role: payload.role,
        status: 'active',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )
    .select()
    .single();

  if (userError || !newUser) {
    throw new Error(userError?.message || 'Failed to create user account');
  }

  // 3. If passenger, create passenger record
  if (payload.role === 'passenger') {
    await supabase.from('passengers').insert({ user_id: userId });
  }

  // 4. If driver, create driver record
  if (payload.role === 'driver') {
    const shortSuffix = userId.substring(0, 4).toUpperCase();
    const resolvedVehicleType = resolveDriverVehicleType(payload.vehicle_type, payload.seat_capacity);
    const effectiveCapacity =
      resolvedVehicleType === 'turtle_cab' ? 5 : payload.seat_capacity || 6;
    await supabase.from('drivers').insert({
      user_id: userId,
      license_number: payload.license_number?.trim() || `LIC-${shortSuffix}`,
      vehicle_number: payload.vehicle_number?.trim() || `TR-${shortSuffix}`,
      vehicle_type: resolvedVehicleType,
      seat_capacity: effectiveCapacity,
      status: 'offline',
      is_verified: true,
    });
  }

  return newUser as UserProfile;
}

export async function updateUserRole(userId: string, role: 'passenger' | 'driver' | 'admin') {
  const { data, error } = await supabase
    .from('users')
    .update({ role, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .select()
    .single();

  if (error) throw error;
  return data as UserProfile;
}

export async function getAdminOverviewStats() {
  const [usersRes, driversRes, ridesRes, completedRidesRes] = await Promise.all([
    supabase.from('users').select('role', { count: 'exact' }),
    supabase.from('drivers').select('status', { count: 'exact' }),
    supabase.from('rides').select('status', { count: 'exact' }),
    supabase.from('rides').select('fare').eq('status', 'completed'),
  ]);

  const totalUsers = usersRes.count || 0;
  const totalDrivers = driversRes.count || 0;
  const totalRides = ridesRes.count || 0;

  const totalFareVolume = (completedRidesRes.data || []).reduce(
    (acc, cur) => acc + (Number(cur.fare) || 0),
    0
  );

  return {
    totalUsers,
    totalDrivers,
    totalRides,
    totalFareVolume,
  };
}

export async function getAllUsers(): Promise<UserProfile[]> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []) as UserProfile[];
}

export async function updateUserStatus(
  userId: string,
  status: 'active' | 'suspended' | 'pending_approval'
) {
  const { data, error } = await supabase
    .from('users')
    .update({ status })
    .eq('user_id', userId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function getFareSettings(): Promise<FareSettings> {
  const { data, error } = await supabase
    .from('fare_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  if (error) throw error;

  if (data) {
    return data as FareSettings;
  }

  // If table has no rows, fallback to default and seed row id 1
  const defaultSettings: FareSettings = {
    id: 1,
    base_fare: 15.0,
    base_distance_km: 2.0,
    rate_per_km: 8.0,
    rate_per_extra_passenger: 5.0,
    match_radius_km: DISPATCH_RADIUS_KM,
    request_timeout_seconds: 300,
    updated_at: new Date().toISOString(),
  };

  // Attempt to auto-seed row id 1
  try {
    const { data: inserted } = await supabase
      .from('fare_settings')
      .upsert(defaultSettings)
      .select()
      .maybeSingle();
    if (inserted) return inserted as FareSettings;
  } catch {}

  return defaultSettings;
}

export async function updateFareSettings(settings: Partial<FareSettings>) {
  const { data, error } = await supabase
    .from('fare_settings')
    .upsert({
      id: 1,
      ...settings,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) throw error;
  return data as FareSettings;
}

export async function getAllLocations(): Promise<LocationItem[]> {
  const { data, error } = await supabase
    .from('locations')
    .select('*')
    .order('is_popular', { ascending: false });

  if (error) throw error;
  return (data || []) as LocationItem[];
}

export async function createLocation(location: {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  is_popular?: boolean;
}) {
  const { data, error } = await supabase.from('locations').insert(location).select().single();

  if (error) throw error;
  return data as LocationItem;
}

export async function deleteLocation(locationId: string) {
  const { error } = await supabase.from('locations').delete().eq('location_id', locationId);

  if (error) throw error;
}

export interface LivePassengerLocation {
  id: string;
  type: 'pickup' | 'dropoff';
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  passenger_name?: string;
  status: string;
  requested_at: string;
}

export async function getLivePassengerLocations(): Promise<LivePassengerLocation[]> {
  const { data, error } = await supabase
    .from('rides')
    .select(`
      ride_id,
      pickup_address,
      pickup_lat,
      pickup_lng,
      dropoff_address,
      dropoff_lat,
      dropoff_lng,
      status,
      requested_at,
      passenger:passengers(user:users(name))
    `)
    .order('requested_at', { ascending: false })
    .limit(30);

  if (error || !data) return [];

  const points: LivePassengerLocation[] = [];
  data.forEach((r: any) => {
    const passengerName = r.passenger?.user?.name || 'Passenger';
    if (r.pickup_lat && r.pickup_lng) {
      points.push({
        id: `p-${r.ride_id}`,
        type: 'pickup',
        name: `📍 Pickup: ${r.pickup_address?.split(',')[0] || 'Pickup Point'}`,
        address: r.pickup_address || '',
        latitude: Number(r.pickup_lat),
        longitude: Number(r.pickup_lng),
        passenger_name: passengerName,
        status: r.status,
        requested_at: r.requested_at,
      });
    }
  });

  return points;
}

export async function getRideReports(filter?: {
  status?: string;
  startDate?: string;
  endDate?: string;
}): Promise<Ride[]> {
  let query = supabase
    .from('rides')
    .select(
      `
      *,
      passenger:passengers(*, user:users(*)),
      driver:drivers(*, user:users(*))
    `
    )
    .order('requested_at', { ascending: false });

  if (filter?.status && filter.status !== 'all') {
    query = query.eq('status', filter.status);
  }

  if (filter?.startDate) {
    query = query.gte('requested_at', filter.startDate);
  }

  if (filter?.endDate) {
    query = query.lte('requested_at', filter.endDate);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as Ride[];
}
