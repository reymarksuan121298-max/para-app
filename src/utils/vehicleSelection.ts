import { VehicleType } from '../types';
import { DISPATCH_RADIUS_KM, TRICYCLE_SEAT_LIMITS, VEHICLE_TYPE_OPTIONS } from './constants';
import { calculateDistanceKm } from './distance';

/**
 * Returns the vehicle types that should be displayed to the customer
 * for the given passenger count.
 * - 1 to 5 passengers: both Turtle Cab (max 5) and Standard Tricycle (up to 7) are visible.
 * - 6 to 7 passengers: Turtle Cab is hidden (cannot seat > 5), only Standard Tricycle is displayed.
 */
export function getAvailableVehicleTypes(passengerCount: number): VehicleType[] {
  if (passengerCount > TRICYCLE_SEAT_LIMITS.turtleCabMaxSeats) {
    return ['standard_tricycle'];
  }
  return ['turtle_cab', 'standard_tricycle'];
}

/**
 * Computes the auto-selected vehicle type when passenger count changes:
 * - If passengerCount > 5 (e.g. 6 or 7): automatically selects 'standard_tricycle'.
 * - If passengerCount <= 5: auto-selects 'turtle_cab' by default or when dropping back from > 5;
 *   preserves manual customer choice while staying within 1-5 passengers.
 */
export function resolveVehicleTypeForPassengerCount(
  nextPassengerCount: number,
  previousPassengerCount?: number,
  currentSelection?: VehicleType
): VehicleType {
  if (nextPassengerCount > TRICYCLE_SEAT_LIMITS.turtleCabMaxSeats) {
    return 'standard_tricycle';
  }

  // Initial selection or stepping back down from 6-7 seaters -> auto-select Turtle Cab
  if (
    !currentSelection ||
    (previousPassengerCount !== undefined &&
      previousPassengerCount > TRICYCLE_SEAT_LIMITS.turtleCabMaxSeats)
  ) {
    return 'turtle_cab';
  }

  return currentSelection;
}

/**
 * Infers a driver's vehicle type safely even for legacy records without vehicle_type populated.
 */
export function resolveDriverVehicleType(
  vehicleType?: VehicleType | null,
  seatCapacity?: number | null
): VehicleType {
  if (vehicleType === 'turtle_cab' || vehicleType === 'standard_tricycle') {
    return vehicleType;
  }
  if (seatCapacity !== undefined && seatCapacity !== null && seatCapacity <= TRICYCLE_SEAT_LIMITS.turtleCabMaxSeats) {
    return 'turtle_cab';
  }
  return 'standard_tricycle';
}

export function getVehicleTypeDisplay(vehicleType?: VehicleType | 'any' | null): {
  label: string;
  icon: string;
  fullText: string;
} {
  if (vehicleType === 'turtle_cab') {
    const opt = VEHICLE_TYPE_OPTIONS.turtle_cab;
    return { label: opt.label, icon: opt.icon, fullText: `${opt.icon} ${opt.label}` };
  }
  const opt = VEHICLE_TYPE_OPTIONS.standard_tricycle;
  return { label: opt.label, icon: opt.icon, fullText: `${opt.icon} ${opt.label}` };
}

export interface DriverRideEligibilityParams {
  driverLat: number | null;
  driverLng: number | null;
  driverSeatCapacity: number;
  driverVehicleType?: VehicleType | null;
  pickupLat: number;
  pickupLng: number;
  passengerCount: number;
  requestedVehicleType?: VehicleType | 'any' | null;
  radiusKm?: number;
}

/**
 * Evaluates whether a driver is eligible to receive an incoming ride request:
 * 1. Seat capacity >= passengerCount
 * 2. Vehicle type matches requestedVehicleType (unless 'any' or unspecified)
 * 3. Distance between driver and pickup point <= radiusKm (default 300m / 0.30 km)
 */
export function isDriverEligibleForBooking(params: DriverRideEligibilityParams): {
  eligible: boolean;
  distanceKm: number | null;
  reason?: string;
} {
  const {
    driverLat,
    driverLng,
    driverSeatCapacity,
    driverVehicleType,
    pickupLat,
    pickupLng,
    passengerCount,
    requestedVehicleType,
    radiusKm = DISPATCH_RADIUS_KM,
  } = params;

  if (driverSeatCapacity < passengerCount) {
    return { eligible: false, distanceKm: null, reason: 'capacity_exceeded' };
  }

  const effectiveDriverType = resolveDriverVehicleType(driverVehicleType, driverSeatCapacity);
  if (
    requestedVehicleType &&
    requestedVehicleType !== 'any' &&
    effectiveDriverType !== requestedVehicleType
  ) {
    return { eligible: false, distanceKm: null, reason: 'vehicle_type_mismatch' };
  }

  if (driverLat === null || driverLng === null) {
    return { eligible: false, distanceKm: null, reason: 'missing_driver_location' };
  }

  const distanceKm = calculateDistanceKm(driverLat, driverLng, pickupLat, pickupLng);
  if (distanceKm > radiusKm) {
    return { eligible: false, distanceKm, reason: 'outside_radius' };
  }

  return { eligible: true, distanceKm };
}
