import { describe, it, expect, jest } from '@jest/globals';

jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
  Linking: { openURL: jest.fn() },
  Platform: { OS: 'android' },
}));

import {
  getAvailableVehicleTypes,
  resolveVehicleTypeForPassengerCount,
  isDriverEligibleForBooking,
  resolveDriverVehicleType,
} from '../vehicleSelection';
import { buildSmsUrl } from '../sms';
import { registerDriverSchema, vehicleInfoSchema } from '../validators';
import { DISPATCH_RADIUS_KM } from '../constants';

describe('Vehicle Kind Visibility & Auto-Selection Rules', () => {
  it('displays both Turtle Cab and Standard Tricycle for 1 to 5 passengers', () => {
    for (let count = 1; count <= 5; count += 1) {
      expect(getAvailableVehicleTypes(count)).toEqual(['turtle_cab', 'standard_tricycle']);
    }
  });

  it('hides Turtle Cab and only displays Standard Tricycle for 6 and 7 passengers', () => {
    expect(getAvailableVehicleTypes(6)).toEqual(['standard_tricycle']);
    expect(getAvailableVehicleTypes(7)).toEqual(['standard_tricycle']);
  });

  it('auto-selects Turtle Cab initially for 1-5 passengers', () => {
    expect(resolveVehicleTypeForPassengerCount(1)).toBe('turtle_cab');
    expect(resolveVehicleTypeForPassengerCount(5)).toBe('turtle_cab');
  });

  it('auto-selects Standard Tricycle when picking 6 or 7 seaters', () => {
    expect(resolveVehicleTypeForPassengerCount(6, 5, 'turtle_cab')).toBe('standard_tricycle');
    expect(resolveVehicleTypeForPassengerCount(7, 5, 'turtle_cab')).toBe('standard_tricycle');
  });

  it('auto-selects Turtle Cab again when reducing count from 7 back to <= 5', () => {
    expect(resolveVehicleTypeForPassengerCount(5, 7, 'standard_tricycle')).toBe('turtle_cab');
  });

  it('preserves manual choice of Standard Tricycle while staying within 1-5 passengers', () => {
    expect(resolveVehicleTypeForPassengerCount(4, 3, 'standard_tricycle')).toBe('standard_tricycle');
  });
});

describe('300m Driver Dispatch Radius & Vehicle Matching', () => {
  const pickupLat = 6.9604;
  const pickupLng = 125.0886;

  it('uses 0.3 km (300 meters) as the default dispatch radius', () => {
    expect(DISPATCH_RADIUS_KM).toBe(0.3);
  });

  it('accepts a matching driver within 300m (~150m away)', () => {
    const result = isDriverEligibleForBooking({
      driverLat: 6.9617, // ~145m north
      driverLng: 125.0886,
      driverSeatCapacity: 5,
      driverVehicleType: 'turtle_cab',
      pickupLat,
      pickupLng,
      passengerCount: 4,
      requestedVehicleType: 'turtle_cab',
    });
    expect(result.eligible).toBe(true);
    expect(result.distanceKm).not.toBeNull();
    expect((result.distanceKm ?? 99) <= 0.3).toBe(true);
  });

  it('rejects a driver outside the 300m radius (~500m away)', () => {
    const result = isDriverEligibleForBooking({
      driverLat: 6.965, // ~510m north
      driverLng: 125.0886,
      driverSeatCapacity: 7,
      driverVehicleType: 'standard_tricycle',
      pickupLat,
      pickupLng,
      passengerCount: 6,
      requestedVehicleType: 'standard_tricycle',
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe('outside_radius');
  });

  it('rejects a driver whose vehicle kind does not match the requested kind', () => {
    const result = isDriverEligibleForBooking({
      driverLat: 6.9605,
      driverLng: 125.0886,
      driverSeatCapacity: 7,
      driverVehicleType: 'standard_tricycle',
      pickupLat,
      pickupLng,
      passengerCount: 3,
      requestedVehicleType: 'turtle_cab',
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe('vehicle_type_mismatch');
  });

  it('rejects a Turtle Cab driver when 7 passengers are booked', () => {
    const result = isDriverEligibleForBooking({
      driverLat: 6.9605,
      driverLng: 125.0886,
      driverSeatCapacity: 5,
      driverVehicleType: 'turtle_cab',
      pickupLat,
      pickupLng,
      passengerCount: 7,
      requestedVehicleType: 'standard_tricycle',
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe('capacity_exceeded');
  });

  it('infers driver vehicle type from legacy seat capacity cleanly', () => {
    expect(resolveDriverVehicleType(undefined, 5)).toBe('turtle_cab');
    expect(resolveDriverVehicleType(undefined, 7)).toBe('standard_tricycle');
  });
});

describe('SMS Deep-Link Builder', () => {
  it('formats Android SMS URL with ?body=', () => {
    expect(buildSmsUrl('0917-123-4567', 'On my way!', 'android')).toBe(
      'sms:09171234567?body=On%20my%20way!'
    );
  });

  it('formats iOS SMS URL with &body=', () => {
    expect(buildSmsUrl('+63 917 123 4567', 'Here now', 'ios')).toBe(
      'sms:+639171234567&body=Here%20now'
    );
  });
});

describe('Driver Vehicle Kind Schema Validation', () => {
  it('accepts Turtle Cab with 5 seats and rejects Turtle Cab with 6 seats', () => {
    const base = {
      first_name: 'Juan',
      middle_name: '',
      last_name: 'Dela Cruz',
      email: 'juan@example.com',
      phone: '09171234567',
      password: 'password123',
      license_number: 'N01-12-345678',
      vehicle_number: 'MKL-100',
    };

    expect(
      registerDriverSchema.safeParse({ ...base, vehicle_type: 'turtle_cab', seat_capacity: 5 }).success
    ).toBe(true);

    expect(
      registerDriverSchema.safeParse({ ...base, vehicle_type: 'turtle_cab', seat_capacity: 6 }).success
    ).toBe(false);

    expect(
      registerDriverSchema.safeParse({ ...base, vehicle_type: 'standard_tricycle', seat_capacity: 7 }).success
    ).toBe(true);
  });

  it('enforces Turtle Cab max 5 seats in vehicleInfoSchema', () => {
    expect(
      vehicleInfoSchema.safeParse({
        vehicle_type: 'turtle_cab',
        vehicle_number: 'TC-01',
        license_number: 'L01-22-111111',
        seat_capacity: '5',
      }).success
    ).toBe(true);

    expect(
      vehicleInfoSchema.safeParse({
        vehicle_type: 'turtle_cab',
        vehicle_number: 'TC-01',
        license_number: 'L01-22-111111',
        seat_capacity: '7',
      }).success
    ).toBe(false);
  });
});
